import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import express, { type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import {
  globalAuthGate,
  hashPassword,
  requireSuperAdmin,
  roleToDefaultClearance,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from './auth.js'
import { parseAttachmentBuffer, verifyFileMagicBytes } from './attachments/attachmentService.js'
import { executeCloudSyncJob, fetchAndExtractWebDocument } from './cloudSync.js'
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
import { circuitBreakers } from './resilience.js'
import { registerAgentRoutes } from './routes/agentRoutes.js'
import { createRateLimiter, getAllowedCorsOrigins, validateSecurityStartup } from './security/crypto.js'
import { repo } from './store.js'
import { tokenManager } from './tokenizer.js'
import type {
  ClearanceLevel,
  CloudConnectorConfig,
  DocumentAcl,
  KnowledgeBaseRecord,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  LlamaInstanceConfig,
  StorageBackendRecord,
  UserRoleCode,
  WaiUserRecord,
} from './types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const app = express()
const PORT = Number(process.env.WAI_PORT || 3800)
const HOST = process.env.WAI_HOST || '0.0.0.0'

const allowedOrigins = getAllowedCorsOrigins()
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true) // Same-origin / CLI / non-browser requests
      if (allowedOrigins === 'dev_local') {
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return cb(null, true)
        return cb(null, false)
      }
      return cb(null, allowedOrigins.includes(origin))
    },
    credentials: true,
  }),
)
app.use(express.json({ limit: '12mb' }))

app.get('/health', async (_req, res) => {
  try {
    await db.get(`SELECT 1 as ok`)
    res.json({ ok: true, db: db.dialect, hasPgVector: db.hasPgVector, hasSqliteFts5: db.hasSqliteFts5 })
  } catch (err: any) {
    res.status(503).json({ ok: false, error: String(err?.message || err) })
  }
})

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next)
  }

const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  message: '登录或注册请求过于频繁，请稍后再试',
})

// ==================== Global Default-Deny Auth Gate ====================
app.use(globalAuthGate)

function sanitizeConnector(c: CloudConnectorConfig): CloudConnectorConfig {
  const masked = c.token ? `••••${c.token.slice(-4)}` : c.tokenMasked || ''
  return { ...c, token: undefined, tokenEnc: undefined, tokenMasked: masked }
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

// ==================== Register Persistent Leased Async Job Workers ====================
jobQueue.register('doc.ingest', async (job, reportProgress) => {
  const payload = job.payload as {
    docId: string
    kbId: string
    folderPath?: string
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

    const { vectors, modelLabel, provider } = await embedTexts(chunkTexts, {
      maxSecurityLevel: payload.acl.securityLevel,
    })
    await reportProgress(80)

    const embNow = new Date().toISOString()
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
      embeddingProvider: provider,
      embeddingDim: vectors[idx]?.length || 0,
      embeddingNormalized: true,
      embeddingCreatedAt: embNow,
    }))

    const doc: KnowledgeDocRecord = {
      id: payload.docId,
      kbId: payload.kbId,
      folderPath: payload.folderPath || '',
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
    await repo.replaceDocumentChunks(payload.docId, doc.name, chunks)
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
  res.json({
    ok: true,
    service: 'wAi',
    db: db.label,
    hasPgVector: db.hasPgVector,
    hasSqliteFts5: db.hasSqliteFts5,
    time: new Date().toISOString(),
  })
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

// One-time secure production admin bootstrap (ONLY enabled when zero users exist!)
app.post(
  '/api/wai/auth/bootstrap',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const existing = await repo.listUsers()
    if (existing.length > 0) {
      res.status(403).json({ success: false, message: '系统已完成初始化，禁止重复调用 bootstrap' })
      return
    }
    const { username = 'admin', password, displayName = '系统管理员' } = req.body || {}
    if (!password || String(password).length < 10) {
      res.status(400).json({ success: false, message: '管理员初始密码至少需要 10 位强口令' })
      return
    }
    const now = new Date().toISOString()
    const adminUser: WaiUserRecord = {
      id: 'u-admin',
      username: String(username).trim(),
      displayName: String(displayName).trim() || '系统管理员',
      passwordHash: hashPassword(String(password)),
      role: 'super_admin',
      clearanceLevel: 4,
      primaryDeptId: 'dept-rd',
      extraDeptIds: [],
      status: 'active',
      createdAt: now,
    }
    await repo.insertUser(adminUser)
    await repo.addAudit(adminUser.id, adminUser.displayName, 'auth.bootstrap', adminUser.username, '完成一次性超级管理员初始化')
    const token = signAuthToken(adminUser.id)
    const pub = toPublicUser(adminUser)
    res.status(201).json({ success: true, token, realUser: pub, effectiveUser: pub, isImpersonating: false, switchableUsers: [pub] })
  }),
)

app.post(
  '/api/wai/auth/login',
  authRateLimiter,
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
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const { username, password, displayName, primaryDeptId, inviteCode } = req.body || {}
    const cleanUser = String(username || '').trim()
    if (cleanUser.length < 2 || String(password || '').length < 6) {
      res.status(400).json({ success: false, message: '用户名至少 2 位，密码至少 6 位' })
      return
    }
    if (await repo.findUserByUsername(cleanUser)) {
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

    const pub = toPublicUser(newUser)
    if (status === 'active') {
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
  asyncHandler(async (req, res) => {
    const isSuper = req.waiAuth!.realUser.role === 'super_admin'
    const [general, llamaBin, instances] = await Promise.all([
      repo.getGeneral(),
      llamaManager.checkBinary(),
      repo.getLlamaInstances(),
    ])
    const runtimes = await Promise.all(instances.map((i) => llamaManager.getRuntime(i)))
    const runningLlamaCount = runtimes.filter((r) => r.status === 'running').length

    res.json({
      ok: true,
      brandName: general.brandName || 'wAi',
      version: '2.1.0-unified',
      dbDialect: db.dialect,
      dbLabel: db.label,
      hasPgVector: db.hasPgVector,
      hasSqliteFts5: db.hasSqliteFts5,
      llamaBin,
      runningLlamaCount,
      totalLlamaCount: instances.length,
      tokenScale: tokenManager.getScale(),
      breakers: isSuper ? circuitBreakers.snapshots() : [],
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

app.get('/api/wai/departments', asyncHandler(async (_req, res) => res.json({ departments: await repo.listDepartments() })))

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
    await repo.addAudit(req.waiAuth!.realUser.id, req.waiAuth!.realUser.displayName, 'user.update', updated.username, `更新权限 role=${updated.role} L${updated.clearanceLevel}`)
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

// ==================== Knowledge Bases (L3/L4 Create, L4 Delete) ====================

app.get(
  '/api/wai/kbs',
  asyncHandler(async (_req, res) => {
    res.json({ kbs: await repo.getKnowledgeBases() })
  }),
)

app.post(
  '/api/wai/kbs',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    if (user.role !== 'super_admin' && user.role !== 'dept_admin') {
      res.status(403).json({ success: false, message: '仅 L3 部门管理员或 L4 系统管理员可新增知识库' })
      return
    }
    const b = req.body || {}
    const name = String(b.name || '').trim()
    if (!name) {
      res.status(400).json({ success: false, message: '知识库名称不能为空' })
      return
    }
    const kbs = await repo.getKnowledgeBases()
    if (kbs.some((k) => k.name === name)) {
      res.status(409).json({ success: false, message: `知识库「${name}」已存在` })
      return
    }
    const allowedTypes = ['文档库', 'Wiki', 'FAQ']
    const type = typeof b.type === 'string' && allowedTypes.includes(b.type.trim()) ? b.type.trim() : '文档库'
    const desc = String(b.desc || '').trim() || `${name} 知识库`
    const ownerDeptId =
      user.role === 'super_admin' && typeof b.ownerDeptId === 'string' && b.ownerDeptId.trim()
        ? b.ownerDeptId.trim()
        : user.primaryDeptId

    const record: KnowledgeBaseRecord = {
      id: `kb-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      name,
      type,
      desc,
      ownerDeptId,
      createdBy: user.username,
      createdAt: new Date().toISOString(),
    }
    kbs.push(record)
    await repo.setKnowledgeBases(kbs)
    await repo.addAudit(
      user.id,
      user.displayName,
      'kb.create',
      record.id,
      `新增归属知识库「${record.name}」(${record.type})`,
    )
    res.status(201).json({ success: true, kb: record })
  }),
)

app.delete(
  '/api/wai/kbs/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    if (user.role !== 'super_admin') {
      res.status(403).json({ success: false, message: '仅 L4 系统管理员可删除知识库' })
      return
    }
    const id = String(req.params.id)
    const kbs = await repo.getKnowledgeBases()
    const target = kbs.find((k) => k.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '知识库不存在' })
      return
    }
    if (kbs.length <= 1) {
      res.status(400).json({ success: false, message: '系统至少需保留一个知识库，无法删除最后一个知识库' })
      return
    }

    const docs = await repo.listDocuments()
    const attached = docs.filter((d) => d.kbId === id)
    const deleteDocs = req.query.deleteDocs === 'true'
    if (attached.length > 0 && !deleteDocs) {
      res.status(400).json({
        success: false,
        docCount: attached.length,
        message: `该知识库下仍有 ${attached.length} 篇文档，请先清理文档或确认连同文档一并删除`,
      })
      return
    }

    for (const d of attached) {
      await repo.deleteDocument(d.id)
    }

    const next = kbs.filter((k) => k.id !== id)
    await repo.setKnowledgeBases(next)
    await repo.addAudit(
      req.waiAuth!.realUser.id,
      req.waiAuth!.realUser.displayName,
      'kb.delete',
      target.id,
      `删除知识库「${target.name}」${attached.length ? `（同时清理 ${attached.length} 篇关联文档与切片）` : ''}`,
    )
    res.json({ success: true, deletedDocs: attached.length })
  }),
)

// ==================== Knowledge Documents, Full-Content Idempotent Async Ingest & Shared Space ====================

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
      if (access.isCrossDeptShare) sharedWithMe.push(enriched)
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

const kbBatchUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 200 },
})

const SUPPORTED_KB_DOC_EXTENSIONS = new Set(['.pdf', '.docx', '.xlsx', '.pptx', '.md', '.txt', '.csv', '.json'])
const MAX_KB_PARSED_CHARS = 300_000

function normalizeFolderPath(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/').replace(/\/+/g, '/').trim()
  if (!cleaned || cleaned === '/') return ''
  const withoutTrailing = cleaned.replace(/\/+$/, '')
  return withoutTrailing.startsWith('/') ? withoutTrailing : `/${withoutTrailing}`
}

function decodeMultipartFilename(name: string): string {
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8')
    if (!decoded.includes('\ufffd')) return decoded
  } catch {}
  return name
}

function buildAuthorizedDocAcl(
  user: WaiUserRecord,
  b: Record<string, any>,
): { ownerDeptId: string; chunkMode: 'standard' | 'acl'; acl: DocumentAcl } {
  const chunkMode = b.chunkMode === 'standard' ? 'standard' : 'acl'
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
  return { ownerDeptId, chunkMode, acl }
}

async function enqueueKnowledgeDocIngest(params: {
  user: WaiUserRecord
  kbId: string
  folderPath: string
  name: string
  origin: 'local' | 'cloud'
  platform: string
  parser: string
  chunkMode: 'standard' | 'acl'
  ownerDeptId: string
  acl: DocumentAcl
  rawContent: string
  idempotencyKey?: string
}) {
  const { user, kbId, folderPath, name, origin, platform, parser, chunkMode, ownerDeptId, acl, rawContent } = params
  const contentSha256 = crypto.createHash('sha256').update(rawContent).digest('hex')
  const idempotencyKey =
    params.idempotencyKey && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim()
      : `doc:${crypto
          .createHash('sha256')
          .update(`${user.id}|${kbId}|${folderPath}|${name}|${contentSha256}`)
          .digest('hex')
          .slice(0, 24)}`

  const docId = `doc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  const { job, deduplicated } = await jobQueue.enqueue({
    type: 'doc.ingest',
    idempotencyKey,
    contentSha256,
    createdBy: user.username,
    ownerUserId: user.id,
    ownerDeptId,
    payload: {
      docId,
      kbId,
      folderPath,
      name,
      origin,
      platform,
      parser,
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
      folderPath,
      name,
      origin,
      platform,
      parser,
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
    return { deduplicated: false, document: placeholder, job }
  }

  const existingDocId = String((job.payload as any)?.docId || docId)
  const existingDoc = await repo.findDocument(existingDocId)
  return { deduplicated: true, document: existingDoc, job }
}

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
    const folderPath = normalizeFolderPath(String(b.folderPath || ''))
    const rawContent = String(b.sampleContent || b.content || b.rawContent || '')
    const { ownerDeptId, chunkMode, acl } = buildAuthorizedDocAcl(user, b)

    const result = await enqueueKnowledgeDocIngest({
      user,
      kbId,
      folderPath,
      name,
      origin: b.origin === 'cloud' ? 'cloud' : 'local',
      platform: String(b.platform || '本地上传'),
      parser: String(b.parser || '内置文档解析器'),
      chunkMode,
      ownerDeptId,
      acl,
      rawContent,
      idempotencyKey: typeof b.idempotencyKey === 'string' ? b.idempotencyKey : undefined,
    })

    res.status(result.deduplicated ? 200 : 202).json({
      success: true,
      deduplicated: result.deduplicated,
      document: result.document,
      job: { id: result.job.id, status: result.job.status },
    })
  }),
)

/** Batch local files & folder upload (supports native webkitdirectory + multi-file selection) */
app.post(
  '/api/wai/documents/upload-batch',
  (req, res, next) => {
    const user = req.waiAuth?.effectiveUser
    if (!user || user.role === 'viewer') {
      res.status(403).json({ success: false, message: '只读访客无权上传知识文档' })
      return
    }
    kbBatchUpload.array('files', 200)(req, res, (err: any) => {
      if (err) {
        res.status(400).json({ success: false, message: `文件批量上传失败：${err?.message || err}` })
        return
      }
      next()
    })
  },
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const files = (req.files as Express.Multer.File[]) || []
    if (!files.length) {
      res.status(400).json({ success: false, message: '请先选择至少一个本地文件或文件夹' })
      return
    }

    const b = req.body || {}
    const kbId = String(b.kbId || 'kb-1')
    const { ownerDeptId, chunkMode, acl } = buildAuthorizedDocAcl(user, b)

    let relativePaths: string[] = []
    if (typeof b.relativePaths === 'string' && b.relativePaths.trim()) {
      try {
        const parsed = JSON.parse(b.relativePaths)
        if (Array.isArray(parsed)) relativePaths = parsed.map((x) => String(x || ''))
      } catch {}
    }

    const results: Array<{
      filename: string
      folderPath: string
      status: 'queued' | 'deduplicated' | 'skipped' | 'error'
      docId?: string
      jobId?: string
      reason?: string
    }> = []

    let queued = 0
    let deduplicated = 0
    let skipped = 0
    let failed = 0

    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const rawRel = (relativePaths[i] || '').replace(/\\/g, '/').trim()
      const decodedOriginal = decodeMultipartFilename(file.originalname || `file-${i + 1}`)
      const filename = rawRel ? path.posix.basename(rawRel) : path.posix.basename(decodedOriginal)
      const relDir = rawRel && rawRel.includes('/') ? path.posix.dirname(rawRel) : ''
      const folderPath = relDir && relDir !== '.' ? normalizeFolderPath(relDir) : ''

      // Skip OS metadata / hidden files automatically when syncing whole folders
      if (filename.startsWith('.') || filename === 'Thumbs.db' || filename === 'desktop.ini') {
        skipped++
        results.push({ filename, folderPath, status: 'skipped', reason: '已自动跳过系统隐藏文件' })
        continue
      }

      const ext = path.extname(filename).toLowerCase()
      if (!SUPPORTED_KB_DOC_EXTENSIONS.has(ext)) {
        skipped++
        results.push({
          filename,
          folderPath,
          status: 'skipped',
          reason: `不支持的文件格式 (${ext || '无扩展名'})，支持 PDF/DOCX/XLSX/PPTX/MD/TXT/CSV/JSON`,
        })
        continue
      }

      const magic = verifyFileMagicBytes(file.buffer, ext)
      if (!magic.valid) {
        failed++
        results.push({ filename, folderPath, status: 'error', reason: magic.reason || '文件头校验失败' })
        continue
      }

      try {
        const parsedText = (await parseAttachmentBuffer(file.buffer, filename, file.mimetype)).slice(
          0,
          MAX_KB_PARSED_CHARS,
        )
        if (!parsedText.trim()) {
          failed++
          results.push({ filename, folderPath, status: 'error', reason: '未提取到可索引的正文内容' })
          continue
        }

        const enq = await enqueueKnowledgeDocIngest({
          user,
          kbId,
          folderPath,
          name: filename,
          origin: 'local',
          platform: folderPath ? '本地文件夹同步' : '本地批量上传',
          parser: '内置文档解析器',
          chunkMode,
          ownerDeptId,
          acl,
          rawContent: parsedText,
        })

        if (enq.deduplicated) {
          deduplicated++
          results.push({
            filename,
            folderPath,
            status: 'deduplicated',
            docId: enq.document?.id,
            jobId: enq.job.id,
          })
        } else {
          queued++
          results.push({
            filename,
            folderPath,
            status: 'queued',
            docId: enq.document?.id,
            jobId: enq.job.id,
          })
        }
      } catch (err: any) {
        failed++
        results.push({ filename, folderPath, status: 'error', reason: String(err?.message || err) })
      }
    }

    await repo.addAudit(
      user.id,
      user.displayName,
      'doc.upload_batch',
      kbId,
      `批量上传本地文档 ${files.length} 个：入队 ${queued}，去重 ${deduplicated}，跳过 ${skipped}，失败 ${failed}`,
    )

    res.status(queued > 0 ? 202 : 200).json({
      success: queued + deduplicated > 0,
      summary: { total: files.length, queued, deduplicated, skipped, failed },
      results,
    })
  }),
)

/** Batch cloud document URL import (supports unlimited URLs with SSRF protection & bounded concurrency) */
app.post(
  '/api/wai/documents/import-urls',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    if (user.role === 'viewer') {
      res.status(403).json({ success: false, message: '只读访客无权导入云端文档' })
      return
    }
    const b = req.body || {}
    const rawUrls: unknown[] = Array.isArray(b.urls) ? b.urls : typeof b.url === 'string' ? [b.url] : []
    const uniqueUrls: string[] = []
    const seen = new Set<string>()
    for (const item of rawUrls) {
      const s = String(item || '').trim()
      if (!s || seen.has(s)) continue
      seen.add(s)
      uniqueUrls.push(s)
    }

    if (!uniqueUrls.length) {
      res.status(400).json({ success: false, message: '请填写至少一个有效的文档链接' })
      return
    }

    const kbId = String(b.kbId || 'kb-1')
    const { ownerDeptId, chunkMode, acl } = buildAuthorizedDocAcl(user, b)

    const results: Array<{
      url: string
      title?: string
      folderPath?: string
      status: 'queued' | 'deduplicated' | 'error'
      docId?: string
      jobId?: string
      reason?: string
    }> = new Array(uniqueUrls.length)

    let queued = 0
    let deduplicated = 0
    let failed = 0

    // Bounded worker pool (concurrency = 4) so unlimited URL lists execute safely and smoothly
    let cursor = 0
    const workerCount = Math.min(4, uniqueUrls.length)
    const runWorker = async () => {
      while (true) {
        const idx = cursor++
        if (idx >= uniqueUrls.length) break
        const url = uniqueUrls[idx]
        try {
          const extracted = await fetchAndExtractWebDocument(url, {
            isSuperAdmin: user.role === 'super_admin',
          })
          const enq = await enqueueKnowledgeDocIngest({
            user,
            kbId,
            folderPath: extracted.folderPath,
            name: extracted.title,
            origin: 'cloud',
            platform: '云端文档链接',
            parser: '云端链接批量解析',
            chunkMode,
            ownerDeptId,
            acl,
            rawContent: extracted.content.slice(0, MAX_KB_PARSED_CHARS),
          })

          if (enq.deduplicated) {
            deduplicated++
            results[idx] = {
              url,
              title: extracted.title,
              folderPath: extracted.folderPath,
              status: 'deduplicated',
              docId: enq.document?.id,
              jobId: enq.job.id,
            }
          } else {
            queued++
            results[idx] = {
              url,
              title: extracted.title,
              folderPath: extracted.folderPath,
              status: 'queued',
              docId: enq.document?.id,
              jobId: enq.job.id,
            }
          }
        } catch (err: any) {
          failed++
          results[idx] = {
            url,
            status: 'error',
            reason: String(err?.message || err),
          }
        }
      }
    }

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()))

    await repo.addAudit(
      user.id,
      user.displayName,
      'doc.import_urls',
      kbId,
      `批量解析云端文档链接 ${uniqueUrls.length} 个：入队 ${queued}，去重 ${deduplicated}，失败 ${failed}`,
    )

    res.status(queued > 0 ? 202 : 200).json({
      success: queued + deduplicated > 0,
      summary: { total: uniqueUrls.length, queued, deduplicated, failed },
      results,
    })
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
      `更新 ACL (mode=${nextChunkMode}, vis=${nextAcl.visibility}, L${nextAcl.securityLevel})`,
    )
    res.json({ success: true, document: await repo.findDocument(doc.id) })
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
    await repo.addAudit(user.id, user.displayName, 'doc.revoke_share', doc.name, '撤回跨部门共享，关联记忆实时失效')
    res.json({
      success: true,
      document: await repo.findDocument(doc.id),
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

// ==================== Hybrid RAG Search ====================

app.post(
  '/api/wai/rag/search',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const { query, kbIds, includeSharedSpace = true, scope, maxAllowedSecurityLevel, topK = 5 } = req.body || {}
    if (!query || !String(query).trim()) {
      res.status(400).json({ success: false, message: '检索内容不能为空' })
      return
    }
    const result = await hybridSearchAuthorized({
      user,
      query: String(query),
      kbIds: Array.isArray(kbIds) ? kbIds.map(String) : undefined,
      includeSharedSpace: Boolean(includeSharedSpace),
      scope,
      maxAllowedSecurityLevel: [1, 2, 3, 4].includes(Number(maxAllowedSecurityLevel))
        ? (Number(maxAllowedSecurityLevel) as ClearanceLevel)
        : 4,
      topK: Math.min(20, Math.max(1, Number(topK) || 5)),
    })
    res.json({
      success: true,
      hits: result.hits,
      authorizedCount: result.hits.length,
      retrievalEngine: result.retrievalEngine,
      rerankEngine: result.rerankEngine,
      dlpTriggeredCount: result.dlpTriggeredCount,
      latencyMs: result.latencyMs,
    })
  }),
)

// ==================== Long-Term Memory (Resource-Level Auth Fixed!) ====================

app.get(
  '/api/wai/memory',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const [policy, evaluated] = await Promise.all([repo.getMemoryPolicy(), evaluateUserMemories(user)])
    res.json({ policy, items: evaluated.allOwned, activeCount: evaluated.injectable.length })
  }),
)

// Fixed Resource-Level Auth: updating global memory security policy requires Super Admin!
app.put(
  '/api/wai/memory',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const cur = await repo.getMemoryPolicy()
    const b = req.body || {}
    const next = {
      enabled: typeof b.enabled === 'boolean' ? b.enabled : cur.enabled,
      autoExtract: typeof b.autoExtract === 'boolean' ? b.autoExtract : cur.autoExtract,
      maxInjectItems:
        typeof b.maxInjectItems === 'number' ? Math.min(50, Math.max(1, Math.round(b.maxInjectItems))) : cur.maxInjectItems,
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

// ==================== Exact Tokenizer & Context Compaction (with Cold History Archiving!) ====================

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
      res.json({ success: true, tokens: exact.tokens, method: exact.method, scale: tokenManager.getScale() })
      return
    }
    res.json({ success: true, tokens: tokenManager.countScaled(combined), method: 'bpe_calibrated', scale: tokenManager.getScale() })
  }),
)

app.post(
  '/api/wai/context/compact',
  asyncHandler(async (req, res) => {
    const user = req.waiAuth!.effectiveUser
    const { messages, keepRecent, sessionId } = req.body || {}
    let trustedPrevSummary = ''
    let trustedPrevDocs: string[] = []
    let verifiedSessionId: string | undefined

    // Resource-level auth: NEVER allow compacting or archiving another user's session!
    if (typeof sessionId === 'string' && sessionId.trim()) {
      const sess = await repo.findSessionForUser(sessionId.trim(), user.id)
      if (!sess) {
        res.status(404).json({ success: false, message: '会话不存在或无权操作' })
        return
      }
      verifiedSessionId = sess.id
      trustedPrevSummary = sess.compactedSummary || ''
      trustedPrevDocs = sess.compactedSourceDocIds || []
    }

    // Load messages from DB if session verified and client didn't pass messages; reject forged system/tool roles
    let compactMessages: CompactableMessage[] = []
    if (verifiedSessionId && (!Array.isArray(messages) || messages.length === 0)) {
      const persisted = await repo.listSessionMessages(verifiedSessionId, false)
      compactMessages = persisted
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          id: m.id,
          role: m.role as 'user' | 'assistant',
          content: m.content,
          thinking: m.thinking,
          sourceDocIds: Array.isArray(m.citations)
            ? m.citations.map((c: any) => String(c.docId || '')).filter(Boolean)
            : [],
          createdAt: m.createdAt,
        }))
    } else if (Array.isArray(messages)) {
      for (const m of messages) {
        if (m?.role === 'system') {
          res.status(400).json({ success: false, message: '安全策略拦截：压缩接口禁止提交伪造 system 消息' })
          return
        }
      }
      compactMessages = messages as CompactableMessage[]
    }

    const result = await compactConversation({
      messages: compactMessages,
      previousSummary: trustedPrevSummary,
      previousSourceDocIds: trustedPrevDocs,
      keepRecent: typeof keepRecent === 'number' ? keepRecent : undefined,
      sessionId: verifiedSessionId,
      ownerUserId: user.id,
    })
    res.json({ success: true, ...result })
  }),
)

// ==================== Resource-Level Authorized Jobs ====================

app.get(
  '/api/wai/jobs',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40))
    const jobs = await jobQueue.listForUser(req.waiAuth!.effectiveUser, limit)
    res.json({ jobs })
  }),
)

app.get(
  '/api/wai/jobs/:id',
  asyncHandler(async (req, res) => {
    const job = await jobQueue.getForUser(String(req.params.id), req.waiAuth!.effectiveUser)
    if (!job) {
      res.status(404).json({ success: false, message: '任务不存在' })
      return
    }
    res.json({ job })
  }),
)

// ==================== Parsers, Storage & Cloud Connectors ====================

app.get('/api/wai/parsers', asyncHandler(async (_req, res) => res.json({ parsers: await repo.getParsers() })))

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

app.get('/api/wai/storages', asyncHandler(async (_req, res) => res.json({ storages: await repo.getStorages() })))

app.post(
  '/api/wai/storages',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {}
    if (!b.name || !String(b.name).trim()) {
      res.status(400).json({ success: false, message: '存储名称不能为空' })
      return
    }
    const storages = await repo.getStorages()
    const record: StorageBackendRecord = {
      id: `st-${Date.now()}`,
      name: String(b.name).trim(),
      provider: ['LOCAL', 'MINIO', 'S3', 'OSS', 'COS'].includes(b.provider) ? b.provider : 'LOCAL',
      meta: String(b.meta || '').trim(),
      isDefault: Boolean(b.isDefault) || storages.length === 0,
    }
    if (record.isDefault) storages.forEach((s) => (s.isDefault = false))
    storages.push(record)
    await repo.setStorages(storages)
    await repo.addAudit(
      req.waiAuth!.realUser.id,
      req.waiAuth!.realUser.displayName,
      'storage.create',
      record.id,
      `新增存储后端「${record.name}」(${record.provider})`,
    )
    res.status(201).json({ success: true, storage: record })
  }),
)

app.put(
  '/api/wai/storages/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const storages = await repo.getStorages()
    const target = storages.find((s) => s.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '存储配置不存在' })
      return
    }
    const b = req.body || {}
    if (typeof b.name === 'string') {
      const nextName = b.name.trim()
      if (!nextName) {
        res.status(400).json({ success: false, message: '存储名称不能为空' })
        return
      }
      target.name = nextName
    }
    if (['LOCAL', 'MINIO', 'S3', 'OSS', 'COS'].includes(b.provider)) {
      target.provider = b.provider
    }
    if (typeof b.meta === 'string') {
      target.meta = b.meta.trim()
    }
    await repo.setStorages(storages)
    await repo.addAudit(
      req.waiAuth!.realUser.id,
      req.waiAuth!.realUser.displayName,
      'storage.update',
      target.id,
      `更新存储后端「${target.name}」(${target.provider})`,
    )
    res.json({ success: true, storage: target })
  }),
)

app.put(
  '/api/wai/storages/:id/default',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const storages = await repo.getStorages()
    const target = storages.find((s) => s.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '存储配置不存在' })
      return
    }
    storages.forEach((s) => (s.isDefault = s.id === id))
    await repo.setStorages(storages)
    await repo.addAudit(
      req.waiAuth!.realUser.id,
      req.waiAuth!.realUser.displayName,
      'storage.set_default',
      target.id,
      `切换默认存储后端为「${target.name}」`,
    )
    res.json({ success: true })
  }),
)

app.delete(
  '/api/wai/storages/:id',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const id = String(req.params.id)
    const storages = await repo.getStorages()
    const target = storages.find((s) => s.id === id)
    if (!target) {
      res.status(404).json({ success: false, message: '存储配置不存在' })
      return
    }
    if (storages.length <= 1) {
      res.status(400).json({ success: false, message: '系统至少需保留一个存储后端，无法删除最后一个配置' })
      return
    }
    if (target.isDefault) {
      res.status(400).json({ success: false, message: '当前默认使用中的存储后端不可删除，请先将其他存储后端设为默认' })
      return
    }
    const next = storages.filter((s) => s.id !== id)
    await repo.setStorages(next)
    await repo.addAudit(
      req.waiAuth!.realUser.id,
      req.waiAuth!.realUser.displayName,
      'storage.delete',
      target.id,
      `删除非默认存储后端配置「${target.name}」(${target.provider})，未影响已有物理文件`,
    )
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
    if (b.defaultChunkMode === 'standard' || b.defaultChunkMode === 'acl') target.defaultChunkMode = b.defaultChunkMode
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
    const minuteSlot = Math.floor(Date.now() / 60000)
    const { job, deduplicated } = await jobQueue.enqueue({
      type: 'cloud.sync',
      idempotencyKey: `cloud-sync:${id}:${minuteSlot}`,
      createdBy: req.waiAuth!.realUser.username,
      ownerUserId: req.waiAuth!.realUser.id,
      ownerDeptId: req.waiAuth!.realUser.primaryDeptId,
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
      job: { id: job.id, status: job.status },
      message: deduplicated
        ? `同步任务已在队列中，已自动幂等去重`
        : `已启动「${target.name}」云端文档拉取同步`,
    })
  }),
)

// ==================== Audit Logs & Local Engines (Super Admin) ====================

app.get(
  '/api/wai/audit-logs',
  requireSuperAdmin,
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 60))
    res.json({ logs: await repo.listAuditLogs(limit) })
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
    res.json(await llamaManager.scanGgufDirectories(dirs))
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
    const updated: LlamaInstanceConfig = { ...list[idx], ...(req.body || {}), id, updatedAt: new Date().toISOString() }
    list[idx] = updated
    await repo.setLlamaInstances(list)
    res.json({
      success: true,
      instance: { ...updated, baseUrl: llamaManager.getBaseUrl(updated), runtime: await llamaManager.getRuntime(updated) },
    })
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

app.post('/api/wai/llama/instances/:id/start', requireSuperAdmin, asyncHandler(async (req, res) => res.json({ success: true, runtime: await llamaManager.startInstance(String(req.params.id)) })))
app.post('/api/wai/llama/instances/:id/stop', requireSuperAdmin, asyncHandler(async (req, res) => res.json({ success: true, runtime: await llamaManager.stopInstance(String(req.params.id)) })))
app.post('/api/wai/llama/instances/:id/probe', requireSuperAdmin, asyncHandler(async (req, res) => res.json({ success: true, runtime: await llamaManager.probeInstance(String(req.params.id)) })))
app.get('/api/wai/llama/instances/:id/logs', requireSuperAdmin, (req, res) => res.json({ logs: llamaManager.getLogs(String(req.params.id)) }))
app.post('/api/wai/llama/instances/:id/register-model', requireSuperAdmin, asyncHandler(async (req, res) => res.json(await llamaManager.registerToModelCatalog(String(req.params.id)))))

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
      res.json({ connected: true, baseUrl: base, models: Array.isArray(data?.models) ? data.models : [] })
    } catch (err: any) {
      res.json({ connected: false, baseUrl: base, models: [], error: err?.name === 'TimeoutError' ? '连接超时' : String(err?.message || '未连接') })
    }
  }),
)

// ==================== Register Unified Agent, Skills, MCP, Sessions, SSE Chat & Eval Routes ====================
registerAgentRoutes(app)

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

async function bootstrap() {
  const sec = validateSecurityStartup()
  for (const w of sec.warnings) {
    console.warn(`[wAi Security (${sec.mode})] ${w}`)
  }
  await repo.init()
  await jobQueue.start()

  const server = app.listen(PORT, HOST, () => {
    console.log(`[wAi] Enterprise AI Knowledge Workspace running on http://${HOST}:${PORT}`)
    console.log(`[wAi] Persistence: ${db.label} (pgvector=${db.hasPgVector}, fts5=${db.hasSqliteFts5})`)
  })

  const gracefulExit = async () => {
    await jobQueue.stopAndDrain(4000)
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
