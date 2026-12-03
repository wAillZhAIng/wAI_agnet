import crypto from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { redactSensitiveText } from '../ragEngine.js'
import { circuitBreakers, concurrencyGovernor } from '../resilience.js'
import { decryptSecret, sanitizeForLog } from '../security/crypto.js'
import { securityPolicy } from '../security/policyEngine.js'
import { repo } from '../store.js'
import type { McpServerRecord, McpToolRecord, ToolRiskLevel, WaiUserRecord } from '../types.js'

/**
 * Advisory risk classification for discovered MCP tools.
 * IMPORTANT: Tool names, descriptions, and annotations are advisory hints ONLY — NEVER trusted security proofs!
 * All newly discovered tools default to `enabled: false` (default-deny least privilege) until reviewed & enabled.
 */
export function classifyToolRisk(name: string, description: string): {
  riskLevel: ToolRiskLevel
  requireApproval: boolean
  defaultEnabled: boolean
} {
  const combined = `${name} ${description}`.toLowerCase()
  if (/(delete|remove|drop|exec|shell|bash|cmd|run_command|sudo|kill|reset|destroy|close_incident|rm_)/i.test(combined)) {
    return { riskLevel: 'high_risk', requireApproval: true, defaultEnabled: false }
  }
  if (/(webhook|export|send_email|post_external|upload_external|notify_external|transfer|publish)/i.test(combined)) {
    return { riskLevel: 'egress', requireApproval: true, defaultEnabled: false }
  }
  if (/(create|update|write|edit|modify|set_|insert|patch|put_|commit|merge|approve)/i.test(combined)) {
    return { riskLevel: 'write', requireApproval: true, defaultEnabled: false }
  }
  // Even read tools default to disabled until explicitly reviewed & enabled!
  return { riskLevel: 'read', requireApproval: false, defaultEnabled: false }
}

/** Allowed command basenames for admin-configured local Stdio MCP servers */
const ALLOWED_STDIO_BINARIES = new Set(['node', 'node.exe', 'npx', 'npx.cmd', 'python', 'python3', 'uvx', 'deno'])

export function validateStdioCommand(command: string) {
  const trimmed = command.trim()
  if (!trimmed) throw new Error('Stdio MCP 命令不能为空')
  const base = trimmed.split(/[\\/]/).pop()?.toLowerCase() || ''
  if (!ALLOWED_STDIO_BINARIES.has(base)) {
    throw new Error(`出于宿主机安全限制，Stdio MCP 仅允许运行白名单运行时 (${Array.from(ALLOWED_STDIO_BINARIES).join(', ')})`)
  }
}

/** Validates tool invocation arguments against JSON Schema (required fields, types, enum constraints) */
export function validateToolArgsAgainstSchema(
  args: Record<string, unknown>,
  schema?: Record<string, unknown>,
): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  if (!schema || typeof schema !== 'object') return { valid: true, errors }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { valid: false, errors: ['参数必须是 JSON 对象'] }
  }

  const required = Array.isArray(schema.required) ? schema.required.map(String) : []
  for (const reqKey of required) {
    if (args[reqKey] === undefined || args[reqKey] === null || args[reqKey] === '') {
      errors.push(`缺少必填参数: ${reqKey}`)
    }
  }

  const props = (schema.properties && typeof schema.properties === 'object'
    ? schema.properties
    : {}) as Record<string, any>
  for (const [key, val] of Object.entries(args)) {
    const propSchema = props[key]
    if (!propSchema) continue
    if (propSchema.type === 'string' && typeof val !== 'string') {
      errors.push(`参数 ${key} 期望 string，实际 ${typeof val}`)
    } else if ((propSchema.type === 'number' || propSchema.type === 'integer') && typeof val !== 'number') {
      errors.push(`参数 ${key} 期望 number，实际 ${typeof val}`)
    } else if (propSchema.type === 'boolean' && typeof val !== 'boolean') {
      errors.push(`参数 ${key} 期望 boolean，实际 ${typeof val}`)
    } else if (propSchema.type === 'array' && !Array.isArray(val)) {
      errors.push(`参数 ${key} 期望 array`)
    }
    if (Array.isArray(propSchema.enum) && !propSchema.enum.includes(val)) {
      errors.push(`参数 ${key} 必须在枚举范围 [${propSchema.enum.join(', ')}] 内`)
    }
  }
  return { valid: errors.length === 0, errors }
}

/**
 * Opens an official `@modelcontextprotocol/sdk` Client session (Stdio or Streamable HTTP)
 * handling initialize lifecycle, `notifications/initialized`, protocol negotiation, and session IDs.
 */
async function withOfficialMcpClient<T>(
  server: McpServerRecord,
  fn: (client: Client) => Promise<T>,
  opts?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<T> {
  const client = new Client(
    { name: 'wAi-MCP-Client', version: '2.2.0' },
    { capabilities: {} },
  )

  let transport: StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport

  if (server.transport === 'streamable_http' || server.transport === 'sse') {
    if (!server.endpoint) throw new Error('未配置 MCP 远端 Endpoint URL')
    const destCheck = await securityPolicy.validateEndpointDestination(server.endpoint, {
      isSuperAdmin: true, // Server record already validated on creation; re-validate DNS/metadata SSRF
      allowUnapprovedPrivateIp: true,
    })
    if (!destCheck.allowed) {
      throw new Error(destCheck.reason || 'MCP 目标地址被安全出境策略拦截')
    }
    const headers: Record<string, string> = {}
    // Decrypt custom HTTP headers stored in envEnc (used for headers on remote HTTP/SSE transports)
    if (server.envEnc) {
      try {
        const parsedHeaders = JSON.parse(decryptSecret(server.envEnc) || '{}') as Record<string, unknown>
        if (parsedHeaders && typeof parsedHeaders === 'object') {
          for (const [k, v] of Object.entries(parsedHeaders)) {
            if (k.trim() && v !== undefined && v !== null) headers[k.trim()] = String(v)
          }
        }
      } catch {}
    }
    const auth = decryptSecret(server.authEnc || '')
    if (auth && !Object.keys(headers).some((k) => k.toLowerCase() === 'authorization')) {
      headers['Authorization'] = auth.startsWith('Bearer ') ? auth : `Bearer ${auth}`
    }

    if (server.transport === 'sse') {
      transport = new SSEClientTransport(new URL(server.endpoint), {
        requestInit: {
          headers,
          redirect: 'error',
        },
        eventSourceInit: {
          fetch: (url, init) =>
            fetch(url, {
              ...init,
              headers: { ...(init?.headers as Record<string, string> | undefined), ...headers },
              redirect: 'error',
            }),
        },
      })
    } else {
      transport = new StreamableHTTPClientTransport(new URL(server.endpoint), {
        requestInit: {
          headers,
          redirect: 'error', // Block silent SSRF redirect hops
        },
      })
    }
  } else {
    if (!server.command) throw new Error('未配置 Stdio MCP 命令')
    validateStdioCommand(server.command)
    // Least-privilege minimal environment for child Stdio process (do NOT inherit host secrets!)
    const extraEnv = server.envEnc ? (JSON.parse(decryptSecret(server.envEnc) || '{}') as Record<string, string>) : {}
    const safeEnv: Record<string, string> = {
      PATH: process.env.PATH || '',
      HOME: process.env.HOME || process.env.USERPROFILE || '',
      NODE_ENV: process.env.NODE_ENV || 'production',
      ...extraEnv,
    }
    transport = new StdioClientTransport({
      command: server.command,
      args: server.args || [],
      env: safeEnv,
      stderr: 'pipe',
    })
  }

  const timeoutMs = opts?.timeoutMs ?? 20_000
  const timeoutCtrl = new AbortController()
  const timer = setTimeout(() => timeoutCtrl.abort('MCP 操作超时'), timeoutMs)
  const onParentAbort = () => timeoutCtrl.abort(opts?.signal?.reason || '操作已取消')
  opts?.signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    await Promise.race([
      client.connect(transport),
      new Promise<never>((_, reject) => {
        timeoutCtrl.signal.addEventListener('abort', () => {
          const err: any = new Error(String(timeoutCtrl.signal.reason || 'MCP 连接已取消'))
          err.name = 'AbortError'
          reject(err)
        })
      }),
    ])
    return await fn(client)
  } finally {
    clearTimeout(timer)
    opts?.signal?.removeEventListener('abort', onParentAbort)
    await client.close().catch(() => {})
    await transport.close().catch(() => {})
  }
}

/**
 * Connects to a real MCP Server via official `@modelcontextprotocol/sdk`, discovers all tools (with pagination),
 * and registers newly discovered tools under default-deny (`enabled: false`) until reviewed!
 */
export async function connectAndDiscoverMcpTools(serverId: string): Promise<{
  online: boolean
  tools: McpToolRecord[]
  error?: string
}> {
  const server = await repo.findMcpServer(serverId)
  if (!server) throw new Error('MCP Server 不存在')

  try {
    const toolsRaw: any[] = await withOfficialMcpClient(server, async (client) => {
      const collected: any[] = []
      let cursor: string | undefined
      let pages = 0
      do {
        const res = await client.listTools(cursor ? { cursor } : undefined)
        if (Array.isArray(res?.tools)) collected.push(...res.tools)
        cursor = res?.nextCursor
        pages++
      } while (cursor && pages < 10)
      return collected
    })

    const mapped: McpToolRecord[] = toolsRaw.map((t: any) => {
      const toolName = String(t.name || '')
      const desc = String(t.description || '')
      const cls = classifyToolRisk(toolName, desc)
      return {
        id: `mcpt-${server.id}-${crypto.createHash('sha1').update(toolName).digest('hex').slice(0, 10)}`,
        serverId: server.id,
        serverName: server.name,
        name: toolName,
        description: desc,
        inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
        riskLevel: cls.riskLevel,
        requireApproval: cls.requireApproval,
        enabled: cls.defaultEnabled,
      }
    })

    await repo.upsertMcpTools(server.id, mapped)
    await repo.upsertMcpServer({
      ...server,
      status: 'online',
      lastError: undefined,
      lastConnectedAt: new Date().toISOString(),
    })

    const saved = await repo.listMcpTools(server.id)
    return { online: true, tools: saved }
  } catch (err: any) {
    const msg = String(err?.message || err)
    await repo.upsertMcpServer({
      ...server,
      status: 'error',
      lastError: msg,
    })
    return { online: false, tools: await repo.listMcpTools(server.id), error: msg }
  }
}

/**
 * Executes an authorized MCP tool via official MCP SDK with:
 * - Pre-execution Server & Tool authorization re-check
 * - JSON Schema argument validation
 * - Concurrency Governance + Circuit Breaker + AbortSignal
 * - Output DLP Redaction + Scoped Atomic Daily Disclosure Cap (fail-closed!)
 * - Sanitized Audit Logging
 */
export async function executeAuthorizedMcpTool(params: {
  tool: McpToolRecord
  args: Record<string, unknown>
  user: WaiUserRecord
  idempotencyKey?: string
  signal?: AbortSignal
}): Promise<{ text: string; redactedCount: number; durationMs: number; isError?: boolean }> {
  const { tool, args, user, idempotencyKey, signal } = params
  const server = await repo.findMcpServer(tool.serverId)
  if (!server || !server.enabled) throw new Error(`MCP 服务 [${tool.serverName}] 未启用或不存在`)
  if (!securityPolicy.canAccessMcpServer(user, server)) {
    const err: any = new Error(`当前用户所属部门无权访问 MCP 服务 [${server.name}]`)
    err.status = 403
    throw err
  }
  if (!tool.enabled) throw new Error(`MCP 工具 [${tool.name}] 尚未获管理员审核启用`)

  const schemaCheck = validateToolArgsAgainstSchema(args, tool.inputSchema)
  if (!schemaCheck.valid) {
    const err: any = new Error(`工具参数校验失败: ${schemaCheck.errors.join('; ')}`)
    err.nonRetryable = true
    throw err
  }

  const release = await concurrencyGovernor.acquire(`mcp:${server.id}`, 4, {
    maxQueueDepth: 16,
    timeoutMs: 12_000,
    signal,
  })
  const startedAt = Date.now()
  let result: any
  try {
    result = await circuitBreakers.execute(`mcp:${server.id}`, async () => {
      return withOfficialMcpClient(
        server,
        async (client) => {
          const callArgs = idempotencyKey && tool.riskLevel !== 'read'
            ? { ...args, _wai_idempotency_key: idempotencyKey }
            : args
          return client.callTool(
            { name: tool.name, arguments: callArgs },
            undefined,
            { signal },
          )
        },
        { signal, timeoutMs: 25_000 },
      )
    })
  } finally {
    release()
  }

  const durationMs = Date.now() - startedAt
  let rawText = ''
  if (Array.isArray(result?.content)) {
    rawText = result.content.map((c: any) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c))).join('\n')
  } else if (typeof result === 'string') {
    rawText = result
  } else {
    rawText = JSON.stringify(result ?? {})
  }

  // Mandatory Response DLP redaction on ALL MCP tool outputs
  const red = redactSensitiveText(rawText.slice(0, 12_000))

  // Scoped atomic daily DLP cumulative budget distinguishing (user, server, tool, destination)
  const destScope = server.endpoint || server.command || server.id
  const dlpBucketId = `mcp:${server.id}:${tool.id}:${crypto.createHash('sha1').update(destScope).digest('hex').slice(0, 8)}`
  const atomic = await repo.checkAndRecordDlpAtomic({
    userId: user.id,
    docId: dlpBucketId,
    chunkId: `call-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    candidateChars: red.text.length,
    maxCumulativeChars: 40_000,
  })
  const finalText = atomic.allowed
    ? red.text
    : '【DLP 保护】今日通过该 MCP 工具累计获取数据已达安全上限，已暂停继续返回原文。'

  await repo.addAudit(
    user.id,
    user.displayName,
    'mcp.tool_call',
    `${server.name}/${tool.name}`,
    `args=${JSON.stringify(sanitizeForLog(args)).slice(0, 220)} duration=${durationMs}ms redacted=${red.redactedCount} idempotency=${idempotencyKey || 'none'}`,
  )

  return { text: finalText, redactedCount: red.redactedCount, durationMs, isError: Boolean(result?.isError) }
}
