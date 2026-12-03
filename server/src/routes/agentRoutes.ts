import crypto from 'node:crypto'
import type { Express, NextFunction, Request, Response } from 'express'
import multer from 'multer'
import { cancelActiveRun, executeAgentTurn, getActiveRunOwner, resolveToolApprovalAndResume } from '../agent/runtime.js'
import { saveAndParseAttachment } from '../attachments/attachmentService.js'
import { requireSuperAdmin } from '../auth.js'
import { db } from '../db.js'
import { runRetrievalEvaluation, runRetrievalLoadBenchmark } from '../eval/retrievalEval.js'
import { fetchAvailableRemoteModels, probeModelCapabilities } from '../llm/unifiedProvider.js'
import { connectAndDiscoverMcpTools, validateStdioCommand } from '../mcp/mcpManager.js'
import { evaluateAclAccess } from '../ragEngine.js'
import { circuitBreakers, concurrencyGovernor } from '../resilience.js'
import { createRateLimiter, encryptSecret } from '../security/crypto.js'
import { securityPolicy } from '../security/policyEngine.js'
import { createSkillId, parseSkillMarkdown, parseSkillZipBuffer } from '../skills/skillLoader.js'
import { repo } from '../store.js'
import { tokenManager } from '../tokenizer.js'
import type { AgentConfigRecord, ClearanceLevel, ExecutionMode, McpServerRecord, ModelConfigRecord, SkillRecord, SkillReferenceDoc } from '../types.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 5 },
})

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }

function canEditAgent(agent: AgentConfigRecord, req: Request): boolean {
  const auth = req.waiAuth!
  if (auth.realUser.role === 'super_admin') return true
  return agent.ownerId === auth.effectiveUser.id
}

export function registerAgentRoutes(app: Express) {
  // ==================== Unified Model Registry (Single Source of Truth) ====================
  app.get(
    '/api/wai/models',
    asyncHandler(async (_req, res) => {
      const models = await repo.listModels(false)
      res.json({ models })
    }),
  )

  app.post(
    '/api/wai/models/discover',
    asyncHandler(async (req, res) => {
      const { endpoint, apiKey } = req.body || {}
      if (!endpoint) {
        res.status(400).json({ success: false, message: '请提供模型接口 Base URL' })
        return
      }
      const ids = await fetchAvailableRemoteModels(String(endpoint), apiKey ? String(apiKey) : undefined)
      res.json({ success: true, modelIds: ids })
    }),
  )

  app.post(
    '/api/wai/models',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      if (user.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权新增模型服务' })
        return
      }
      const b = req.body || {}
      const name = String(b.name || b.modelId || '').trim()
      if (!name) {
        res.status(400).json({ success: false, message: '模型名称不能为空' })
        return
      }
      const type: ModelConfigRecord['type'] = ['Chat', 'Embedding', 'Rerank', 'VLM'].includes(b.type) ? b.type : 'Chat'
      if ((type === 'Embedding' || type === 'Rerank') && req.waiAuth!.realUser.role !== 'super_admin') {
        res.status(403).json({ success: false, message: 'Embedding 与 Rerank 专用模型由管理员统一配置' })
        return
      }
      const source: ModelConfigRecord['source'] = ['llama.cpp', 'Ollama', 'OpenAI 兼容'].includes(b.source)
        ? b.source
        : 'OpenAI 兼容'
      const endpoint = String(b.endpoint || '').trim()
      // Server-Authoritative Data Egress Gateway classification (regular users CANNOT spoof isExternal=false!)
      const isSuperAdmin = req.waiAuth!.realUser.role === 'super_admin' && !req.waiAuth!.isImpersonating
      let isExternal = true
      if (endpoint) {
        const dest = await securityPolicy.validateEndpointDestination(endpoint, {
          isSuperAdmin,
          requestedExternal: typeof b.isExternal === 'boolean' ? b.isExternal : undefined,
        })
        if (!dest.allowed) {
          res.status(403).json({ success: false, message: dest.reason || '模型接口地址被安全出境策略拦截' })
          return
        }
        isExternal = dest.isExternal
      } else {
        isExternal = source === 'OpenAI 兼容'
      }

      const now = new Date().toISOString()
      const record: ModelConfigRecord = {
        id: `m-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name,
        type,
        source,
        endpoint,
        modelId: String(b.modelId || name).trim(),
        apiKey: typeof b.apiKey === 'string' ? b.apiKey.trim() : '',
        isExternal,
        ctxSize: Number(b.ctxSize) || 32768,
        capabilities: {
          chat: type === 'Chat' || type === 'VLM',
          functionCalling: false,
          structuredOutput: false,
          thinking: false,
          vision: type === 'VLM',
          contextWindow: Number(b.ctxSize) || 32768,
          verified: false,
          online: false,
        },
        isDefault: Boolean(b.isDefault),
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertModel(record)
      if (b.autoProbe !== false && endpoint) {
        await probeModelCapabilities(record.id).catch(() => {})
      }
      const saved = await repo.findModel(record.id, false)
      await repo.addAudit(user.id, user.displayName, 'model.create', name, `source=${source} external=${isExternal}`)
      res.status(201).json({ success: true, model: saved })
    }),
  )

  app.post(
    '/api/wai/models/:id/probe',
    asyncHandler(async (req, res) => {
      const caps = await probeModelCapabilities(String(req.params.id))
      const model = await repo.findModel(String(req.params.id), false)
      res.json({ success: true, capabilities: caps, model })
    }),
  )

  app.put(
    '/api/wai/models/:id/default',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const ok = await repo.setDefaultModel(String(req.params.id))
      if (!ok) {
        res.status(404).json({ success: false, message: '模型不存在' })
        return
      }
      res.json({ success: true })
    }),
  )

  app.delete(
    '/api/wai/models/:id',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      await repo.deleteModel(String(req.params.id))
      res.json({ success: true })
    }),
  )

  // ==================== Unified Agents (Creator-Controlled Visibility: private | department) ====================
  app.get(
    '/api/wai/agents',
    asyncHandler(async (req, res) => {
      const agents = await repo.listAgentsForUser(req.waiAuth!.effectiveUser)
      res.json({ agents })
    }),
  )

  app.post(
    '/api/wai/agents',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      if (user.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权创建智能体' })
        return
      }
      const b = req.body || {}
      const name = String(b.name || '').trim()
      if (!name) {
        res.status(400).json({ success: false, message: '智能体名称不能为空' })
        return
      }
      const now = new Date().toISOString()
      const agent: AgentConfigRecord = {
        id: `ag-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name,
        icon: String(b.icon || '✦').slice(0, 4),
        description: String(b.description || '').trim(),
        systemPrompt:
          String(b.systemPrompt || '').trim() ||
          '你是 wAi 企业知识库智能助手。请严格基于授权资料作答，准确标注来源引用。',
        primaryModelId: String(b.primaryModelId || '').trim(),
        visibility: b.visibility === 'department' ? 'department' : 'private',
        ownerId: user.id,
        ownerName: user.displayName,
        ownerDeptId: user.primaryDeptId,
        ragEnabled: b.ragEnabled !== false,
        agenticRagEnabled: b.agenticRagEnabled !== false,
        kbIds: Array.isArray(b.kbIds) ? b.kbIds.map(String) : ['kb-1', 'kb-2', 'kb-3'],
        includeSharedSpace: b.includeSharedSpace !== false,
        memoryEnabled: b.memoryEnabled !== false,
        skillIds: Array.isArray(b.skillIds) ? b.skillIds.map(String) : [],
        mcpToolIds: Array.isArray(b.mcpToolIds) ? b.mcpToolIds.map(String) : [],
        maxTurns: Math.max(1, Math.min(12, Number(b.maxTurns) || 6)),
        isDefault: Boolean(b.isDefault) && req.waiAuth!.realUser.role === 'super_admin',
        enabled: b.enabled !== false,
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertAgent(agent)
      await repo.addAudit(user.id, user.displayName, 'agent.create', agent.name, `visibility=${agent.visibility} model=${agent.primaryModelId}`)
      res.status(201).json({ success: true, agent })
    }),
  )

  app.put(
    '/api/wai/agents/:id',
    asyncHandler(async (req, res) => {
      const existing = await repo.findAgent(String(req.params.id))
      if (!existing) {
        res.status(404).json({ success: false, message: '智能体不存在' })
        return
      }
      if (!canEditAgent(existing, req)) {
        res.status(403).json({ success: false, message: '无权修改他人的智能体配置' })
        return
      }
      const b = req.body || {}
      const updated: AgentConfigRecord = {
        ...existing,
        name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : existing.name,
        icon: typeof b.icon === 'string' ? b.icon.slice(0, 4) : existing.icon,
        description: typeof b.description === 'string' ? b.description.trim() : existing.description,
        systemPrompt: typeof b.systemPrompt === 'string' ? b.systemPrompt : existing.systemPrompt,
        primaryModelId: typeof b.primaryModelId === 'string' ? b.primaryModelId : existing.primaryModelId,
        visibility: b.visibility === 'department' ? 'department' : b.visibility === 'private' ? 'private' : existing.visibility,
        ragEnabled: typeof b.ragEnabled === 'boolean' ? b.ragEnabled : existing.ragEnabled,
        agenticRagEnabled: typeof b.agenticRagEnabled === 'boolean' ? b.agenticRagEnabled : existing.agenticRagEnabled,
        kbIds: Array.isArray(b.kbIds) ? b.kbIds.map(String) : existing.kbIds,
        includeSharedSpace: typeof b.includeSharedSpace === 'boolean' ? b.includeSharedSpace : existing.includeSharedSpace,
        memoryEnabled: typeof b.memoryEnabled === 'boolean' ? b.memoryEnabled : existing.memoryEnabled,
        skillIds: Array.isArray(b.skillIds) ? b.skillIds.map(String) : existing.skillIds,
        mcpToolIds: Array.isArray(b.mcpToolIds) ? b.mcpToolIds.map(String) : existing.mcpToolIds,
        maxTurns: typeof b.maxTurns === 'number' ? Math.max(1, Math.min(12, b.maxTurns)) : existing.maxTurns,
        isDefault:
          typeof b.isDefault === 'boolean' && req.waiAuth!.realUser.role === 'super_admin'
            ? b.isDefault
            : existing.isDefault,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : existing.enabled,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertAgent(updated)
      res.json({ success: true, agent: updated })
    }),
  )

  app.post(
    '/api/wai/agents/:id/duplicate',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      if (user.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权复制智能体' })
        return
      }
      const accessible = await repo.listAgentsForUser(user)
      const source = accessible.find((a) => a.id === String(req.params.id))
      if (!source) {
        res.status(404).json({ success: false, message: '智能体不存在' })
        return
      }
      const now = new Date().toISOString()
      const copy: AgentConfigRecord = {
        ...source,
        id: `ag-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name: `${source.name} (副本)`,
        ownerId: user.id,
        ownerName: user.displayName,
        ownerDeptId: user.primaryDeptId,
        visibility: 'private',
        isDefault: false,
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertAgent(copy)
      res.status(201).json({ success: true, agent: copy })
    }),
  )

  app.delete(
    '/api/wai/agents/:id',
    asyncHandler(async (req, res) => {
      const existing = await repo.findAgent(String(req.params.id))
      if (!existing) {
        res.status(404).json({ success: false, message: '智能体不存在' })
        return
      }
      if (!canEditAgent(existing, req)) {
        res.status(403).json({ success: false, message: '无权删除他人智能体' })
        return
      }
      if (existing.isDefault) {
        res.status(400).json({ success: false, message: '默认智能体不可直接删除，请先切换其他默认智能体' })
        return
      }
      await repo.deleteAgent(existing.id)
      res.json({ success: true })
    }),
  )

  // ==================== Skills Registry & Script Safety Gate ====================
  app.get(
    '/api/wai/skills',
    asyncHandler(async (_req, res) => {
      res.json({ skills: await repo.listSkills() })
    }),
  )

  app.post(
    '/api/wai/skills',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      if (user.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权创建或导入 Skill' })
        return
      }
      const b = req.body || {}
      const rawMd = String(b.rawMarkdown || b.markdownBody || '').trim()
      const explicitName = String(b.name || '').trim()
      const parsed = rawMd ? parseSkillMarkdown(rawMd, explicitName || '新 Skill') : null
      // Preserve Frontmatter name when explicitName is omitted or is the generic filename "SKILL"
      const name =
        explicitName && explicitName.toLowerCase() !== 'skill'
          ? explicitName
          : String(parsed?.name || explicitName || '').trim()
      if (!name) {
        res.status(400).json({ success: false, message: 'Skill 名称或 SKILL.md 内容不能为空' })
        return
      }
      const explicitTriggers = Array.isArray(b.triggerHints)
        ? b.triggerHints.map((s: unknown) => String(s).trim()).filter(Boolean)
        : []
      const explicitTools = Array.isArray(b.requiredTools)
        ? b.requiredTools.map((s: unknown) => String(s).trim()).filter(Boolean)
        : []
      const references: SkillReferenceDoc[] = Array.isArray(b.references)
        ? b.references
            .filter((r: any) => r && typeof r.name === 'string' && typeof r.content === 'string' && r.content.trim())
            .slice(0, 20)
            .map((r: any) => ({ name: String(r.name).trim(), content: String(r.content).trim().slice(0, 24_000) }))
        : []
      const scriptFiles = Array.isArray(b.scriptFiles) ? b.scriptFiles.map(String).filter(Boolean) : []
      const hasScripts = Boolean(b.hasScripts) || scriptFiles.length > 0
      const now = new Date().toISOString()
      const skill: SkillRecord = {
        id: createSkillId(),
        name,
        version: String(b.version || parsed?.version || '1.0'),
        description: String(b.description || parsed?.description || '').trim(),
        triggerHints: explicitTriggers.length > 0 ? explicitTriggers : parsed?.triggerHints || [],
        markdownBody: parsed ? parsed.markdownBody : String(b.markdownBody || '').trim(),
        requiredTools: explicitTools.length > 0 ? explicitTools : parsed?.requiredTools || [],
        references,
        hasScripts,
        scriptFiles,
        // Scripts are ALWAYS unapproved & disabled pending container sandbox!
        scriptApproved: false,
        enabled: b.enabled !== false,
        createdBy: user.username,
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertSkill(skill)
      await repo.addAudit(
        user.id,
        user.displayName,
        'skill.create',
        skill.name,
        `refs=${references.length} hasScripts=${hasScripts}`,
      )
      res.status(201).json({ success: true, skill })
    }),
  )

  app.post(
    '/api/wai/skills/import-zip',
    (req, res, next) => {
      const user = req.waiAuth?.effectiveUser
      if (!user || user.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权导入 Skill 压缩包' })
        return
      }
      upload.single('file')(req, res, (err: any) => {
        if (err) {
          res.status(400).json({ success: false, message: `上传 Skill ZIP 失败：${err?.message || err}` })
          return
        }
        next()
      })
    },
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const file = req.file
      if (!file) {
        res.status(400).json({ success: false, message: '请先选择 .zip 格式的 Skill 压缩包' })
        return
      }
      let decodedName = file.originalname || 'skill.zip'
      try {
        const u = Buffer.from(decodedName, 'latin1').toString('utf8')
        if (!u.includes('\ufffd')) decodedName = u
      } catch {}

      let unpacked: ReturnType<typeof parseSkillZipBuffer>
      try {
        unpacked = parseSkillZipBuffer(file.buffer, decodedName)
      } catch (err: any) {
        res.status(400).json({ success: false, message: String(err?.message || err) })
        return
      }

      const parsed = parseSkillMarkdown(unpacked.rawMarkdown, unpacked.fallbackName)
      const now = new Date().toISOString()
      const skill: SkillRecord = {
        id: createSkillId(),
        name: parsed.name,
        version: parsed.version,
        description: parsed.description,
        triggerHints: parsed.triggerHints,
        markdownBody: parsed.markdownBody,
        requiredTools: parsed.requiredTools,
        references: unpacked.references,
        hasScripts: unpacked.scriptFiles.length > 0,
        scriptFiles: unpacked.scriptFiles,
        scriptApproved: false,
        enabled: true,
        createdBy: user.username,
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertSkill(skill)
      await repo.addAudit(
        user.id,
        user.displayName,
        'skill.import_zip',
        skill.name,
        `refs=${unpacked.references.length} scripts=${unpacked.scriptFiles.length}`,
      )
      res.status(201).json({ success: true, skill })
    }),
  )

  app.put(
    '/api/wai/skills/:id',
    asyncHandler(async (req, res) => {
      const cur = await repo.findSkill(String(req.params.id))
      if (!cur) {
        res.status(404).json({ success: false, message: 'Skill 不存在' })
        return
      }
      const user = req.waiAuth!.effectiveUser
      if (req.waiAuth!.realUser.role !== 'super_admin' && cur.createdBy !== user.username) {
        res.status(403).json({ success: false, message: '无权编辑他人创建的 Skill' })
        return
      }
      const b = req.body || {}
      const updated: SkillRecord = {
        ...cur,
        name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : cur.name,
        version: typeof b.version === 'string' ? b.version.trim() : cur.version,
        description: typeof b.description === 'string' ? b.description.trim() : cur.description,
        triggerHints: Array.isArray(b.triggerHints) ? b.triggerHints.map(String) : cur.triggerHints,
        markdownBody: typeof b.markdownBody === 'string' ? b.markdownBody : cur.markdownBody,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertSkill(updated)
      res.json({ success: true, skill: updated })
    }),
  )

  app.post(
    '/api/wai/skills/:id/approve-scripts',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const cur = await repo.findSkill(String(req.params.id))
      if (!cur) {
        res.status(404).json({ success: false, message: 'Skill 不存在' })
        return
      }
      const approve = Boolean(req.body?.approved)
      const updated: SkillRecord = {
        ...cur,
        scriptApproved: approve,
        scriptApprovedBy: approve ? req.waiAuth!.realUser.username : undefined,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertSkill(updated)
      await repo.addAudit(
        req.waiAuth!.realUser.id,
        req.waiAuth!.realUser.displayName,
        'skill.script_approval',
        cur.name,
        `approved=${approve}`,
      )
      res.json({ success: true, skill: updated })
    }),
  )

  app.delete(
    '/api/wai/skills/:id',
    asyncHandler(async (req, res) => {
      const cur = await repo.findSkill(String(req.params.id))
      if (!cur) {
        res.status(404).json({ success: false, message: 'Skill 不存在' })
        return
      }
      if (req.waiAuth!.realUser.role !== 'super_admin' && cur.createdBy !== req.waiAuth!.effectiveUser.username) {
        res.status(403).json({ success: false, message: '无权删除该 Skill' })
        return
      }
      await repo.deleteSkill(cur.id)
      res.json({ success: true })
    }),
  )

  // ==================== MCP Servers & Tool-Level Permissions ====================
  app.get(
    '/api/wai/mcp/servers',
    asyncHandler(async (_req, res) => {
      const [servers, tools] = await Promise.all([repo.listMcpServers(), repo.listMcpTools()])
      res.json({
        servers: servers.map((s) => ({ ...s, envEnc: undefined, authEnc: undefined })),
        tools,
      })
    }),
  )

  app.post(
    '/api/wai/mcp/servers',
    asyncHandler(async (req, res) => {
      const auth = req.waiAuth!
      if (auth.effectiveUser.role === 'viewer') {
        res.status(403).json({ success: false, message: '只读成员无权新增 MCP Server' })
        return
      }
      const b = req.body || {}
      const transport: McpServerRecord['transport'] =
        b.transport === 'stdio' ? 'stdio' : b.transport === 'sse' ? 'sse' : 'streamable_http'
      // Mandatory Security Rule: Local Stdio MCP command execution is Super-Admin ONLY!
      if (transport === 'stdio' && auth.realUser.role !== 'super_admin') {
        res.status(403).json({ success: false, message: '本地 Stdio MCP 命令属于超级管理员配置，普通成员仅可接入远程 HTTP / SSE 服务' })
        return
      }
      const name = String(b.name || '').trim()
      if (!name) {
        res.status(400).json({ success: false, message: 'MCP Server 名称不能为空' })
        return
      }
      const isRemote = transport === 'streamable_http' || transport === 'sse'
      const secretMapSrc = isRemote
        ? b.headers && typeof b.headers === 'object'
          ? (b.headers as Record<string, string>)
          : {}
        : b.env && typeof b.env === 'object'
          ? (b.env as Record<string, string>)
          : {}
      const cleanSecretMap: Record<string, string> = {}
      for (const [k, v] of Object.entries(secretMapSrc)) {
        if (k.trim() && v !== undefined && v !== null) cleanSecretMap[k.trim()] = String(v)
      }
      const envKeys = Object.keys(cleanSecretMap)
      const endpointStr = isRemote ? String(b.endpoint || '').trim() : undefined
      if (isRemote) {
        if (!endpointStr) {
          res.status(400).json({ success: false, message: '远程 MCP 必须提供 Endpoint URL' })
          return
        }
        const dest = await securityPolicy.validateEndpointDestination(endpointStr, {
          isSuperAdmin: auth.realUser.role === 'super_admin' && !auth.isImpersonating,
        })
        if (!dest.allowed) {
          res.status(403).json({ success: false, message: dest.reason || 'MCP Endpoint 被安全出境策略拦截' })
          return
        }
      } else {
        try {
          validateStdioCommand(String(b.command || ''))
        } catch (err: any) {
          res.status(400).json({ success: false, message: String(err?.message || err) })
          return
        }
      }

      const now = new Date().toISOString()
      const server: McpServerRecord = {
        id: `mcp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        name,
        transport,
        command: transport === 'stdio' ? String(b.command || '').trim() : undefined,
        args: transport === 'stdio' && Array.isArray(b.args) ? b.args.map(String) : [],
        endpoint: endpointStr,
        envEnc: envKeys.length ? encryptSecret(JSON.stringify(cleanSecretMap)) : '',
        envKeys,
        authEnc: isRemote && b.authToken ? encryptSecret(String(b.authToken).trim()) : '',
        allowedDeptIds: Array.isArray(b.allowedDeptIds) ? b.allowedDeptIds.map(String) : [],
        status: 'offline',
        enabled: true,
        createdBy: auth.effectiveUser.username,
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertMcpServer(server)
      let discovered: { online: boolean; tools: any[]; error?: string } = { online: false, tools: [] }
      if (b.autoDiscover !== false) {
        discovered = await connectAndDiscoverMcpTools(server.id)
      }
      const refreshed = await repo.findMcpServer(server.id)
      await repo.addAudit(auth.effectiveUser.id, auth.effectiveUser.displayName, 'mcp.create', name, `transport=${transport} online=${discovered.online}`)
      res.status(201).json({
        success: true,
        server: refreshed ? { ...refreshed, envEnc: undefined, authEnc: undefined } : undefined,
        tools: discovered.tools,
        error: discovered.error,
      })
    }),
  )

  app.put(
    '/api/wai/mcp/servers/:id',
    asyncHandler(async (req, res) => {
      const auth = req.waiAuth!
      const cur = await repo.findMcpServer(String(req.params.id))
      if (!cur) {
        res.status(404).json({ success: false, message: 'MCP Server 不存在' })
        return
      }
      const isSuper = auth.realUser.role === 'super_admin' && !auth.isImpersonating
      if (!isSuper && cur.createdBy !== auth.effectiveUser.username) {
        res.status(403).json({ success: false, message: '无权编辑他人创建的 MCP Server' })
        return
      }
      const b = req.body || {}
      const transport: McpServerRecord['transport'] =
        b.transport === 'stdio'
          ? 'stdio'
          : b.transport === 'sse'
            ? 'sse'
            : b.transport === 'streamable_http'
              ? 'streamable_http'
              : cur.transport
      if (transport === 'stdio' && auth.realUser.role !== 'super_admin') {
        res.status(403).json({ success: false, message: '仅超级管理员可配置本地 Stdio MCP' })
        return
      }
      const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : cur.name
      const isRemote = transport === 'streamable_http' || transport === 'sse'
      const endpointStr = isRemote
        ? typeof b.endpoint === 'string'
          ? b.endpoint.trim()
          : cur.endpoint
        : undefined
      if (isRemote) {
        if (!endpointStr) {
          res.status(400).json({ success: false, message: '远程 MCP 必须提供 Endpoint URL' })
          return
        }
        const dest = await securityPolicy.validateEndpointDestination(endpointStr, { isSuperAdmin: isSuper })
        if (!dest.allowed) {
          res.status(403).json({ success: false, message: dest.reason || 'MCP Endpoint 被安全出境策略拦截' })
          return
        }
      } else {
        const nextCmd = typeof b.command === 'string' ? b.command.trim() : cur.command || ''
        try {
          validateStdioCommand(nextCmd)
        } catch (err: any) {
          res.status(400).json({ success: false, message: String(err?.message || err) })
          return
        }
      }

      let nextEnvEnc = cur.envEnc || ''
      let nextEnvKeys = cur.envKeys || []
      const mapCandidate = isRemote ? b.headers : b.env
      if (mapCandidate && typeof mapCandidate === 'object') {
        const clean: Record<string, string> = {}
        for (const [k, v] of Object.entries(mapCandidate as Record<string, unknown>)) {
          if (k.trim() && v !== undefined && v !== null) clean[k.trim()] = String(v)
        }
        nextEnvKeys = Object.keys(clean)
        nextEnvEnc = nextEnvKeys.length ? encryptSecret(JSON.stringify(clean)) : ''
      }

      const nextAuthEnc =
        typeof b.authToken === 'string' && b.authToken.trim()
          ? encryptSecret(b.authToken.trim())
          : cur.authEnc || ''

      const updated: McpServerRecord = {
        ...cur,
        name,
        transport,
        command: transport === 'stdio' ? (typeof b.command === 'string' ? b.command.trim() : cur.command) : undefined,
        args: transport === 'stdio' ? (Array.isArray(b.args) ? b.args.map(String) : cur.args || []) : [],
        endpoint: endpointStr,
        envEnc: nextEnvEnc,
        envKeys: nextEnvKeys,
        authEnc: isRemote ? nextAuthEnc : '',
        allowedDeptIds: Array.isArray(b.allowedDeptIds) ? b.allowedDeptIds.map(String) : cur.allowedDeptIds || [],
        enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertMcpServer(updated)

      let discovered: { online: boolean; tools: any[]; error?: string } = {
        online: updated.status === 'online',
        tools: await repo.listMcpTools(updated.id),
      }
      if (b.autoDiscover !== false) {
        discovered = await connectAndDiscoverMcpTools(updated.id)
      }
      const refreshed = await repo.findMcpServer(updated.id)
      await repo.addAudit(auth.effectiveUser.id, auth.effectiveUser.displayName, 'mcp.update', updated.name, `transport=${transport}`)
      res.json({
        success: true,
        server: refreshed ? { ...refreshed, envEnc: undefined, authEnc: undefined } : undefined,
        tools: discovered.tools,
        error: discovered.error,
      })
    }),
  )

  app.post(
    '/api/wai/mcp/servers/:id/discover',
    asyncHandler(async (req, res) => {
      const result = await connectAndDiscoverMcpTools(String(req.params.id))
      const server = await repo.findMcpServer(String(req.params.id))
      res.json({
        success: result.online,
        server: server ? { ...server, envEnc: undefined, authEnc: undefined } : undefined,
        tools: result.tools,
        error: result.error,
      })
    }),
  )

  app.delete(
    '/api/wai/mcp/servers/:id',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      await repo.deleteMcpServer(String(req.params.id))
      res.json({ success: true })
    }),
  )

  app.get(
    '/api/wai/mcp/tools',
    asyncHandler(async (req, res) => {
      const serverId = req.query.serverId ? String(req.query.serverId) : undefined
      res.json({ tools: await repo.listMcpTools(serverId) })
    }),
  )

  app.put(
    '/api/wai/mcp/tools/:id',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const b = req.body || {}
      const updated = await repo.updateMcpToolPolicy(String(req.params.id), {
        riskLevel: ['read', 'write', 'egress', 'high_risk'].includes(b.riskLevel) ? b.riskLevel : undefined,
        requireApproval: typeof b.requireApproval === 'boolean' ? b.requireApproval : undefined,
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
      })
      if (!updated) {
        res.status(404).json({ success: false, message: 'MCP 工具不存在' })
        return
      }
      await repo.addAudit(
        req.waiAuth!.realUser.id,
        req.waiAuth!.realUser.displayName,
        'mcp.tool_policy',
        `${updated.serverName}/${updated.name}`,
        `risk=${updated.riskLevel} approval=${updated.requireApproval} enabled=${updated.enabled}`,
      )
      res.json({ success: true, tool: updated })
    }),
  )

  // ==================== @ Scope Picker Options (Zero Existence Disclosure!) ====================
  app.get(
    '/api/wai/scope-options',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const docs = await repo.listDocuments()
      const sharedDocs: Array<{ id: string; name: string; ownerDeptId: string; permission: string }> = []
      const folderCounts = new Map<string, number>()
      const files: Array<{ id: string; kbId: string; folderPath: string; name: string; isCrossDeptShare: boolean }> = []

      for (const doc of docs) {
        if (doc.status !== 'ready') continue
        const acc = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
        if (!acc.allowed) continue
        files.push({
          id: doc.id,
          kbId: doc.kbId,
          folderPath: doc.folderPath || '',
          name: doc.name,
          isCrossDeptShare: acc.isCrossDeptShare,
        })
        if (acc.isCrossDeptShare) {
          sharedDocs.push({
            id: doc.id,
            name: doc.name,
            ownerDeptId: doc.ownerDeptId,
            permission: acc.effectivePermission,
          })
        }
        if (doc.folderPath) {
          folderCounts.set(doc.folderPath, (folderCounts.get(doc.folderPath) || 0) + 1)
        }
      }

      const folders = Array.from(folderCounts.entries()).map(([path, count]) => ({ path, count }))
      res.json({ sharedDocs, folders, files })
    }),
  )

  // ==================== Persistent Sessions, Archives, Pinned Facts & Attachments ====================
  app.get(
    '/api/wai/sessions',
    asyncHandler(async (req, res) => {
      const sessions = await repo.listSessions(req.waiAuth!.effectiveUser.id)
      res.json({ sessions })
    }),
  )

  app.post(
    '/api/wai/sessions',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const now = new Date().toISOString()
      const session = {
        id: `sess-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        ownerUserId: user.id,
        agentId: String(req.body?.agentId || 'agent-default'),
        title: String(req.body?.title || '新对话').slice(0, 60),
        compactedSummary: '',
        lastPrefixFingerprint: '',
        createdAt: now,
        updatedAt: now,
      }
      await repo.upsertSession(session)
      res.status(201).json({ success: true, session })
    }),
  )

  app.get(
    '/api/wai/sessions/:id',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const session = await repo.findSessionForUser(String(req.params.id), user.id)
      if (!session) {
        res.status(404).json({ success: false, message: '会话不存在' })
        return
      }
      const [messages, pinnedFacts, archives] = await Promise.all([
        repo.listSessionMessages(session.id, false),
        repo.listPinnedFacts(session.id, user.id),
        repo.listArchivesForUser(session.id, user.id),
      ])
      res.json({ session, messages, pinnedFacts, archives })
    }),
  )

  app.put(
    '/api/wai/sessions/:id',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const session = await repo.findSessionForUser(String(req.params.id), user.id)
      if (!session) {
        res.status(404).json({ success: false, message: '会话不存在或无权修改' })
        return
      }
      const title = String(req.body?.title || '').trim().slice(0, 60)
      if (!title) {
        res.status(400).json({ success: false, message: '对话名称不能为空' })
        return
      }
      const updated = {
        ...session,
        title,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertSession(updated)
      res.json({ success: true, session: updated })
    }),
  )

  app.delete(
    '/api/wai/sessions/:id',
    asyncHandler(async (req, res) => {
      const ok = await repo.deleteSessionForUser(String(req.params.id), req.waiAuth!.effectiveUser.id)
      if (!ok) {
        res.status(404).json({ success: false, message: '会话不存在' })
        return
      }
      res.json({ success: true })
    }),
  )

  app.get(
    '/api/wai/sessions/:id/archives',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const session = await repo.findSessionForUser(String(req.params.id), user.id)
      if (!session) {
        res.status(404).json({ success: false, message: '会话不存在' })
        return
      }
      res.json({ archives: await repo.listArchivesForUser(session.id, user.id) })
    }),
  )

  app.post(
    '/api/wai/sessions/:id/pinned-facts',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const session = await repo.findSessionForUser(String(req.params.id), user.id)
      if (!session) {
        res.status(404).json({ success: false, message: '会话不存在' })
        return
      }
      const content = String(req.body?.content || '').trim()
      if (!content) {
        res.status(400).json({ success: false, message: '固定事实内容不能为空' })
        return
      }
      const fact = {
        id: `pin-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        sessionId: session.id,
        ownerUserId: user.id,
        factType: (['constraint', 'decision', 'reference', 'user_note'].includes(req.body?.factType)
          ? req.body.factType
          : 'user_note') as any,
        content,
        source: String(req.body?.source || '').trim(),
        sourceDocIds: Array.isArray(req.body?.sourceDocIds) ? req.body.sourceDocIds.map(String) : [],
        securityLevel: ([1, 2, 3, 4].includes(Number(req.body?.securityLevel))
          ? Math.min(Number(req.body.securityLevel), user.clearanceLevel)
          : 1) as ClearanceLevel,
        verificationStatus: (['user_confirmed', 'doc_verified', 'unverified'].includes(req.body?.verificationStatus)
          ? req.body.verificationStatus
          : 'user_confirmed') as any,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      await repo.insertPinnedFact(fact)
      res.status(201).json({ success: true, fact })
    }),
  )

  app.put(
    '/api/wai/sessions/:id/pinned-facts/:factId',
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const session = await repo.findSessionForUser(String(req.params.id), user.id)
      if (!session) {
        res.status(404).json({ success: false, message: '会话不存在' })
        return
      }
      await repo.updatePinnedFact(String(req.params.factId), user.id, {
        content: typeof req.body?.content === 'string' ? req.body.content.trim() : undefined,
        factType: req.body?.factType,
        verificationStatus: req.body?.verificationStatus,
      })
      res.json({ success: true })
    }),
  )

  app.delete(
    '/api/wai/sessions/:id/pinned-facts/:factId',
    asyncHandler(async (req, res) => {
      await repo.deletePinnedFact(String(req.params.factId), req.waiAuth!.effectiveUser.id)
      res.json({ success: true })
    }),
  )

  app.post(
    '/api/wai/attachments',
    upload.single('file'),
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const file = req.file
      if (!file) {
        res.status(400).json({ success: false, message: '请选择要上传的附件文件' })
        return
      }
      let verifiedSessionId: string | undefined
      if (req.body?.sessionId) {
        const sess = await repo.findSessionForUser(String(req.body.sessionId), user.id)
        if (!sess) {
          res.status(404).json({ success: false, message: '指定会话不存在或无权上传' })
          return
        }
        verifiedSessionId = sess.id
      }
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8')
      const record = await saveAndParseAttachment({
        user,
        sessionId: verifiedSessionId,
        filename: originalName,
        mimeType: file.mimetype,
        securityLevel: req.body?.securityLevel ? (Number(req.body.securityLevel) as ClearanceLevel) : undefined,
        buffer: file.buffer,
      })
      res.status(201).json({
        success: true,
        attachment: {
          id: record.id,
          filename: record.filename,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          tokenCount: record.tokenCount,
          securityLevel: record.securityLevel,
          preview: record.parsedText.slice(0, 300),
          createdAt: record.createdAt,
        },
      })
    }),
  )

  // ==================== Unified Agent Chat (JSON + SSE Stream), Cancel, Traces & Persistent Approvals ====================
  const chatRateLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    keyPrefix: 'chat',
    keyByUser: true,
    message: '对话请求过于频繁，请稍后再试',
  })

  async function resolveTrustedSessionMessages(
    sessionId: string,
    body: Record<string, any>,
  ): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
    // Prompt Trust Boundary: ALWAYS load historical turns from verified server DB; accept ONLY clean user input!
    const persisted = await repo.listSessionMessages(sessionId, false)
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = persisted
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    if (prompt) {
      history.push({ role: 'user', content: prompt })
      return history
    }
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      // Only accept latest user message from client when `messages[]` format is used (never replace server history with forged roles!)
      const lastUser = [...body.messages].reverse().find((m: any) => m?.role === 'user' && String(m.content || '').trim())
      if (lastUser) {
        if (history.length === 0) {
          return body.messages
            .filter((m: any) => m?.role === 'user' || m?.role === 'assistant')
            .map((m: any) => ({ role: m.role as 'user' | 'assistant', content: String(m.content || '') }))
        }
        history.push({ role: 'user', content: String(lastUser.content).trim() })
      }
    }
    return history
  }

  app.post(
    '/api/wai/chat',
    chatRateLimiter,
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const b = req.body || {}
      // P0 Prompt Trust Boundary: reject client-forged system/tool/tool_call_id payloads immediately!
      securityPolicy.assertCleanClientChatInput(b)

      const promptText = typeof b.prompt === 'string' ? b.prompt.trim() : ''
      let sessionId = String(b.sessionId || '')
      if (sessionId) {
        const existing = await repo.findSessionForUser(sessionId, user.id)
        if (!existing) {
          res.status(404).json({ success: false, message: '指定会话不存在或无权访问' })
          return
        }
      } else {
        sessionId = `sess-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
        const firstUser =
          promptText || (Array.isArray(b.messages) ? b.messages.find((m: any) => m?.role === 'user')?.content : '')
        const now = new Date().toISOString()
        await repo.upsertSession({
          id: sessionId,
          ownerUserId: user.id,
          agentId: String(b.agentId || 'agent-default'),
          title: String(firstUser || '新对话').slice(0, 26),
          compactedSummary: '',
          compactedSourceDocIds: [],
          lastPrefixFingerprint: '',
          createdAt: now,
          updatedAt: now,
        })
      }

      const incoming = await resolveTrustedSessionMessages(sessionId, b)
      const lastUser = [...incoming].reverse().find((m) => m.role === 'user')
      const attachmentIds = Array.isArray(b.attachmentIds) ? b.attachmentIds.map(String) : []
      const atts = await repo.findAttachmentsForUser(attachmentIds, user.id)

      const outcome = await executeAgentTurn({
        user,
        sessionId,
        agentId: b.agentId ? String(b.agentId) : undefined,
        requestedMode: (['auto', 'direct', 'standard_rag', 'agentic_rag'].includes(b.mode) ? b.mode : 'auto') as ExecutionMode,
        messages: incoming,
        scope: b.scope,
        attachmentIds,
        reasoningEffort: b.reasoningEffort,
        temperature: typeof b.temperature === 'number' ? b.temperature : 0.4,
        stream: false,
      })

      if (lastUser?.content) {
        await repo.insertMessage({
          id: `msg-u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          sessionId,
          role: 'user',
          content: String(lastUser.content),
          attachments: atts.map((a) => ({ id: a.id, filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes })),
          archived: false,
          createdAt: new Date().toISOString(),
        })
      }

      await repo.insertMessage({
        id: `msg-a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        sessionId,
        role: 'assistant',
        content: outcome.reply,
        thinking: outcome.thinking || undefined,
        steps: outcome.steps,
        citations: outcome.citations as unknown as Array<Record<string, unknown>>,
        meta: {
          runId: outcome.runId,
          model: outcome.model,
          mode: outcome.mode,
          promptPrefixFingerprint: outcome.promptPrefixFingerprint,
          ttftMs: outcome.ttftMs,
          cacheHitRate: outcome.cacheHitRate,
          cacheSource: outcome.cacheSource,
          degradedReason: outcome.degradedReason,
          goalVerification: outcome.goalVerification,
          pendingApproval: outcome.pendingApproval,
        },
        archived: false,
        createdAt: new Date().toISOString(),
      })

      const sess = await repo.findSessionForUser(sessionId, user.id)
      if (sess) {
        await repo.upsertSession({
          ...sess,
          agentId: b.agentId ? String(b.agentId) : sess.agentId,
          lastPrefixFingerprint: outcome.promptPrefixFingerprint,
        })
      }

      res.json({ success: true, answer: outcome.reply, ...outcome })
    }),
  )

  app.post(
    '/api/wai/chat/stream',
    chatRateLimiter,
    asyncHandler(async (req, res) => {
      const user = req.waiAuth!.effectiveUser
      const b = req.body || {}
      securityPolicy.assertCleanClientChatInput(b)

      const promptText = typeof b.prompt === 'string' ? b.prompt.trim() : ''
      let sessionId = String(b.sessionId || '')
      if (sessionId) {
        const existing = await repo.findSessionForUser(sessionId, user.id)
        if (!existing) {
          res.status(404).json({ success: false, message: '指定会话不存在或无权访问' })
          return
        }
      } else {
        sessionId = `sess-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
        const firstUser =
          promptText || (Array.isArray(b.messages) ? b.messages.find((m: any) => m?.role === 'user')?.content : '')
        const now = new Date().toISOString()
        await repo.upsertSession({
          id: sessionId,
          ownerUserId: user.id,
          agentId: String(b.agentId || 'agent-default'),
          title: String(firstUser || '新对话').slice(0, 26),
          compactedSummary: '',
          compactedSourceDocIds: [],
          lastPrefixFingerprint: '',
          createdAt: now,
          updatedAt: now,
        })
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      const sendEvent = (event: string, data: unknown) => {
        if (!res.writableEnded) {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        }
      }

      const incoming = await resolveTrustedSessionMessages(sessionId, b)
      const lastUser = [...incoming].reverse().find((m) => m.role === 'user')
      const attachmentIds = Array.isArray(b.attachmentIds) ? b.attachmentIds.map(String) : []
      const atts = await repo.findAttachmentsForUser(attachmentIds, user.id)

      if (lastUser?.content) {
        await repo.insertMessage({
          id: `msg-u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          sessionId,
          role: 'user',
          content: String(lastUser.content),
          attachments: atts.map((a) => ({ id: a.id, filename: a.filename, mimeType: a.mimeType, sizeBytes: a.sizeBytes })),
          archived: false,
          createdAt: new Date().toISOString(),
        })
      }

      try {
        const outcome = await executeAgentTurn({
          user,
          sessionId,
          agentId: b.agentId ? String(b.agentId) : undefined,
          requestedMode: (['auto', 'direct', 'standard_rag', 'agentic_rag'].includes(b.mode) ? b.mode : 'auto') as ExecutionMode,
          messages: incoming,
          scope: b.scope,
          attachmentIds,
          reasoningEffort: b.reasoningEffort,
          temperature: typeof b.temperature === 'number' ? b.temperature : 0.4,
          stream: true,
          callbacks: {
            onRunStarted: (info) => sendEvent('run', info),
            onStep: (step) => sendEvent('step', step),
            onToken: (delta) => sendEvent('token', { delta }),
            onThinking: (delta) => sendEvent('thinking', { delta }),
            onApprovalRequired: (approval) => sendEvent('approval', approval),
          },
        })

        await repo.insertMessage({
          id: `msg-a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          sessionId,
          role: 'assistant',
          content: outcome.reply,
          thinking: outcome.thinking || undefined,
          steps: outcome.steps,
          citations: outcome.citations as unknown as Array<Record<string, unknown>>,
          meta: {
            runId: outcome.runId,
            model: outcome.model,
            mode: outcome.mode,
            promptPrefixFingerprint: outcome.promptPrefixFingerprint,
            ttftMs: outcome.ttftMs,
            cacheHitRate: outcome.cacheHitRate,
            cacheSource: outcome.cacheSource,
            degradedReason: outcome.degradedReason,
            goalVerification: outcome.goalVerification,
            pendingApproval: outcome.pendingApproval,
          },
          archived: false,
          createdAt: new Date().toISOString(),
        })

        sendEvent('done', { answer: outcome.reply, ...outcome })
      } catch (err: any) {
        sendEvent('error', { message: String(err?.message || err), status: err?.status || 500 })
      } finally {
        res.end()
      }
    }),
  )

  // Resource-level authorized Run cancellation!
  app.post(
    '/api/wai/runs/:id/cancel',
    asyncHandler(async (req, res) => {
      const runId = String(req.params.id)
      const auth = req.waiAuth!
      const runRecord = await repo.findAgentRunById(runId)
      const activeOwner = getActiveRunOwner(runId)

      if (!runRecord && !activeOwner) {
        res.status(404).json({ success: false, message: '运行任务不存在或已结束' })
        return
      }
      if (runRecord && !securityPolicy.canCancelRun(auth, runRecord)) {
        res.status(403).json({ success: false, message: '无权取消其他用户的执行任务' })
        return
      }
      if (!runRecord && activeOwner && !securityPolicy.canManageOwnedResource(auth, activeOwner)) {
        res.status(403).json({ success: false, message: '无权取消其他用户的执行任务' })
        return
      }

      const result = cancelActiveRun(runId)
      await securityPolicy.audit(auth, 'run.cancel', runId, `cancelled=${result.cancelled}`)
      res.json({
        success: true,
        cancelled: result.cancelled,
        note: result.cancelled
          ? '已向服务端执行引擎发送中止信号；对于已发出的外部不可逆工具调用，请以实际外部回执为准。'
          : '任务当前未处于运行状态。',
      })
    }),
  )

  // Structured Execution Trace & Spans API (Resource-level authorized!)
  app.get(
    '/api/wai/runs/:id/trace',
    asyncHandler(async (req, res) => {
      const runId = String(req.params.id)
      const auth = req.waiAuth!
      const run = await repo.findAgentRunById(runId)
      if (!run) {
        res.status(404).json({ success: false, message: '执行记录不存在' })
        return
      }
      if (!securityPolicy.canCancelRun(auth, run)) {
        res.status(403).json({ success: false, message: '无权查看其他用户的执行追踪' })
        return
      }
      const spans = await repo.listExecutionSpans(runId)
      res.json({ run, spans })
    }),
  )

  app.get(
    '/api/wai/approvals',
    asyncHandler(async (req, res) => {
      const approvals = await repo.listPendingApprovalsForUser(req.waiAuth!.effectiveUser.id)
      res.json({
        approvals: approvals.map((a) => ({ ...a, rawArgsEnc: undefined, resumeStateJson: undefined })),
      })
    }),
  )

  app.post(
    '/api/wai/approvals/:id/resolve',
    asyncHandler(async (req, res) => {
      const rawDecision = String(req.body?.decision || 'rejected')
      const decision: 'approved' | 'rejected' | 'revoked' =
        rawDecision === 'approved' ? 'approved' : rawDecision === 'revoked' ? 'revoked' : 'rejected'
      try {
        const outcome = await resolveToolApprovalAndResume({
          approvalId: String(req.params.id),
          decision,
          user: req.waiAuth!.effectiveUser,
          actorRealUser: req.waiAuth!.realUser,
        })
        await repo.insertMessage({
          id: `msg-a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          sessionId: outcome.sessionId,
          role: 'assistant',
          content: outcome.reply,
          thinking: outcome.thinking || undefined,
          steps: outcome.steps,
          citations: outcome.citations as unknown as Array<Record<string, unknown>>,
          archived: false,
          createdAt: new Date().toISOString(),
        })
        res.json({ success: true, answer: outcome.reply, ...outcome })
      } catch (err: any) {
        const status = typeof err?.status === 'number' ? err.status : 500
        res.status(status).json({ success: false, message: String(err?.message || err) })
      }
    }),
  )

  // ==================== Admin Telemetry, Retrieval Quality Eval & Load Benchmark ====================
  app.get(
    '/api/wai/admin/telemetry',
    requireSuperAdmin,
    asyncHandler(async (_req, res) => {
      const telemetry = await repo.getTelemetrySummary()
      const governors = concurrencyGovernor.snapshots()
      res.json({
        ...telemetry,
        ttft: {
          p50Ms: telemetry.ttftP50Ms,
          p95Ms: telemetry.ttftP95Ms,
          sampleCount: telemetry.ttftSampleCount,
        },
        promptCache: {
          avgHitRate: telemetry.avgEngineCacheHitRate,
          reportedCount: telemetry.cacheReportedRuns,
        },
        db: {
          dialect: db.dialect,
          label: db.label,
          hasPgVector: db.hasPgVector,
          hasSqliteFts5: db.hasSqliteFts5,
        },
        tokenScales: tokenManager.snapshots(),
        breakers: circuitBreakers.snapshots(),
        governors,
        concurrency: governors,
      })
    }),
  )

  app.post(
    '/api/wai/admin/eval/retrieval',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const samples = Array.isArray(req.body?.samples) ? req.body.samples : []
      const report = await runRetrievalEvaluation({
        user: req.waiAuth!.effectiveUser,
        samples,
        topK: Number(req.body?.topK) || 5,
      })
      res.json({ success: true, report })
    }),
  )

  app.post(
    '/api/wai/admin/eval/benchmark',
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const queries = Array.isArray(req.body?.queries) ? req.body.queries.map(String) : []
      const report = await runRetrievalLoadBenchmark({
        user: req.waiAuth!.effectiveUser,
        queries,
        concurrency: Number(req.body?.concurrency) || 8,
        iterations: Number(req.body?.iterations) || 32,
      })
      res.json({ success: true, report })
    }),
  )
}
