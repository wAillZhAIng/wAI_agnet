import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import { redactSensitiveText } from '../ragEngine.js'
import { circuitBreakers } from '../resilience.js'
import { decryptSecret, sanitizeForLog } from '../security/crypto.js'
import { repo } from '../store.js'
import type { McpServerRecord, McpToolRecord, ToolRiskLevel, WaiUserRecord } from '../types.js'

interface JsonRpcResponse {
  jsonrpc?: string
  id?: number | string
  result?: any
  error?: { code: number; message: string; data?: unknown }
}

/** Auto-classifies discovered MCP tools into 4 risk levels under default least-privilege */
export function classifyToolRisk(name: string, description: string): {
  riskLevel: ToolRiskLevel
  requireApproval: boolean
  defaultEnabled: boolean
} {
  const combined = `${name} ${description}`.toLowerCase()
  if (/(delete|remove|drop|exec|shell|bash|cmd|run_command|sudo|kill|reset|destroy|close_incident)/i.test(combined)) {
    return { riskLevel: 'high_risk', requireApproval: true, defaultEnabled: false }
  }
  if (/(webhook|export|send_email|post_external|upload_external|notify_external|transfer)/i.test(combined)) {
    return { riskLevel: 'egress', requireApproval: true, defaultEnabled: false }
  }
  if (/(create|update|write|edit|modify|set_|insert|patch|put_|commit|merge|approve)/i.test(combined)) {
    return { riskLevel: 'write', requireApproval: true, defaultEnabled: false }
  }
  return { riskLevel: 'read', requireApproval: false, defaultEnabled: true }
}

/** Allowed command basenames for admin-configured local Stdio MCP servers */
const ALLOWED_STDIO_BINARIES = new Set(['node', 'node.exe', 'npx', 'npx.cmd', 'python', 'python3', 'uvx', 'deno'])

function validateStdioCommand(command: string) {
  const trimmed = command.trim()
  if (!trimmed) throw new Error('Stdio MCP 命令不能为空')
  const base = trimmed.split(/[\\/]/).pop()?.toLowerCase() || ''
  if (!ALLOWED_STDIO_BINARIES.has(base)) {
    throw new Error(`出于宿主机安全限制，Stdio MCP 仅允许运行白名单运行时 (${Array.from(ALLOWED_STDIO_BINARIES).join(', ')})`)
  }
}

async function rpcStreamableHttp(
  server: McpServerRecord,
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<any> {
  if (!server.endpoint) throw new Error('未配置 MCP Streamable HTTP Endpoint')
  const auth = decryptSecret(server.authEnc || '')
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  if (auth) headers['Authorization'] = auth.startsWith('Bearer ') ? auth : `Bearer ${auth}`

  const timeoutSig = AbortSignal.timeout(20_000)
  const combinedSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig

  const res = await fetch(server.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    signal: combinedSig,
  })
  if (!res.ok) {
    const txt = await res.text().catch(() => '')
    throw new Error(`MCP HTTP ${res.status}: ${txt.slice(0, 180)}`)
  }

  const ct = res.headers.get('content-type') || ''
  let rpc: JsonRpcResponse
  if (ct.includes('text/event-stream')) {
    const raw = await res.text()
    const dataLine = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .find((d) => d && d !== '[DONE]')
    if (!dataLine) throw new Error('MCP SSE 响应未包含 JSON-RPC 数据')
    rpc = JSON.parse(dataLine)
  } else {
    rpc = (await res.json()) as JsonRpcResponse
  }

  if (rpc.error) throw new Error(`MCP Error ${rpc.error.code}: ${rpc.error.message}`)
  return rpc.result
}

async function rpcStdioSession(
  server: McpServerRecord,
  requests: Array<{ method: string; params: Record<string, unknown> }>,
  signal?: AbortSignal,
): Promise<any[]> {
  if (!server.command) throw new Error('未配置 Stdio MCP 命令')
  validateStdioCommand(server.command)

  let envExtra: Record<string, string> = {}
  const envPlain = decryptSecret(server.envEnc || '')
  if (envPlain) {
    try {
      envExtra = JSON.parse(envPlain)
    } catch {}
  }

  return new Promise((resolve, reject) => {
    const child = spawn(server.command!, server.args || [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, ...envExtra },
    })

    const results = new Map<number, any>()
    let stdoutBuf = ''
    let stderrBuf = ''
    let settled = false

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        child.kill('SIGTERM')
      } catch {}
      if (err) reject(err)
      else resolve(requests.map((_, idx) => results.get(idx + 1)))
    }

    const timer = setTimeout(() => finish(new Error('Stdio MCP 执行超时 (20s)')), 20_000)
    signal?.addEventListener('abort', () => finish(new Error('MCP 调用已被用户取消')), { once: true })

    child.on('error', (err) => finish(new Error(`Stdio MCP 启动失败: ${err.message}`)))
    child.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8').slice(0, 500)
    })
    child.stdout?.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8')
      const lines = stdoutBuf.split(/\r?\n/)
      stdoutBuf = lines.pop() || ''
      for (const line of lines) {
        const t = line.trim()
        if (!t.startsWith('{')) continue
        try {
          const msg = JSON.parse(t) as JsonRpcResponse
          if (typeof msg.id === 'number') {
            if (msg.error) {
              finish(new Error(`MCP Error ${msg.error.code}: ${msg.error.message}`))
              return
            }
            results.set(msg.id, msg.result)
            if (results.size >= requests.length) {
              finish()
              return
            }
          }
        } catch {
          // ignore non-JSON debug line
        }
      }
    })
    child.on('exit', (code) => {
      if (!settled && results.size < requests.length) {
        finish(new Error(`Stdio MCP 提前退出 (code=${code}): ${stderrBuf.trim()}`))
      }
    })

    // Send initialize + actual requests via newline-delimited JSON-RPC 2.0
    for (let i = 0; i < requests.length; i++) {
      const payload = JSON.stringify({
        jsonrpc: '2.0',
        id: i + 1,
        method: requests[i].method,
        params: requests[i].params,
      })
      child.stdin?.write(payload + '\n')
    }
  })
}

/** Connects to a real MCP Server (Stdio or Streamable HTTP), discovers tools, and syncs tool registry */
export async function connectAndDiscoverMcpTools(serverId: string): Promise<{
  online: boolean
  tools: McpToolRecord[]
  error?: string
}> {
  const server = await repo.findMcpServer(serverId)
  if (!server) throw new Error('MCP Server 不存在')

  try {
    let toolsRaw: any[] = []
    if (server.transport === 'streamable_http') {
      await rpcStreamableHttp(server, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'wAi-MCP-Client', version: '2.0.0' },
      })
      const listRes = await rpcStreamableHttp(server, 'tools/list', {})
      toolsRaw = Array.isArray(listRes?.tools) ? listRes.tools : []
    } else {
      const [, listRes] = await rpcStdioSession(server, [
        {
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'wAi-MCP-Client', version: '2.0.0' },
          },
        },
        { method: 'tools/list', params: {} },
      ])
      toolsRaw = Array.isArray(listRes?.tools) ? listRes.tools : []
    }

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
        inputSchema: t.inputSchema || { type: 'object', properties: {} },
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
 * Executes an authorized MCP tool with Circuit Breaker, Timeout, DLP Redaction on outputs,
 * and sanitized Audit Logging.
 */
export async function executeAuthorizedMcpTool(params: {
  tool: McpToolRecord
  args: Record<string, unknown>
  user: WaiUserRecord
  signal?: AbortSignal
}): Promise<{ text: string; redactedCount: number; durationMs: number }> {
  const { tool, args, user, signal } = params
  const server = await repo.findMcpServer(tool.serverId)
  if (!server || !server.enabled) throw new Error(`MCP 服务 [${tool.serverName}] 未启用或不存在`)
  if (!tool.enabled) throw new Error(`MCP 工具 [${tool.name}] 已被管理员停用`)

  const startedAt = Date.now()
  const result = await circuitBreakers.execute(`mcp:${server.id}`, async () => {
    if (server.transport === 'streamable_http') {
      return rpcStreamableHttp(server, 'tools/call', { name: tool.name, arguments: args }, signal)
    }
    const [, callRes] = await rpcStdioSession(
      server,
      [
        {
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'wAi-MCP-Client', version: '2.0.0' },
          },
        },
        { method: 'tools/call', params: { name: tool.name, arguments: args } },
      ],
      signal,
    )
    return callRes
  })

  const durationMs = Date.now() - startedAt
  let rawText = ''
  if (Array.isArray(result?.content)) {
    rawText = result.content.map((c: any) => (typeof c?.text === 'string' ? c.text : JSON.stringify(c))).join('\n')
  } else if (typeof result === 'string') {
    rawText = result
  } else {
    rawText = JSON.stringify(result ?? {})
  }

  // Mandatory DLP redaction on ALL MCP tool outputs!
  const red = redactSensitiveText(rawText.slice(0, 12_000))

  // Atomic daily DLP cumulative budget for MCP tool outputs as well
  const atomic = await repo.checkAndRecordDlpAtomic({
    userId: user.id,
    docId: `mcp:${tool.id}`,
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
    `args=${JSON.stringify(sanitizeForLog(args)).slice(0, 220)} duration=${durationMs}ms redacted=${red.redactedCount}`,
  )

  return { text: finalText, redactedCount: red.redactedCount, durationMs }
}
