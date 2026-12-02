import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import express, { type NextFunction, type Request, type Response } from 'express'
import {
  globalAuthGate,
  hashPassword,
  requireSuperAdmin,
  roleToDefaultClearance,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from './auth.js'
import { executeCloudSyncJob } from './cloudSync.js'
import { compactConversation, type CompactableMessage } from './contextCompactor.js'
import { db } from './db.js'
import { jobQueue } from './jobQueue.js'
import { llamaManager } from './llamaManager.js'
import {
  canManageDocAcl,
  embedTexts,
  evaluateAclAccess,
  evaluateUserMemories,
  getUserDepts,
  hybridSearchAuthorized,
  splitTextIntoChunks,
} from './ragEngine.js'
import { circuitBreakers, withRetry } from './resilience.js'
import { repo } from './store.js'
import { getThinkingBudgetTokens, tokenManager } from './tokenizer.js'
import type {
  ClearanceLevel,
  CloudConnectorConfig,
  DocumentAcl,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  LlamaInstanceConfig,
  ModelConfigRecord,
  ReasoningEffort,
  StorageBackendRecord,
  UserRoleCode,
  WaiUserRecord,
} from './types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const PORT = Number(process.env.WAI_PORT || 3800)
const HOST = process.env.WAI_HOST || '0.0.0.0'

app.use(cors())
app.use(express.json({ limit: '12mb' }))

/** Wraps async Express 4 handlers so rejected promises always reach the error middleware */
const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }

// ==================== Global Default-Deny Auth Gate ====================
// Every /api/* route requires a valid Bearer token unless explicitly allowlisted in auth.ts
app.use(globalAuthGate)

// ==================== Helper: Mask Connector Secrets ====================
function sanitizeConnector(c: CloudConnectorConfig): CloudConnectorConfig {
  const masked = c.token ? `••••${c.token.slice(-4)}` : c.tokenMasked || ''
  return { ...c, token: undefined, tokenMasked: masked }
}

function getLanIps(): string[] {
  const ips: string[] = []
  const ifaces = os.networkInterfaces()
  for (const entries of Object.values(ifaces)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) ips.push(info.address)
    }
  }
  return ips
}

// ==================== Register Persistent Async Job Workers ====================
jobQueue.register('doc.ingest', async (job, reportProgress) => {
  const payload = job.payload as {
    docId: string
    kbId: string
    name: string
    origin: 'local' | 'cloud'
    platform: string
    parser: string
    chunkMode: 'standard' | 'acl'
    ownerId: string
    ownerName: string
    ownerDeptId: string
    acl: DocumentAcl
    rawContent: string
  }

  try {
    await reportProgress(20)
    const raw = (payload.rawContent || '').trim() || `文档《${payload.name}》已完成入库与权限标签绑定。`
    const chunkTexts = splitTextIntoChunks(raw, 650, 80)
    await reportProgress(50)

    const { vectors, modelLabel } = await embedTexts(chunkTexts)
    await reportProgress(80)

    const chunks: KnowledgeChunkRecord[] = chunkTexts.map((txt, idx) => ({
      id: `chk-${payload.docId}-${idx + 1}`,
      docId: payload.docId,
      kbId: payload.kbId,
      chunkIndex: idx,
      page: `P.${idx + 1}`,
      content: txt,
      chunkMode: payload.chunkMode,
      acl: payload.acl,
      embedding: vectors[idx],
      embeddingModel: modelLabel,
    }))

    const doc: KnowledgeDocRecord = {
      id: payload.docId,
      kbId: payload.kbId,
      name: payload.name,
      origin: payload.origin,
      platform: payload.platform,
      parser: payload.parser,
      chunkMode: payload.chunkMode,
      ownerId: payload.ownerId,
      ownerName: payload.ownerName,
      ownerDeptId: payload.ownerDeptId,
      status: 'ready',
      chunkCount: chunks.length,
      acl: payload.acl,
      updatedAt: new Date().toISOString(),
    }

    await repo.upsertDocument(doc)
    await repo.replaceDocumentChunks(payload.docId, chunks)
    await repo.addAudit(
      payload.ownerId,
      payload.ownerName,
      'doc.ingest',
      payload.name,
      `异步向量化完成 (${chunks.length} 切片, embedding=${modelLabel}, mode=${payload.chunkMode}, L${payload.acl.securityLevel})`,
    )

    return { docId: payload.docId, chunkCount: chunks.length, embeddingModel: modelLabel }
  } catch (err) {
    const existing = await repo.findDocument(payload.docId)
    if (existing) {
      await repo.upsertDocument({ ...existing, status: 'failed', updatedAt: new Date().toISOString() })
    }
    throw err
  }
})

jobQueue.register('cloud.sync', async (job, reportProgress) => {
  const { connectorId, actorId, actorName } = job.payload as {
    connectorId: string
    actorId: string
    actorName: string
  }
  return executeCloudSyncJob(connectorId, actorId, actorName, reportProgress)
})

// ==================== Public Health & Auth Endpoints ====================

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'wAi', db: db.label, time: new Date().toISOString() })
})

app.get(
  '/api/wai/auth/public-info',
  asyncHandler(async (_req, res) => {
    const [general, departments] = await Promise.all([repo.getGeneral(), repo.listDepartments()])
    res.json({
      brandName: general.brandName || 'wAi',
      dbLabel: db.label,
      departments: departments.map((d) => ({ id: d.id, name: d.name, code: d.code })),
    })
  }),
)

app.get(
  '/api/wai/invites/verify/:code',
  asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim()
    const invite = await repo.findInvite(code)
    if (!invite || !invite.active) {
      res.status(404).json({ valid: false, message: '邀请码无效或已被停用' })
      return
    }
    if (invite.expiresAt && Date.parse(invite.expiresAt) < Date.now()) {
      res.status(410).json({ valid: false, message: '邀请链接已过期' })
      return
    }
    if (invite.maxUses > 0 && invite.usedCount >= invite.maxUses) {
      res.status(410).json({ valid: false, message: '邀请链接已达最大使用次数' })
      return
    }
    const depts = await repo.listDepartments()
    const dept = depts.find((d) => d.id === invite.deptId)
    res.json({
      valid: true,
      invite: {
        code: invite.code,
        deptId: invite.deptId,
        deptName: dept?.name || invite.deptId,
        role: invite.role,
        clearanceLevel: invite.clearanceLevel,
        createdByName: invite.createdByName,
      },
    })
  }),
)

app.post(
  '/api/wai/auth/login',
  asyncHandler(async (req, res) => {
    const { username, password } = req.body || {}
    if (!username || !password) {
      res.status(400).json({ success: false, message: '请输入用户名和密码' })
      return
    }
    const user = await repo.findUserByUsername(String(username).trim())
    if (!user || !verifyPassword(String(password), user.passwordHash)) {
      res.status(401).json({ success: false, message: '用户名或密码错误' })
      return
    }
    if (user.status === 'pending') {
      res.status(403).json({ success: false, message: '账号正在等待管理员审批激活' })
      return
    }
    if (user.status === 'disabled') {
      res.status(403).json({ success: false, message: '该账号已被停用，请联系管理员' })
      return
    }
    const token = signAuthToken(user.id)
    const allUsers = user.role === 'super_admin' ? await repo.listUsers() : [user]
    const pub = toPublicUser(user)
    await repo.addAudit(user.id, user.displayName, 'auth.login', user.username, '登录成功')
    res.json({
      success: true,
      token,
      user: pub,
      realUser: pub,
      effectiveUser: pub,
      isImpersonating: false,
      switchableUsers: allUsers.filter((u) => u.status === 'active').map(toPublicUser),
    })
  }),
)

app.post(
  '/api/wai/auth/register',
  asyncHandler(async (req, res) => {
    const { username, password, displayName, primaryDeptId, inviteCode } = req.body || {}
    const cleanUser = String(username || '').trim()
    if (cleanUser.length < 2 || String(password || '').length < 6) {
      res.status(400).json({ success: false, message: '用户名至少 2 位，密码至少 6 位' })
      return
    }
    const exists = await repo.findUserByUsername(cleanUser)
    if (exists) {
      res.status(409).json({ success: false, message: `用户名「${cleanUser}」已被占用` })
      return
    }

    const depts = await repo.listDepartments()
    let deptId = depts.some((d) => d.id === primaryDeptId) ? primaryDeptId : depts[0]?.id || 'dept-rd'
    let role: UserRoleCode = 'contributor'
    let clearanceLevel: ClearanceLevel = 2
    let status: WaiUserRecord['status'] = 'pending'
    let usedInviteCode: string | undefined

    if (inviteCode && String(inviteCode).trim()) {
      const inv = await repo.findInvite(String(inviteCode).trim())
      if (!inv || !inv.active) {
        res.status(400).json({ success: false, message: '邀请码无效或已停用' })
        return
      }
      if (inv.expiresAt && Date.parse(inv.expiresAt) < Date.now()) {
        res.status(400).json({ success: false, message: '邀请链接已过期' })
        return
      }
      if (inv.maxUses > 0 && inv.usedCount >= inv.maxUses) {
        res.status(400).json({ success: false, message: '邀请链接已达使用上限' })
        return
      }
      deptId = inv.deptId
      role = inv.role
      clearanceLevel = inv.clearanceLevel
      status = 'active'
      usedInviteCode = inv.code
      await repo.incrementInviteUse(inv.code)
    }

    const newUser: WaiUserRecord = {
      id: `u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      username: cleanUser,
      displayName: String(displayName || cleanUser).trim(),
      passwordHash: hashPassword(String(password)),
      role,
      clearanceLevel,
      primaryDeptId: deptId,
      extraDeptIds: [],
      status,
      invitedByCode: usedInviteCode,
      createdAt: new Date().toISOString(),
    }
    await repo.insertUser(newUser)
    await repo.addAudit(
      newUser.id,
      newUser.displayName,
      'auth.register',
      newUser.username,
      usedInviteCode ? `通过邀请码 ${usedInviteCode} 注册并自动激活` : '自助注册，等待管理员审批',
    )

    if (status === 'active') {
      const pub = toPublicUser(newUser)
      res.status(201).json({
        success: true,
        pendingApproval: false,
        token: signAuthToken(newUser.id),
        user: pub,
        realUser: pub,
        effectiveUser: pub,
        isImpersonating: false,
        switchableUsers: [pub],
        message: '注册成功并已自动激活！',
      })
    } else {
      const pub = toPublicUser(newUser)
      res.status(201).json({
        success: true,
        pendingApproval: true,
        user: pub,
        realUser: pub,
        effectiveUser: pub,
        message: '注册申请已提交，请联系管理员审批通过后登录。',
      })
    }
  }),
)

// ==================== Authenticated Session & System Status ====================

app.get(
  '/api/wai/auth/me',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    const [departments, allUsers] = await Promise.all([repo.listDepartments(), repo.listUsers()])
    res.json({
      realUser: toPublicUser(auth.realUser),
      effectiveUser: toPublicUser(auth.effectiveUser),
      isImpersonating: auth.isImpersonating,
      departments,
      switchableUsers:
        auth.realUser.role === 'super_admin'
          ? allUsers.filter((u) => u.status === 'active').map(toPublicUser)
          : [toPublicUser(auth.realUser)],
    })
  }),
)

app.get(
  '/api/wai/status',
  asyncHandler(async (_req, res) => {
    const [general, llamaBin, instances, jobs] = await Promise.all([
      repo.getGeneral(),
      llamaManager.checkBinary(),
      repo.getLlamaInstances(),
      jobQueue.listRecent(50),
    ])
    const runtimes = await Promise.all(instances.map((i) => llamaManager.getRuntime(i)))
    const runningLlamaCount = runtimes.filter((r) => r.status === 'running').length

    res.json({
      ok: true,
      brandName: general.brandName || 'wAi',
      version: '2.0.0-standalone',
      dbDialect: db.dialect,
      dbLabel: db.label,
      llamaBin,
      runningLlamaCount,
      totalLlamaCount: instances.length,
      tokenScale: tokenManager.getScale(),
      breakers: circuitBreakers.snapshots(),
      jobSummary: {
        queued: jobs.filter((j) => j.status === 'queued').length,
        running: jobs.filter((j) => j.status === 'running').length,
        completed: jobs.filter((j) => j.status === 'completed').length,
        dead: jobs.filter((j) => j.status === 'dead' || j.status === 'failed').length,
      },
    })
  }),
)

app.get('/api/wai/network-info', (_req, res) => {
  const lanIps = getLanIps()
  res.json({
    host: HOST,
    port: PORT,
    lanIps,
    lanUrls: lanIps.map((ip) => `http://${ip}:${PORT}`),
    localUrl: `http://127.0.0.1:${PORT}`,
    recommendedOrigin: lanIps[0] ? `http://${lanIps[0]}:${PORT}` : `http://127.0.0.1:${PORT}`,
  })
})

// ==================== General Config & Context Policy (Super Admin) ====================

app.get(
  '/api/wai/config',
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const [general, contextPolicy, memoryPolicy] = await Promise.all([
      repo.getGeneral(),
      repo.getContextPolicy(),
      repo.getMemoryPolicy(),
    ])
    res.json({ general, contextPolicy, memoryPolicy, dbDialect: db.dialect, dbLabel: db.label })
  }),
)

app.put(
  '/api/wai/config',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const current = await repo.getGeneral()
    const body = req.body || {}
    const next = {
      ...current,
      brandName: typeof body.brandName === 'string' && body.brandName.trim() ? body.brandName.trim() : current.brandName,
      llamaServerBin: typeof body.llamaServerBin === 'string' ? body.llamaServerBin.trim() : current.llamaServerBin,
      ggufDirs: Array.isArray(body.ggufDirs) ? body.ggufDirs.map(String).filter(Boolean) : current.ggufDirs,
      ollamaBaseUrl: typeof body.ollamaBaseUrl === 'string' ? body.ollamaBaseUrl.trim() : current.ollamaBaseUrl,
      defaultChatModelId: typeof body.defaultChatModelId === 'string' ? body.defaultChatModelId : current.defaultChatModelId,
      defaultEmbeddingModelId: typeof body.defaultEmbeddingModelId === 'string' ? body.defaultEmbeddingModelId : current.defaultEmbeddingModelId,
      defaultRerankModelId: typeof body.defaultRerankModelId === 'string' ? body.defaultRerankModelId : current.defaultRerankModelId,
      defaultVlmModelId: typeof body.defaultVlmModelId === 'string' ? body.defaultVlmModelId : current.defaultVlmModelId,
    }
    await repo.setGeneral(next)
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'config.update', 'general', '更新全局常规配置')
    res.json({ success: true, general: next })
  }),
)

app.get(
  '/api/wai/context-policy',
  asyncHandler(async (_req, res) => {
    const policy = await repo.getContextPolicy()
    res.json({ policy, tokenScale: tokenManager.getScale() })
  }),
)

app.put(
  '/api/wai/context-policy',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const cur = await repo.getContextPolicy()
    const b = req.body || {}
    const next = {
      autoCompactEnabled: typeof b.autoCompactEnabled === 'boolean' ? b.autoCompactEnabled : cur.autoCompactEnabled,
      autoCompactThreshold:
        typeof b.autoCompactThreshold === 'number'
          ? Math.min(0.95, Math.max(0.5, b.autoCompactThreshold))
          : cur.autoCompactThreshold,
      keepRecentMessages:
        typeof b.keepRecentMessages === 'number'
          ? Math.min(12, Math.max(2, Math.round(b.keepRecentMessages)))
          : cur.keepRecentMessages,
      outputReserveTokens:
        typeof b.outputReserveTokens === 'number'
          ? Math.min(8192, Math.max(512, Math.round(b.outputReserveTokens)))
          : cur.outputReserveTokens,
    }
    await repo.setContextPolicy(next)
    res.json({ success: true, policy: next })
  }),
)

// ==================== Departments, Users & Invites ====================

app.get(
  '/api/wai/departments',
  asyncHandler(async (_req, res) => {
    const departments = await repo.listDepartments()
    res.json({ departments })
  }),
)

app.post(
  '/api/wai/departments',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const { name, code, description } = req.body || {}
    if (!name || !String(name).trim()) {
      res.status(400).json({ success: false, message: '部门名称不能为空' })
      return
    }
    const dept = {
      id: `dept-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name: String(name).trim(),
      code: String(code || name).trim().toUpperCase().slice(0, 12),
      description: String(description || '').trim(),
      createdAt: new Date().toISOString(),
    }
    await repo.createDepartment(dept)
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'dept.create', dept.name, `创建部门 (${dept.code})`)
    res.status(201).json({ success: true, department: dept })
  }),
)

app.delete(
  '/api/wai/departments/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    await repo.deleteDepartment(String(req.params.id))
    res.json({ success: true })
  }),
)

app.get(
  '/api/wai/users',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    const all = await repo.listUsers()
    const visible =
      auth.realUser.role === 'super_admin'
        ? all
        : all.filter((u) => getUserDepts(auth.effectiveUser).includes(u.primaryDeptId))
    res.json({ users: visible.map(toPublicUser) })
  }),
)

app.post(
  '/api/wai/users',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const { username, password, displayName, role, clearanceLevel, primaryDeptId, extraDeptIds } = req.body || {}
    const cleanUser = String(username || '').trim()
    if (!cleanUser || !password) {
      res.status(400).json({ success: false, message: '用户名和密码不能为空' })
      return
    }
    if (await repo.findUserByUsername(cleanUser)) {
      res.status(409).json({ success: false, message: `用户名 ${cleanUser} 已存在` })
      return
    }
    const validRole: UserRoleCode = ['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(role)
      ? role
      : 'contributor'
    const newUser: WaiUserRecord = {
      id: `u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      username: cleanUser,
      displayName: String(displayName || cleanUser).trim(),
      passwordHash: hashPassword(String(password)),
      role: validRole,
      clearanceLevel: ([1, 2, 3, 4].includes(Number(clearanceLevel))
        ? Number(clearanceLevel)
        : roleToDefaultClearance(validRole)) as ClearanceLevel,
      primaryDeptId: String(primaryDeptId || 'dept-rd'),
      extraDeptIds: Array.isArray(extraDeptIds) ? extraDeptIds.map(String) : [],
      status: 'active',
      createdAt: new Date().toISOString(),
    }
    await repo.insertUser(newUser)
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'user.create', newUser.username, `创建账号 role=${newUser.role} L${newUser.clearanceLevel}`)
    res.status(201).json({ success: true, user: toPublicUser(newUser) })
  }),
)

app.put(
  '/api/wai/users/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const target = await repo.findUserById(String(req.params.id))
    if (!target) {
      res.status(404).json({ success: false, message: '用户不存在' })
      return
    }
    const b = req.body || {}
    const updated: WaiUserRecord = {
      ...target,
      displayName: typeof b.displayName === 'string' ? b.displayName.trim() : target.displayName,
      passwordHash: typeof b.password === 'string' && b.password.length >= 6 ? hashPassword(b.password) : target.passwordHash,
      role: ['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(b.role) ? b.role : target.role,
      clearanceLevel: ([1, 2, 3, 4].includes(Number(b.clearanceLevel))
        ? Number(b.clearanceLevel)
        : target.clearanceLevel) as ClearanceLevel,
      primaryDeptId: typeof b.primaryDeptId === 'string' ? b.primaryDeptId : target.primaryDeptId,
      extraDeptIds: Array.isArray(b.extraDeptIds) ? b.extraDeptIds.map(String) : target.extraDeptIds,
      status: ['active', 'pending', 'disabled'].includes(b.status) ? b.status : target.status,
    }
    await repo.updateUser(updated)
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'user.update', updated.username, `更新权限 role=${updated.role} L${updated.clearanceLevel} status=${updated.status}`)
    res.json({ success: true, user: toPublicUser(updated) })
  }),
)

app.post(
  '/api/wai/users/:id/approve',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const target = await repo.findUserById(String(req.params.id))
    if (!target) {
      res.status(404).json({ success: false, message: '用户不存在' })
      return
    }
    const b = req.body || {}
    const updated: WaiUserRecord = {
      ...target,
      status: 'active',
      role: ['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(b.role) ? b.role : target.role,
      clearanceLevel: ([1, 2, 3, 4].includes(Number(b.clearanceLevel))
        ? Number(b.clearanceLevel)
        : target.clearanceLevel) as ClearanceLevel,
      primaryDeptId: typeof b.primaryDeptId === 'string' ? b.primaryDeptId : target.primaryDeptId,
    }
    await repo.updateUser(updated)
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'user.approve', updated.username, '审批通过并激活账号')
    res.json({ success: true, user: toPublicUser(updated) })
  }),
)

app.delete(
  '/api/wai/users/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    if (id === req.waiAuth!.realUser.id) {
      res.status(400).json({ success: false, message: '不能删除当前登录的超级管理员账号' })
      return
    }
    await repo.deleteUser(id)
    res.json({ success: true })
  }),
)

app.get(
  '/api/wai/invites',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    const all = await repo.listInvites()
    const visible =
      auth.realUser.role === 'super_admin'
        ? all
        : all.filter((inv) => getUserDepts(auth.effectiveUser).includes(inv.deptId))
    res.json({ invites: visible })
  }),
)

app.post(
  '/api/wai/invites',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    const user = auth.effectiveUser
    if (auth.realUser.role !== 'super_admin' && user.role !== 'dept_admin') {
      res.status(403).json({ success: false, message: '仅超级管理员或部门管理员可生成邀请链接' })
      return
    }
    const { deptId, role, clearanceLevel, maxUses, expireDays } = req.body || {}
    const targetDeptId = String(deptId || user.primaryDeptId)
    if (auth.realUser.role !== 'super_admin' && !getUserDepts(user).includes(targetDeptId)) {
      res.status(403).json({ success: false, message: '部门管理员仅可生成本部门邀请链接' })
      return
    }
    const safeRole: UserRoleCode =
      auth.realUser.role === 'super_admin' && ['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(role)
        ? role
        : role === 'viewer'
          ? 'viewer'
          : 'contributor'
    const safeClearance = Math.min(
      auth.realUser.role === 'super_admin' ? 4 : user.clearanceLevel,
      Math.max(1, Number(clearanceLevel) || roleToDefaultClearance(safeRole)),
    ) as ClearanceLevel

    const code = `WAI-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
    const expiresAt =
      Number(expireDays) > 0 ? new Date(Date.now() + Number(expireDays) * 86400 * 1000).toISOString() : null
    const invite = {
      code,
      deptId: targetDeptId,
      role: safeRole,
      clearanceLevel: safeClearance,
      createdById: user.id,
      createdByName: user.displayName,
      maxUses: Math.max(0, Number(maxUses) || 20),
      usedCount: 0,
      expiresAt,
      active: true,
      createdAt: new Date().toISOString(),
    }
    await repo.insertInvite(invite)
    await repo.addAudit(user.id, user.displayName, 'invite.create', code, `创建邀请码 dept=${targetDeptId} role=${safeRole} L${safeClearance}`)
    res.status(201).json({ success: true, invite })
  }),
)

app.delete(
  '/api/wai/invites/:code',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    const inv = await repo.findInvite(String(req.params.code))
    if (!inv) {
      res.status(404).json({ success: false, message: '邀请码不存在' })
      return
    }
    if (auth.realUser.role !== 'super_admin' && inv.createdById !== auth.effectiveUser.id) {
      res.status(403).json({ success: false, message: '无权撤销此邀请链接' })
      return
    }
    await repo.deleteInvite(inv.code)
    res.json({ success: true })
  }),
)

// ==================== Knowledge Documents, Async Ingestion & Shared Space ====================

app.get(
  '/api/wai/documents',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const docs = await repo.listDocuments()
    const visible = docs
      .map((doc) => {
        const access = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
        if (!access.allowed) return null
        return {
          ...doc,
          accessSource: access.accessSource,
          effectivePermission: access.effectivePermission,
          isCrossDeptShare: access.isCrossDeptShare,
          canManageAcl: canManageDocAcl(user, doc),
        }
      })
      .filter(Boolean)
    res.json({ documents: visible })
  }),
)

app.get(
  '/api/wai/shared-space',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const userDepts = getUserDepts(user)
    const docs = await repo.listDocuments()
    const sharedWithMe: any[] = []
    const sharedByUs: any[] = []

    for (const doc of docs) {
      const access = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
      if (!access.allowed) continue
      const enriched = {
        ...doc,
        accessSource: access.accessSource,
        effectivePermission: access.effectivePermission,
        isCrossDeptShare: access.isCrossDeptShare,
        canManageAcl: canManageDocAcl(user, doc),
      }
      if (access.isCrossDeptShare) {
        sharedWithMe.push(enriched)
      }
      if (
        doc.acl.sharedDepts.length > 0 &&
        (user.role === 'super_admin' || userDepts.includes(doc.ownerDeptId) || doc.ownerId === user.id)
      ) {
        sharedByUs.push(enriched)
      }
    }
    res.json({ sharedWithMe, sharedByUs })
  }),
)

app.post(
  '/api/wai/documents',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    if (user.role === 'viewer') {
      res.status(403).json({ success: false, message: '只读访客无权上传或创建知识文档' })
      return
    }
    const b = req.body || {}
    const name = String(b.name || '').trim()
    if (!name) {
      res.status(400).json({ success: false, message: '文档名称不能为空' })
      return
    }
    const kbId = String(b.kbId || 'kb-1')
    const chunkMode = b.chunkMode === 'standard' ? 'standard' : 'acl'
    const rawContent = String(b.sampleContent || b.content || b.rawContent || '')
    const ownerDeptId =
      user.role === 'super_admin' && typeof b.ownerDeptId === 'string' && b.ownerDeptId
        ? b.ownerDeptId
        : user.primaryDeptId
    const requestedLevel = Number(b.acl?.securityLevel || b.securityLevel || 2)
    const securityLevel = Math.min(4, Math.max(1, requestedLevel)) as ClearanceLevel
    const visCandidate = b.acl?.visibility || b.visibility

    const acl: DocumentAcl = {
      visibility: ['private', 'department', 'shared', 'public'].includes(visCandidate) ? visCandidate : 'department',
      securityLevel,
      allowDepts: Array.isArray(b.acl?.allowDepts) && b.acl.allowDepts.length ? b.acl.allowDepts : [ownerDeptId],
      sharedDepts: Array.isArray(b.acl?.sharedDepts) ? b.acl.sharedDepts : [],
      sharedPermission: ['ai_cite_only', 'read_only', 'read_download'].includes(b.acl?.sharedPermission)
        ? b.acl.sharedPermission
        : 'ai_cite_only',
      allowUsers: Array.isArray(b.acl?.allowUsers) ? b.acl.allowUsers : [],
      denyUsers: Array.isArray(b.acl?.denyUsers) ? b.acl.denyUsers : [],
      shareExpiresAt: b.acl?.shareExpiresAt || null,
      dlp: {
        maxQuoteCharsPerTurn: Number(b.acl?.dlp?.maxQuoteCharsPerTurn) || 180,
        maxCumulativeRevealChars: Number(b.acl?.dlp?.maxCumulativeRevealChars) || 520,
        redactSensitiveFields: b.acl?.dlp?.redactSensitiveFields !== false,
        shareableSummaryOnly: Boolean(b.acl?.dlp?.shareableSummaryOnly),
        shareableSummary: String(b.acl?.dlp?.shareableSummary || ''),
      },
    }

    const idempotencyKey =
      typeof b.idempotencyKey === 'string' && b.idempotencyKey.trim()
        ? b.idempotencyKey.trim()
        : `doc:${crypto
            .createHash('sha256')
            .update(`${user.id}|${kbId}|${name}|${rawContent.slice(0, 512)}`)
            .digest('hex')
            .slice(0, 20)}`

    const docId = `doc-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
    const { job, deduplicated } = await jobQueue.enqueue({
      type: 'doc.ingest',
      idempotencyKey,
      createdBy: user.username,
      payload: {
        docId,
        kbId,
        name,
        origin: b.origin === 'cloud' ? 'cloud' : 'local',
        platform: String(b.platform || '本地上传'),
        parser: String(b.parser || '内置文档解析器'),
        chunkMode,
        ownerId: user.id,
        ownerName: user.displayName,
        ownerDeptId,
        acl,
        rawContent,
      },
    })

    if (!deduplicated) {
      const placeholder: KnowledgeDocRecord = {
        id: docId,
        kbId,
        name,
        origin: b.origin === 'cloud' ? 'cloud' : 'local',
        platform: String(b.platform || '本地上传'),
        parser: String(b.parser || '内置文档解析器'),
        chunkMode,
        ownerId: user.id,
        ownerName: user.displayName,
        ownerDeptId,
        status: 'processing',
        chunkCount: 0,
        acl,
        updatedAt: new Date().toISOString(),
      }
      await repo.upsertDocument(placeholder)
      res.status(202).json({ success: true, deduplicated: false, document: placeholder, job })
      return
    }

    const existingDocId = String((job.payload as any)?.docId || docId)
    const existingDoc = await repo.findDocument(existingDocId)
    res.status(200).json({ success: true, deduplicated: true, document: existingDoc, job })
  }),
)

app.put(
  '/api/wai/documents/:id/acl',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const doc = await repo.findDocument(String(req.params.id))
    if (!doc) {
      res.status(404).json({ success: false, message: '文档不存在' })
      return
    }
    if (!canManageDocAcl(user, doc)) {
      res.status(403).json({ success: false, message: '无权修改此文档的 ACL / DLP 策略' })
      return
    }
    const b = req.body || {}
    const src = b.acl && typeof b.acl === 'object' ? b.acl : b
    const nextChunkMode = b.chunkMode === 'standard' ? 'standard' : 'acl'
    const nextAcl: DocumentAcl = {
      ...doc.acl,
      visibility: ['private', 'department', 'shared', 'public'].includes(src.visibility)
        ? src.visibility
        : doc.acl.visibility,
      securityLevel: ([1, 2, 3, 4].includes(Number(src.securityLevel))
        ? Number(src.securityLevel)
        : doc.acl.securityLevel) as ClearanceLevel,
      allowDepts: Array.isArray(src.allowDepts) ? src.allowDepts : doc.acl.allowDepts,
      sharedDepts: Array.isArray(src.sharedDepts) ? src.sharedDepts : doc.acl.sharedDepts,
      sharedPermission: ['ai_cite_only', 'read_only', 'read_download'].includes(src.sharedPermission)
        ? src.sharedPermission
        : doc.acl.sharedPermission,
      allowUsers: Array.isArray(src.allowUsers) ? src.allowUsers : doc.acl.allowUsers,
      denyUsers: Array.isArray(src.denyUsers) ? src.denyUsers : doc.acl.denyUsers,
      shareExpiresAt: src.shareExpiresAt !== undefined ? src.shareExpiresAt : doc.acl.shareExpiresAt,
      dlp: { ...doc.acl.dlp, ...(src.dlp || {}) },
    }
    await repo.updateDocumentAndChunksAcl(doc.id, nextChunkMode, nextAcl)
    await repo.resetDlpForDoc(doc.id)
    await repo.addAudit(
      user.id,
      user.displayName,
      'doc.acl_update',
      doc.name,
      `更新 ACL (mode=${nextChunkMode}, vis=${nextAcl.visibility}, L${nextAcl.securityLevel}, shared=[${nextAcl.sharedDepts.join(',')}])`,
    )
    const updated = await repo.findDocument(doc.id)
    res.json({ success: true, document: updated })
  }),
)

app.post(
  '/api/wai/documents/:id/revoke-share',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const doc = await repo.findDocument(String(req.params.id))
    if (!doc) {
      res.status(404).json({ success: false, message: '文档不存在' })
      return
    }
    if (!canManageDocAcl(user, doc)) {
      res.status(403).json({ success: false, message: '无权撤回此文档共享' })
      return
    }
    const targetDeptId = String(req.body?.deptId || '').trim()
    const nextShared = targetDeptId ? doc.acl.sharedDepts.filter((d) => d !== targetDeptId) : []
    const nextAcl: DocumentAcl = {
      ...doc.acl,
      visibility: nextShared.length > 0 ? 'shared' : 'department',
      sharedDepts: nextShared,
      shareExpiresAt: nextShared.length > 0 ? doc.acl.shareExpiresAt : null,
    }
    await repo.updateDocumentAndChunksAcl(doc.id, doc.chunkMode, nextAcl)
    await repo.resetDlpForDoc(doc.id)
    await repo.addAudit(
      user.id,
      user.displayName,
      'doc.revoke_share',
      doc.name,
      targetDeptId ? `撤回对部门 ${targetDeptId} 的跨部门共享` : '一键撤回全部跨部门共享，关联派生记忆实时失效',
    )
    const updated = await repo.findDocument(doc.id)
    res.json({
      success: true,
      document: updated,
      message: targetDeptId ? '已撤回该部门共享权限，关联记忆立即失效' : '已撤回全部跨部门共享，关联记忆立即失效',
    })
  }),
)

app.delete(
  '/api/wai/documents/:id',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const doc = await repo.findDocument(String(req.params.id))
    if (!doc) {
      res.status(404).json({ success: false, message: '文档不存在' })
      return
    }
    if (!canManageDocAcl(user, doc)) {
      res.status(403).json({ success: false, message: '无权删除此文档' })
      return
    }
    await repo.deleteDocument(doc.id)
    await repo.addAudit(user.id, user.displayName, 'doc.delete', doc.name, '删除文档及其向量切片')
    res.json({ success: true })
  }),
)

// ==================== Hybrid RAG Search (ACL Pre-Filter + Vector + BM25 + RRF + Rerank + SQL DLP) ====================

app.post(
  '/api/wai/rag/search',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const { query, kbIds, includeSharedSpace = true, topK = 5 } = req.body || {}
    if (!query || !String(query).trim()) {
      res.status(400).json({ success: false, message: '检索内容不能为空' })
      return
    }
    const result = await hybridSearchAuthorized({
      user,
      query: String(query),
      kbIds: Array.isArray(kbIds) ? kbIds.map(String) : undefined,
      includeSharedSpace: Boolean(includeSharedSpace),
      topK: Math.min(20, Math.max(1, Number(topK) || 5)),
    })
    // Strict Zero-Existence-Disclosure: NEVER return denied/filtered counts!
    res.json({
      success: true,
      hits: result.hits,
      authorizedCount: result.hits.length,
      retrievalEngine: result.retrievalEngine,
      rerankEngine: result.rerankEngine,
      dlpTriggeredCount: result.dlpTriggeredCount,
    })
  }),
)

// ==================== Long-Term Memory (Source-Tracked + Read-Time Re-Verification) ====================

app.get(
  '/api/wai/memory',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const [policy, evaluated] = await Promise.all([repo.getMemoryPolicy(), evaluateUserMemories(user)])
    res.json({
      policy,
      items: evaluated.allOwned,
      activeCount: evaluated.injectable.length,
    })
  }),
)

app.put(
  '/api/wai/memory',
  asyncHandler(async (req, res) => {
    const cur = await repo.getMemoryPolicy()
    const b = req.body || {}
    const next = {
      enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
      autoExtract: typeof b.autoExtract === 'boolean' ? b.autoExtract : cur.autoExtract,
      maxInjectItems:
        typeof b.maxInjectItems === 'number'
          ? Math.min(50, Math.max(1, Math.round(b.maxInjectItems)))
          : cur.maxInjectItems,
      blockUntrackedSensitive:
        typeof b.blockUntrackedSensitive === 'boolean' ? b.blockUntrackedSensitive : cur.blockUntrackedSensitive,
    }
    await repo.setMemoryPolicy(next)
    res.json({ success: true, policy: next })
  }),
)

app.post(
  '/api/wai/memory/items',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const b = req.body || {}
    const content = String(b.content || '').trim()
    if (!content) {
      res.status(400).json({ success: false, message: '记忆内容不能为空' })
      return
    }
    const sourceDocIds = Array.isArray(b.sourceDocIds) ? b.sourceDocIds.map(String).filter(Boolean) : []
    const item = {
      id: `mem-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      ownerUserId: user.id,
      content,
      category: ['preference', 'fact', 'project', 'decision'].includes(b.category) ? b.category : 'fact',
      sourceSession: typeof b.sourceSession === 'string' ? b.sourceSession : undefined,
      sourceDocIds,
      sourceConfidence: sourceDocIds.length > 0 || b.sourceConfidence === 'verified' ? ('verified' as const) : ('untracked' as const),
      sensitivity: b.sensitivity === 'sensitive' ? ('sensitive' as const) : ('normal' as const),
      expiresAt: b.expiresAt || null,
      createdAt: new Date().toISOString(),
    }
    await repo.insertMemory(item)
    res.status(201).json({ success: true, item })
  }),
)

app.delete(
  '/api/wai/memory/items/:id',
  asyncHandler(async (req, res) => {
    const auth = req.waiAuth!
    await repo.deleteMemory(String(req.params.id), auth.effectiveUser.id, auth.realUser.role === 'super_admin')
    res.json({ success: true })
  }),
)

// ==================== Real Tokenizer Counting & Context Compaction ====================

app.post(
  '/api/wai/context/count',
  asyncHandler(async (req, res) => {
    const { text, messages } = req.body || {}
    let combined = typeof text === 'string' ? text : ''
    if (!combined && Array.isArray(messages)) {
      combined = messages.map((m: any) => `${m.role || 'user'}: ${m.content || ''}`).join('\n')
    }
    const runningChat = await llamaManager.findRunningByRole('chat')
    if (runningChat) {
      const exact = await tokenManager.countExactViaLlama(llamaManager.getBaseUrl(runningChat), combined, runningChat.apiKey)
      res.json({
        success: true,
        tokens: exact.tokens,
        method: exact.method,
        scale: tokenManager.getScale(),
      })
      return
    }
    res.json({
      success: true,
      tokens: tokenManager.countScaled(combined),
      method: 'bpe_calibrated',
      scale: tokenManager.getScale(),
    })
  }),
)

app.post(
  '/api/wai/context/compact',
  asyncHandler(async (req, res) => {
    const { messages, previousSummary, keepRecent } = req.body || {}
    const result = await compactConversation({
      messages: Array.isArray(messages) ? (messages as CompactableMessage[]) : [],
      previousSummary: typeof previousSummary === 'string' ? previousSummary : '',
      keepRecent: typeof keepRecent === 'number' ? keepRecent : undefined,
    })
    res.json({ success: true, ...result })
  }),
)

// ==================== Standalone Hybrid-RAG Chat with Stable Prompt Cache Ordering ====================

app.post(
  '/api/wai/chat',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const {
      messages = [],
      kbIds,
      includeSharedSpace = true,
      useRag = true,
      useMemory = true,
      contextSummary = '',
      systemPrompt = '',
      reasoningEffort = 'auto',
      temperature = 0.4,
      instanceId,
    } = req.body || {}

    const incomingMsgs: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = Array.isArray(messages)
      ? messages.filter((m: any) => m && typeof m.content === 'string')
      : []
    const lastUserMsg = [...incomingMsgs].reverse().find((m) => m.role === 'user')
    const queryText = lastUserMsg?.content?.trim() || ''

    // 1. Run Hybrid RAG Search (ACL Pre-Filter -> Vector + BM25 + RRF -> Rerank -> SQL DLP)
    let ragResult: Awaited<ReturnType<typeof hybridSearchAuthorized>> = {
      hits: [],
      retrievalEngine: 'disabled',
      dlpTriggeredCount: 0,
    }
    if (useRag && queryText) {
      ragResult = await hybridSearchAuthorized({
        user,
        query: queryText,
        kbIds: Array.isArray(kbIds) ? kbIds.map(String) : undefined,
        includeSharedSpace: Boolean(includeSharedSpace),
        topK: 5,
      })
    }

    // 2. Evaluate Read-Time Verified Long-Term Memories (sorted deterministically for Prompt Cache!)
    const memoryPolicy = await repo.getMemoryPolicy()
    let injectedMemories: Array<{ id: string; content: string; category: string }> = []
    if (useMemory && memoryPolicy.enabled) {
      const memEval = await evaluateUserMemories(user)
      injectedMemories = [...memEval.injectable]
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, memoryPolicy.maxInjectItems)
        .map((m) => ({ id: m.id, content: m.content, category: m.category }))
    }

    // 3. STRICT PROMPT CACHE ORDERING:
    //    Static Prefix (in leading system message) =
    //      [Static System Prompt] -> [Verified Long-Term Memory Snapshot] -> [Compacted Context Checkpoint]
    //    NEVER put per-turn dynamic RAG chunks inside the leading system prefix!
    const staticParts: string[] = [
      systemPrompt?.trim() ||
        '你是 wAi 企业知识库智能助手。请严格基于用户提供的授权参考资料作答，在结论后使用 [1]、[2] 标注引用来源；如资料中未提及，请诚实说明，禁止编造。',
    ]
    if (injectedMemories.length > 0) {
      staticParts.push(
        '【已验证长期记忆快照】\n' +
          injectedMemories.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join('\n'),
      )
    }
    if (contextSummary && String(contextSummary).trim()) {
      staticParts.push(`【历史上下文压缩检查点】\n${String(contextSummary).trim()}`)
    }
    const staticSystemPrefix = staticParts.join('\n\n')
    const promptPrefixFingerprint = crypto
      .createHash('sha256')
      .update(staticSystemPrefix)
      .digest('hex')
      .slice(0, 12)

    // Build messages array: [staticSystemPrefix, ...priorHistory, finalUserWithDynamicRag]
    const priorHistory = incomingMsgs.slice(0, -1).map((m) => ({ role: m.role, content: m.content }))
    let finalUserContent = queryText
    if (ragResult.hits.length > 0) {
      const ragBlock = ragResult.hits
        .map(
          (h, idx) =>
            `[${idx + 1}] 《${h.docName}》(${h.page}, ${h.sourceLabel}${h.dlpNotice ? `, DLP:${h.dlpNotice}` : ''})\n${h.snippet}`,
        )
        .join('\n\n')
      finalUserContent = `【本轮授权知识库检索片段（动态附着于最新提问，保持静态前缀缓存稳定）】\n${ragBlock}\n\n【用户问题】\n${queryText}`
    }

    const finalMessages = [
      { role: 'system' as const, content: staticSystemPrefix },
      ...priorHistory,
      { role: 'user' as const, content: finalUserContent },
    ]

    const estimatedPromptTokens = tokenManager.countScaled(
      finalMessages.map((m) => `${m.role}: ${m.content}`).join('\n'),
    )

    // 4. Resolve Active Chat Inference Endpoint (local llama.cpp -> configured OpenAI-compatible Chat model -> RAG summary fallback)
    const instances = await repo.getLlamaInstances()
    let targetLlama = instanceId
      ? instances.find((i) => i.id === instanceId && llamaManager.getRuntimeSync(i.id).status === 'running')
      : undefined
    if (!targetLlama) targetLlama = await llamaManager.findRunningByRole('chat')

    const models = await repo.getModels()
    const externalChat = models.find((m) => m.type === 'Chat' && m.source === 'OpenAI 兼容' && m.endpoint)

    const effort = (['none', 'auto', 'minimal', 'low', 'medium', 'high', 'max'].includes(reasoningEffort)
      ? reasoningEffort
      : 'auto') as ReasoningEffort
    const thinkingBudget = getThinkingBudgetTokens(effort)

    let reply = ''
    let thinking = ''
    let modelUsed = 'rag-direct-synthesis'
    let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined

    if (targetLlama || externalChat) {
      const endpoint = targetLlama
        ? `${llamaManager.getBaseUrl(targetLlama)}/v1/chat/completions`
        : `${externalChat!.endpoint.replace(/\/+$/, '')}/chat/completions`
      const apiKey = targetLlama?.apiKey || externalChat?.apiKey || ''
      const serviceKey = targetLlama ? `llama:${targetLlama.id}` : `model:${externalChat!.id}`
      modelUsed = targetLlama
        ? llamaManager.getRuntimeSync(targetLlama.id).loadedModel || targetLlama.name
        : externalChat!.name

      const payload: Record<string, unknown> = {
        model: modelUsed,
        messages: finalMessages,
        temperature: Number(temperature) || 0.4,
        stream: false,
      }
      if (targetLlama) {
        payload.chat_template_kwargs = { enable_thinking: effort !== 'none' }
        if (thinkingBudget > 0) payload.reasoning_budget = thinkingBudget
      } else if (effort !== 'none' && effort !== 'auto') {
        payload.reasoning_effort = effort
      }

      const completion: any = await circuitBreakers.execute(serviceKey, () =>
        withRetry(async () => {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' }
          if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
          const r = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(90000),
          })
          if (!r.ok) {
            const errText = await r.text().catch(() => '')
            throw new Error(`推理节点返回 HTTP ${r.status}: ${errText.slice(0, 200)}`)
          }
          return r.json()
        }, { maxAttempts: 2 }),
      )

      const msg = completion?.choices?.[0]?.message || {}
      let rawContent = String(msg.content || '')
      thinking = String(msg.reasoning_content || msg.reasoning || '')

      const thinkMatch = rawContent.match(/<think>([\s\S]*?)<\/think>/i)
      if (thinkMatch) {
        if (!thinking) thinking = thinkMatch[1].trim()
        rawContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
      }
      reply = rawContent || '（模型返回为空）'
      usage = completion?.usage

      if (usage?.prompt_tokens && usage.prompt_tokens > 0) {
        tokenManager.recordCalibrationSample(estimatedPromptTokens, usage.prompt_tokens)
      }
    } else {
      // Offline / No LLM Started Fallback: grounded RAG synthesis so workspace stays usable immediately
      if (ragResult.hits.length > 0) {
        reply =
          `当前未检测到运行中的 Chat 推理节点（可在「设置中心 → llama.cpp 引擎」启动本地 GGUF 模型或在「模型管理」配置 OpenAI 兼容接口）。\n\n` +
          `以下为您已通过 ACL 权限校验并由混合检索（${ragResult.retrievalEngine}）命中的最相关授权内容：\n\n` +
          ragResult.hits
            .map(
              (h, idx) =>
                `**[${idx + 1}] 《${h.docName}》**（${h.page} · 向量 ${h.vectorScore} / BM25 ${h.bm25Score}${
                  h.dlpNotice ? ` · 🛡️ ${h.dlpNotice}` : ''
                }）\n> ${h.snippet}`,
            )
            .join('\n\n')
      } else {
        reply =
          '当前未检测到运行中的 Chat 推理节点，且授权知识库中暂未检索到与该问题直接匹配的文档片段。\n\n建议：\n1. 在「知识库」上传文档并完成向量入库；\n2. 在「设置中心 → llama.cpp 引擎」加载本地 GGUF 模型后即可开启完整大模型推理对话。'
      }
    }

    res.json({
      success: true,
      reply,
      thinking,
      model: modelUsed,
      citations: ragResult.hits,
      retrievalEngine: ragResult.retrievalEngine,
      rerankEngine: ragResult.rerankEngine,
      dlpTriggeredCount: ragResult.dlpTriggeredCount,
      injectedMemoryCount: injectedMemories.length,
      promptPrefixFingerprint,
      estimatedPromptTokens,
      tokenScale: tokenManager.getScale(),
      usage,
    })
  }),
)

// ==================== Async Jobs & Circuit Breaker Observability ====================

app.get(
  '/api/wai/jobs',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40))
    const jobs = await jobQueue.listRecent(limit)
    res.json({
      jobs,
      breakers: circuitBreakers.snapshots(),
    })
  }),
)

app.get(
  '/api/wai/jobs/:id',
  asyncHandler(async (req, res) => {
    const job = await jobQueue.getById(String(req.params.id))
    if (!job) {
      res.status(404).json({ success: false, message: '任务不存在' })
      return
    }
    res.json({ job })
  }),
)

// ==================== Models, Parsers, Storage & Cloud Connectors ====================

app.get(
  '/api/wai/models',
  asyncHandler(async (_req, res) => {
    const models = await repo.getModels()
    res.json({
      models: models.map((m) => ({
        ...m,
        apiKey: m.apiKey ? `••••${m.apiKey.slice(-4)}` : '',
      })),
    })
  }),
)

app.post(
  '/api/wai/models',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {}
    if (!b.name || !String(b.name).trim()) {
      res.status(400).json({ success: false, message: '模型名称不能为空' })
      return
    }
    const models = await repo.getModels()
    const type: ModelConfigRecord['type'] = ['Chat', 'Embedding', 'Rerank', 'VLM'].includes(b.type) ? b.type : 'Chat'
    const record: ModelConfigRecord = {
      id: `m-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name: String(b.name).trim(),
      type,
      source: ['llama.cpp', 'Ollama', 'OpenAI 兼容'].includes(b.source) ? b.source : 'OpenAI 兼容',
      endpoint: String(b.endpoint || '').trim(),
      apiKey: typeof b.apiKey === 'string' ? b.apiKey.trim() : '',
      ctxSize: Number(b.ctxSize) || 32768,
      isDefault: Boolean(b.isDefault) || !models.some((m) => m.type === type && m.isDefault),
      createdAt: new Date().toISOString(),
    }
    if (record.isDefault) {
      for (const m of models) {
        if (m.type === type) m.isDefault = false
      }
    }
    models.unshift(record)
    await repo.setModels(models)
    res.status(201).json({ success: true, model: { ...record, apiKey: record.apiKey ? '••••' : '' } })
  }),
)

app.put(
  '/api/wai/models/:id/default',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const models = await repo.getModels()
    const target = models.find((m) => m.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '模型不存在' })
      return
    }
    for (const m of models) {
      if (m.type === target.type) m.isDefault = m.id === id
    }
    await repo.setModels(models)
    res.json({ success: true })
  }),
)

app.delete(
  '/api/wai/models/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const models = await repo.getModels()
    const filtered = models.filter((m) => m.id !== String(req.params.id))
    await repo.setModels(filtered)
    res.json({ success: true })
  }),
)

app.get(
  '/api/wai/parsers',
  asyncHandler(async (_req, res) => {
    res.json({ parsers: await repo.getParsers() })
  }),
)

app.put(
  '/api/wai/parsers/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const parsers = await repo.getParsers()
    const target = parsers.find((p) => p.id === String(req.params.id))
    if (!target) {
      res.status(404).json({ success: false, message: '解析引擎不存在' })
      return
    }
    const b = req.body || {}
    if (typeof b.endpoint === 'string') target.endpoint = b.endpoint.trim()
    if (b.status === 'online' || b.status === 'offline') target.status = b.status
    await repo.setParsers(parsers)
    res.json({ success: true, parser: target })
  }),
)

app.get(
  '/api/wai/storages',
  asyncHandler(async (_req, res) => {
    res.json({ storages: await repo.getStorages() })
  }),
)

app.post(
  '/api/wai/storages',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {}
    if (!b.name) {
      res.status(400).json({ success: false, message: '存储名称不能为空' })
      return
    }
    const storages = await repo.getStorages()
    const record: StorageBackendRecord = {
      id: `st-${Date.now()}`,
      name: String(b.name).trim(),
      provider: ['LOCAL', 'MINIO', 'S3', 'OSS', 'COS'].includes(b.provider) ? b.provider : 'LOCAL',
      meta: String(b.meta || '').trim(),
      isDefault: Boolean(b.isDefault),
    }
    if (record.isDefault) storages.forEach((s) => (s.isDefault = false))
    storages.push(record)
    await repo.setStorages(storages)
    res.status(201).json({ success: true, storage: record })
  }),
)

app.put(
  '/api/wai/storages/:id/default',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const storages = await repo.getStorages()
    if (!storages.some((s) => s.id === id)) {
      res.status(404).json({ success: false, message: '存储配置不存在' })
      return
    }
    storages.forEach((s) => (s.isDefault = s.id === id))
    await repo.setStorages(storages)
    res.json({ success: true })
  }),
)

app.get(
  '/api/wai/cloud-connectors',
  asyncHandler(async (_req, res) => {
    const connectors = await repo.getCloudConnectors()
    res.json({ connectors: connectors.map(sanitizeConnector) })
  }),
)

app.put(
  '/api/wai/cloud-connectors/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const connectors = await repo.getCloudConnectors()
    const target = connectors.find((c) => c.id === String(req.params.id))
    if (!target) {
      res.status(404).json({ success: false, message: '云端连接器不存在' })
      return
    }
    const b = req.body || {}
    if (typeof b.enabled === 'boolean') target.enabled = b.enabled
    if (typeof b.endpoint === 'string') target.endpoint = b.endpoint.trim()
    if (typeof b.targetRef === 'string') target.targetRef = b.targetRef.trim()
    if (typeof b.token === 'string' && b.token.trim() && !b.token.startsWith('••••')) {
      target.token = b.token.trim()
    }
    if (typeof b.defaultDeptId === 'string') target.defaultDeptId = b.defaultDeptId
    if ([1, 2, 3, 4].includes(Number(b.defaultSecurityLevel))) {
      target.defaultSecurityLevel = Number(b.defaultSecurityLevel) as ClearanceLevel
    }
    if (b.defaultChunkMode === 'standard' || b.defaultChunkMode === 'acl') {
      target.defaultChunkMode = b.defaultChunkMode
    }
    if (typeof b.syncIntervalMinutes === 'number') target.syncIntervalMinutes = Math.max(5, b.syncIntervalMinutes)
    if (typeof b.parseAttachments === 'boolean') target.parseAttachments = b.parseAttachments
    await repo.setCloudConnectors(connectors)
    res.json({ success: true, connector: sanitizeConnector(target) })
  }),
)

app.post(
  '/api/wai/cloud-connectors/:id/sync',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const connectors = await repo.getCloudConnectors()
    const target = connectors.find((c) => c.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '云端连接器不存在' })
      return
    }
    // 1-minute idempotency window avoids accidental double-clicks launching duplicate syncs
    const minuteSlot = Math.floor(Date.now() / 60000)
    const { job, deduplicated } = await jobQueue.enqueue({
      type: 'cloud.sync',
      idempotencyKey: `cloud-sync:${id}:${minuteSlot}`,
      createdBy: req.waiAuth!.realUser.username,
      maxAttempts: 2,
      payload: {
        connectorId: id,
        actorId: req.waiAuth!.realUser.id,
        actorName: req.waiAuth!.realUser.displayName,
      },
    })
    res.status(202).json({
      success: true,
      deduplicated,
      job,
      message: deduplicated
        ? `同步任务已在队列中 (${job.id})，已自动幂等去重`
        : `已将「${target.name}」真实云端拉取任务推入异步队列 (${job.id})`,
    })
  }),
)

// ==================== Audit Logs (Super Admin) ====================

app.get(
  '/api/wai/audit-logs',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 60))
    const logs = await repo.listAuditLogs(limit)
    res.json({ logs })
  }),
)

// ==================== llama.cpp & Ollama Local Inference Engine (Super Admin) ====================

app.get(
  '/api/wai/llama/status',
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const [binary, instances] = await Promise.all([llamaManager.checkBinary(), repo.getLlamaInstances()])
    const enriched = await Promise.all(
      instances.map(async (inst) => ({
        ...inst,
        runtime: await llamaManager.getRuntime(inst),
      })),
    )
    res.json({ binary, instances: enriched })
  }),
)

app.get(
  '/api/wai/llama/instances',
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const instances = await repo.getLlamaInstances()
    const enriched = await Promise.all(
      instances.map(async (inst) => ({
        ...inst,
        baseUrl: llamaManager.getBaseUrl(inst),
        runtime: await llamaManager.getRuntime(inst),
      })),
    )
    res.json({ instances: enriched })
  }),
)

app.post(
  '/api/wai/llama/scan-gguf',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const dirs = Array.isArray(req.body?.dirs) ? req.body.dirs.map(String) : undefined
    const result = await llamaManager.scanGgufDirectories(dirs)
    res.json(result)
  }),
)

app.post(
  '/api/wai/llama/instances',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {}
    const now = new Date().toISOString()
    const inst: LlamaInstanceConfig = {
      id: `llama-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name: String(b.name || '新 llama.cpp 节点').trim(),
      mode: b.mode === 'remote' ? 'remote' : 'managed',
      role: ['chat', 'embedding', 'rerank', 'vlm'].includes(b.role) ? b.role : 'chat',
      host: String(b.host || '127.0.0.1').trim(),
      port: Number(b.port) || 8084,
      remoteUrl: typeof b.remoteUrl === 'string' ? b.remoteUrl.trim() : undefined,
      ggufPath: typeof b.ggufPath === 'string' ? b.ggufPath.trim() : '',
      mmprojPath: typeof b.mmprojPath === 'string' ? b.mmprojPath.trim() : '',
      gpuLayers: Number(b.gpuLayers ?? 99),
      ctxSize: Number(b.ctxSize || 32768),
      parallelSlots: Number(b.parallelSlots || 4),
      flashAttn: b.flashAttn !== false,
      kvQuant: ['f16', 'q8_0', 'q4_0'].includes(b.kvQuant) ? b.kvQuant : 'q8_0',
      apiKey: typeof b.apiKey === 'string' ? b.apiKey.trim() : '',
      extraArgs: typeof b.extraArgs === 'string' ? b.extraArgs.trim() : '',
      autoStart: Boolean(b.autoStart),
      createdAt: now,
      updatedAt: now,
    }
    const list = await repo.getLlamaInstances()
    list.push(inst)
    await repo.setLlamaInstances(list)
    res.status(201).json({
      success: true,
      instance: { ...inst, baseUrl: llamaManager.getBaseUrl(inst), runtime: await llamaManager.getRuntime(inst) },
    })
  }),
)

app.put(
  '/api/wai/llama/instances/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const list = await repo.getLlamaInstances()
    const idx = list.findIndex((x) => x.id === id)
    if (idx < 0) {
      res.status(404).json({ success: false, message: '实例不存在' })
      return
    }
    const b = req.body || {}
    const updated: LlamaInstanceConfig = {
      ...list[idx],
      ...b,
      id,
      updatedAt: new Date().toISOString(),
    }
    list[idx] = updated
    await repo.setLlamaInstances(list)
    res.json({ success: true, instance: { ...updated, runtime: await llamaManager.getRuntime(updated) } })
  }),
)

app.delete(
  '/api/wai/llama/instances/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    await llamaManager.stopInstance(id)
    const list = await repo.getLlamaInstances()
    await repo.setLlamaInstances(list.filter((x) => x.id !== id))
    res.json({ success: true })
  }),
)

app.post(
  '/api/wai/llama/instances/:id/start',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const runtime = await llamaManager.startInstance(String(req.params.id))
    res.json({ success: true, runtime })
  }),
)

app.post(
  '/api/wai/llama/instances/:id/stop',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const runtime = await llamaManager.stopInstance(String(req.params.id))
    res.json({ success: true, runtime })
  }),
)

app.post(
  '/api/wai/llama/instances/:id/probe',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const runtime = await llamaManager.probeInstance(String(req.params.id))
    res.json({ success: true, runtime })
  }),
)

app.get(
  '/api/wai/llama/instances/:id/logs',
  requireSuperAdmin,
  (req, res) => {
    res.json({ logs: llamaManager.getLogs(String(req.params.id)) })
  },
)

app.post(
  '/api/wai/llama/instances/:id/register-model',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const result = await llamaManager.registerToModelCatalog(String(req.params.id))
    res.json(result)
  }),
)

app.get(
  '/api/wai/ollama/status',
  requireSuperAdmin,
  asyncHandler(async (_req, res) => {
    const general = await repo.getGeneral()
    const base = (general.ollamaBaseUrl || 'http://127.0.0.1:11434').replace(/\/+$/, '')
    try {
      const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(3000) })
      if (!r.ok) {
        res.json({ connected: false, baseUrl: base, models: [], error: `HTTP ${r.status}` })
        return
      }
      const data: any = await r.json()
      res.json({
        connected: true,
        baseUrl: base,
        models: Array.isArray(data?.models) ? data.models : [],
      })
    } catch (err: any) {
      res.json({
        connected: false,
        baseUrl: base,
        models: [],
        error: err?.name === 'TimeoutError' ? '连接超时' : String(err?.message || '未连接'),
      })
    }
  }),
)

// ==================== Serve Built Frontend SPA ====================
const webDistDir = path.resolve(__dirname, '../../web/dist')
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next()
      return
    }
    res.sendFile(path.join(webDistDir, 'index.html'))
  })
}

// ==================== Global JSON Error Handler ====================
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === 'number' ? err.status : 500
  res.status(status).json({
    success: false,
    message: String(err?.message || '服务器内部错误'),
  })
})

// ==================== Boot Sequence ====================
async function bootstrap() {
  await repo.init()
  await jobQueue.start()

  const server = app.listen(PORT, HOST, () => {
    console.log(`[wAi] Enterprise Knowledge Workspace running on http://${HOST}:${PORT}`)
    console.log(`[wAi] Persistence: ${db.label}`)
    const lanIps = getLanIps()
    if (lanIps.length) {
      console.log(`[wAi] LAN URL: http://${lanIps[0]}:${PORT}`)
    }
  })

  const gracefulExit = async () => {
    jobQueue.stop()
    llamaManager.shutdownAll()
    server.close()
    await db.close()
    process.exit(0)
  }

  process.on('SIGINT', () => void gracefulExit())
  process.on('SIGTERM', () => void gracefulExit())
}

bootstrap().catch((err) => {
  console.error('[wAi] Fatal boot error:', err)
  process.exit(1)
})
