import 'dotenv/config'
import cors from 'cors'
import crypto from 'node:crypto'
import express from 'express'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  canManageDocAcl,
  dlpTracker,
  evaluateAclAccess,
  evaluateUserMemories,
  getUserDepts,
  retrieveAuthorizedChunks,
} from './aclEngine.js'
import {
  hashPassword,
  requireAuth,
  requireSuperAdmin,
  resolveAuthFromRequest,
  roleToDefaultClearance,
  signAuthToken,
  toPublicUser,
  verifyPassword,
} from './auth.js'
import { compactConversation, getThinkingBudgetTokens } from './contextCompactor.js'
import { llamaManager } from './llamaManager.js'
import { stateStore } from './store.js'
import type {
  AgentPermissionConfig,
  ChunkMode,
  ClearanceLevel,
  DeptInviteLink,
  DocVisibility,
  DocumentAcl,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  LlamaInstanceConfig,
  MemoryItem,
  ReasoningEffort,
  SharedPermissionLevel,
  UserRoleCode,
  WaiUserRecord,
} from './types.js'
import { checkWeKnoraHealth, proxyToWeKnora } from './weknoraProxy.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.WAI_PORT || 3800)
const HOST = process.env.WAI_HOST || '0.0.0.0'

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces()
  const ips: string[] = []
  for (const entries of Object.values(nets)) {
    if (!entries) continue
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push(net.address)
      }
    }
  }
  return ips
}

const app = express()
app.use(cors())

// Transparently stream /api/v1/* directly to core backend
app.use('/api/v1', (req, res) => {
  void proxyToWeKnora(req, res)
})

app.use(express.json({ limit: '10mb' }))

function getEffectiveUserOrDefault(req: express.Request): WaiUserRecord {
  const ctx = resolveAuthFromRequest(req)
  if (ctx) return ctx.effectiveUser
  return stateStore.get().users[0]
}

// ==================== Authentication, Self-Registration & Invite Links ====================
app.get('/api/wai/auth/public-info', (_req, res) => {
  const state = stateStore.get()
  res.json({
    success: true,
    data: {
      brandName: state.general.brandName,
      departments: state.departments.map((d) => ({ id: d.id, name: d.name, code: d.code })),
    },
  })
})

app.get('/api/wai/network-info', requireAuth, (_req, res) => {
  const ips = getLanIpv4Addresses()
  res.json({
    success: true,
    data: {
      port: PORT,
      lanIps: ips,
      recommendedOrigin: ips[0] ? `http://${ips[0]}:${PORT}` : `http://127.0.0.1:${PORT}`,
    },
  })
})

app.get('/api/wai/invites/verify/:code', (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase()
  const state = stateStore.get()
  const inv = state.invites.find((x) => x.code.toUpperCase() === code)
  if (!inv || !inv.active) {
    res.status(404).json({ success: false, message: '邀请码无效或已被管理员停用' })
    return
  }
  if (inv.expiresAt && Date.parse(inv.expiresAt) < Date.now()) {
    res.status(410).json({ success: false, message: '该部门邀请链接已过期，请联系管理员重新生成' })
    return
  }
  if (inv.maxUses > 0 && inv.usedCount >= inv.maxUses) {
    res.status(410).json({ success: false, message: '该邀请链接已达最大使用次数' })
    return
  }
  const dept = state.departments.find((d) => d.id === inv.deptId)
  res.json({
    success: true,
    data: {
      code: inv.code,
      deptId: inv.deptId,
      deptName: dept?.name || inv.deptId,
      role: inv.role,
      clearanceLevel: inv.clearanceLevel,
      expiresAt: inv.expiresAt || null,
    },
  })
})

app.post('/api/wai/auth/register', (req, res) => {
  const b = req.body || {}
  const username = String(b.username || '').trim()
  const password = String(b.password || '').trim()
  const displayName = String(b.displayName || '').trim() || username
  const inviteCode = String(b.inviteCode || '').trim().toUpperCase()
  const requestedDeptId = String(b.primaryDeptId || '').trim()

  if (!username || username.length < 2) {
    res.status(400).json({ success: false, message: '请填写至少 2 位登录账号' })
    return
  }
  if (password.length < 6) {
    res.status(400).json({ success: false, message: '请设置至少 6 位登录密码' })
    return
  }
  const state = stateStore.get()
  if (state.users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    res.status(409).json({ success: false, message: `账号「${username}」已被注册，请更换用户名` })
    return
  }

  // Case A: Invite Link Registration -> auto-assign department, role & clearance, activate immediately!
  if (inviteCode) {
    const inv = state.invites.find((x) => x.code.toUpperCase() === inviteCode)
    if (!inv || !inv.active) {
      res.status(400).json({ success: false, message: '邀请码无效或已停用' })
      return
    }
    if (inv.expiresAt && Date.parse(inv.expiresAt) < Date.now()) {
      res.status(400).json({ success: false, message: '该邀请链接已过期' })
      return
    }
    if (inv.maxUses > 0 && inv.usedCount >= inv.maxUses) {
      res.status(400).json({ success: false, message: '该邀请链接已达使用上限' })
      return
    }

    const newUser: WaiUserRecord = {
      id: `u-${Date.now()}`,
      username,
      displayName,
      passwordHash: hashPassword(password),
      role: inv.role,
      clearanceLevel: inv.clearanceLevel,
      primaryDeptId: inv.deptId,
      extraDeptIds: [],
      status: 'active',
      invitedByCode: inv.code,
      createdAt: new Date().toISOString(),
    }

    stateStore.update((draft) => {
      draft.users.push(newUser)
      const targetInv = draft.invites.find((x) => x.code === inv.code)
      if (targetInv) targetInv.usedCount += 1
    })
    stateStore.addAudit(
      newUser.id,
      newUser.displayName,
      'auth.register_invite',
      newUser.username,
      `通过邀请码 ${inv.code} 注册并自动加入部门 ${inv.deptId} (L${inv.clearanceLevel})`,
    )

    const token = signAuthToken(newUser.id)
    res.json({
      success: true,
      data: {
        pendingApproval: false,
        token,
        realUser: toPublicUser(newUser),
        effectiveUser: toPublicUser(newUser),
        isImpersonating: false,
        switchableUsers: [],
      },
      message: '注册成功！已自动绑定对应部门与权限等级',
    })
    return
  }

  // Case B: Open Registration without invite code -> pending approval (cannot access data until admin approves!)
  const deptId =
    state.departments.some((d) => d.id === requestedDeptId)
      ? requestedDeptId
      : state.departments[0]?.id || 'dept-rd'

  const pendingUser: WaiUserRecord = {
    id: `u-${Date.now()}`,
    username,
    displayName,
    passwordHash: hashPassword(password),
    role: 'viewer',
    clearanceLevel: 1,
    primaryDeptId: deptId,
    extraDeptIds: [],
    status: 'pending',
    createdAt: new Date().toISOString(),
  }
  stateStore.update((draft) => {
    draft.users.push(pendingUser)
  })
  stateStore.addAudit(
    pendingUser.id,
    pendingUser.displayName,
    'auth.register_pending',
    pendingUser.username,
    `提交自助注册申请，申请部门 ${deptId}（待管理员审批）`,
  )

  res.json({
    success: true,
    data: { pendingApproval: true },
    message: '注册申请已提交！请通知管理员在「设置中心 → 账号与部门权限」中批准并分配部门权限后即可登录。',
  })
})

app.post('/api/wai/auth/login', (req, res) => {
  const { username, password } = req.body || {}
  const uName = String(username || '').trim()
  const pwd = String(password || '')
  if (!uName || !pwd) {
    res.status(400).json({ success: false, message: '请输入账号和密码' })
    return
  }

  const user = stateStore.get().users.find(
    (u) => u.username.toLowerCase() === uName.toLowerCase(),
  )
  if (!user || !verifyPassword(pwd, user.passwordHash)) {
    res.status(401).json({ success: false, message: '账号或密码错误' })
    return
  }
  if (user.status === 'pending') {
    res.status(403).json({ success: false, message: '您的注册申请尚在等待管理员审批，审批通过后即可登录' })
    return
  }
  if (user.status !== 'active') {
    res.status(403).json({ success: false, message: '该账号已被停用，请联系管理员' })
    return
  }

  const token = signAuthToken(user.id)
  stateStore.addAudit(user.id, user.displayName, 'auth.login', user.username, '账号密码登录成功')

  const switchableUsers =
    user.role === 'super_admin'
      ? stateStore.get().users.filter((u) => u.status === 'active').map(toPublicUser)
      : []

  res.json({
    success: true,
    data: {
      token,
      realUser: toPublicUser(user),
      effectiveUser: toPublicUser(user),
      isImpersonating: false,
      switchableUsers,
    },
  })
})

// Department Invite Links Management (L4 Super Admin or L3 Dept Admin for own dept)
app.get('/api/wai/invites', requireAuth, (req, res) => {
  const { effectiveUser, realUser } = req.waiAuth!
  const all = stateStore.get().invites
  const visible =
    realUser.role === 'super_admin'
      ? all
      : effectiveUser.role === 'dept_admin'
        ? all.filter((i) => getUserDepts(effectiveUser).includes(i.deptId))
        : []
  res.json({ success: true, data: visible })
})

app.post('/api/wai/invites', requireAuth, (req, res) => {
  const { effectiveUser, realUser } = req.waiAuth!
  if (realUser.role !== 'super_admin' && effectiveUser.role !== 'dept_admin') {
    res.status(403).json({ success: false, message: '仅超级管理员 (L4) 或部门管理员 (L3) 可生成部门邀请链接' })
    return
  }

  const b = req.body || {}
  const deptId = String(b.deptId || effectiveUser.primaryDeptId)
  if (realUser.role !== 'super_admin' && !getUserDepts(effectiveUser).includes(deptId)) {
    res.status(403).json({ success: false, message: '部门管理员仅可生成本部门的邀请链接' })
    return
  }

  const dept = stateStore.get().departments.find((d) => d.id === deptId)
  if (!dept) {
    res.status(400).json({ success: false, message: '目标部门不存在' })
    return
  }

  const requestedRole: UserRoleCode = ['dept_admin', 'contributor', 'viewer'].includes(b.role)
    ? b.role
    : 'contributor'
  const role: UserRoleCode =
    realUser.role !== 'super_admin' && requestedRole === 'dept_admin' ? 'contributor' : requestedRole
  const maxAllowedClearance = realUser.role === 'super_admin' ? 4 : Math.min(3, effectiveUser.clearanceLevel)
  const rawClearance = [1, 2, 3, 4].includes(Number(b.clearanceLevel))
    ? Number(b.clearanceLevel)
    : roleToDefaultClearance(role)
  const clearanceLevel = Math.min(maxAllowedClearance, rawClearance) as ClearanceLevel

  const rand = crypto.randomBytes(3).toString('hex').toUpperCase()
  const code = `WAI-${dept.code}-${rand}`
  const expireDays = Number(b.expireDays || 7)
  const expiresAt =
    expireDays > 0 ? new Date(Date.now() + expireDays * 24 * 60 * 60 * 1000).toISOString() : null

  const invite: DeptInviteLink = {
    code,
    deptId,
    role,
    clearanceLevel,
    createdById: effectiveUser.id,
    createdByName: effectiveUser.displayName,
    maxUses: Math.max(0, Number(b.maxUses || 0)),
    usedCount: 0,
    expiresAt,
    active: true,
    createdAt: new Date().toISOString(),
  }

  stateStore.update((draft) => {
    draft.invites.unshift(invite)
  })
  stateStore.addAudit(
    effectiveUser.id,
    effectiveUser.displayName,
    'invite.create',
    code,
    `生成「${dept.name} · L${clearanceLevel}」部门邀请链接`,
  )
  res.json({ success: true, data: invite })
})

app.delete('/api/wai/invites/:code', requireAuth, (req, res) => {
  const { effectiveUser, realUser } = req.waiAuth!
  if (realUser.role !== 'super_admin' && effectiveUser.role !== 'dept_admin') {
    res.status(403).json({ success: false, message: '无权停用邀请链接' })
    return
  }
  const code = req.params.code
  stateStore.update((draft) => {
    draft.invites = draft.invites.filter((x) => x.code !== code)
  })
  res.json({ success: true })
})

// Approve or Reject Pending Registrations
app.post('/api/wai/users/:id/approve', requireSuperAdmin, (req, res) => {
  const id = req.params.id
  const b = req.body || {}
  let target: WaiUserRecord | undefined
  stateStore.update((draft) => {
    const u = draft.users.find((x) => x.id === id)
    if (!u) return
    u.status = 'active'
    if (['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(b.role)) u.role = b.role
    if ([1, 2, 3, 4].includes(Number(b.clearanceLevel))) u.clearanceLevel = Number(b.clearanceLevel) as ClearanceLevel
    if (typeof b.primaryDeptId === 'string' && b.primaryDeptId) u.primaryDeptId = b.primaryDeptId
    target = u
  })
  if (!target) {
    res.status(404).json({ success: false, message: '申请账号不存在' })
    return
  }
  const actor = req.waiAuth!.realUser
  stateStore.addAudit(
    actor.id,
    actor.displayName,
    'user.approve',
    target.username,
    `批准注册并分配部门 ${target.primaryDeptId} (L${target.clearanceLevel} / ${target.role})`,
  )
  res.json({ success: true, data: toPublicUser(target) })
})

app.get('/api/wai/auth/me', requireAuth, (req, res) => {
  const { realUser, effectiveUser, isImpersonating } = req.waiAuth!
  const switchableUsers =
    realUser.role === 'super_admin'
      ? stateStore.get().users.filter((u) => u.status === 'active').map(toPublicUser)
      : []

  res.json({
    success: true,
    data: {
      realUser: toPublicUser(realUser),
      effectiveUser: toPublicUser(effectiveUser),
      isImpersonating,
      switchableUsers,
    },
  })
})

// ==================== Departments & Users Management ====================
app.get('/api/wai/departments', requireAuth, (_req, res) => {
  res.json({ success: true, data: stateStore.get().departments })
})

app.post('/api/wai/departments', requireSuperAdmin, (req, res) => {
  const { name, code, description } = req.body || {}
  const deptName = String(name || '').trim()
  if (!deptName) {
    res.status(400).json({ success: false, message: '部门名称不能为空' })
    return
  }
  const deptCode = String(code || deptName.slice(0, 4)).trim().toUpperCase()
  const dept = {
    id: `dept-${Date.now()}`,
    name: deptName,
    code: deptCode,
    description: String(description || '').trim(),
    createdAt: new Date().toISOString(),
  }
  stateStore.update((draft) => {
    draft.departments.push(dept)
  })
  const actor = req.waiAuth!.realUser
  stateStore.addAudit(actor.id, actor.displayName, 'dept.create', dept.name, `创建部门标签 ${dept.name}`)
  res.json({ success: true, data: dept })
})

app.delete('/api/wai/departments/:id', requireSuperAdmin, (req, res) => {
  const id = req.params.id
  stateStore.update((draft) => {
    draft.departments = draft.departments.filter((d) => d.id !== id)
  })
  res.json({ success: true })
})

app.get('/api/wai/users', requireAuth, (req, res) => {
  const { effectiveUser, realUser } = req.waiAuth!
  const all = stateStore.get().users
  // Super admin sees all users; dept_admin sees own department; others see self
  const visible =
    realUser.role === 'super_admin'
      ? all
      : effectiveUser.role === 'dept_admin'
        ? all.filter((u) => getUserDepts(u).some((d) => getUserDepts(effectiveUser).includes(d)))
        : all.filter((u) => u.id === effectiveUser.id)
  res.json({ success: true, data: visible.map(toPublicUser) })
})

app.post('/api/wai/users', requireSuperAdmin, (req, res) => {
  const b = req.body || {}
  const username = String(b.username || '').trim()
  const password = String(b.password || '').trim()
  const displayName = String(b.displayName || username).trim()
  if (!username || password.length < 4) {
    res.status(400).json({ success: false, message: '请填写用户名和至少 4 位密码' })
    return
  }
  if (stateStore.get().users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
    res.status(409).json({ success: false, message: `账号 ${username} 已存在` })
    return
  }

  const role: UserRoleCode = ['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(b.role)
    ? b.role
    : 'viewer'
  const clearance: ClearanceLevel = [1, 2, 3, 4].includes(Number(b.clearanceLevel))
    ? (Number(b.clearanceLevel) as ClearanceLevel)
    : roleToDefaultClearance(role)
  const primaryDeptId =
    String(b.primaryDeptId || stateStore.get().departments[0]?.id || 'dept-rd')
  const extraDeptIds = Array.isArray(b.extraDeptIds)
    ? b.extraDeptIds.map(String).filter((d: string) => d && d !== primaryDeptId)
    : []

  const newUser: WaiUserRecord = {
    id: `u-${Date.now()}`,
    username,
    displayName,
    passwordHash: hashPassword(password),
    role,
    clearanceLevel: clearance,
    primaryDeptId,
    extraDeptIds,
    status: 'active',
    createdAt: new Date().toISOString(),
  }
  stateStore.update((draft) => {
    draft.users.push(newUser)
  })
  const actor = req.waiAuth!.realUser
  stateStore.addAudit(
    actor.id,
    actor.displayName,
    'user.create',
    newUser.username,
    `创建账号 ${newUser.displayName} (L${newUser.clearanceLevel} / ${newUser.role})`,
  )
  res.json({ success: true, data: toPublicUser(newUser) })
})

app.put('/api/wai/users/:id', requireSuperAdmin, (req, res) => {
  const id = req.params.id
  const b = req.body || {}
  let updated: WaiUserRecord | undefined
  stateStore.update((draft) => {
    const u = draft.users.find((x) => x.id === id)
    if (!u) return
    if (typeof b.displayName === 'string' && b.displayName.trim()) u.displayName = b.displayName.trim()
    if (['super_admin', 'dept_admin', 'contributor', 'viewer'].includes(b.role)) u.role = b.role
    if ([1, 2, 3, 4].includes(Number(b.clearanceLevel))) u.clearanceLevel = Number(b.clearanceLevel) as ClearanceLevel
    if (typeof b.primaryDeptId === 'string' && b.primaryDeptId) u.primaryDeptId = b.primaryDeptId
    if (Array.isArray(b.extraDeptIds)) {
      u.extraDeptIds = b.extraDeptIds.map(String).filter((d: string) => d && d !== u.primaryDeptId)
    }
    if (typeof b.password === 'string' && b.password.trim().length >= 4) {
      u.passwordHash = hashPassword(b.password.trim())
    }
    updated = u
  })
  if (!updated) {
    res.status(404).json({ success: false, message: '账号不存在' })
    return
  }
  res.json({ success: true, data: toPublicUser(updated) })
})

app.delete('/api/wai/users/:id', requireSuperAdmin, (req, res) => {
  const id = req.params.id
  if (id === req.waiAuth!.realUser.id) {
    res.status(400).json({ success: false, message: '不能删除当前登录的超级管理员账号' })
    return
  }
  stateStore.update((draft) => {
    draft.users = draft.users.filter((u) => u.id !== id)
  })
  res.json({ success: true })
})

// ==================== Documents, ACL Chunk Mode & Cross-Dept Shared Space ====================
app.get('/api/wai/documents', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  const kbId = typeof req.query.kbId === 'string' ? req.query.kbId : ''
  const allDocs = stateStore.get().documents

  const visible = []
  for (const doc of allDocs) {
    if (kbId && doc.kbId !== kbId) continue
    const evalRes = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
    if (!evalRes.allowed) continue // Zero existence disclosure
    visible.push({
      ...doc,
      accessSource: evalRes.accessSource,
      effectivePermission: evalRes.effectivePermission,
      isCrossDeptShare: evalRes.isCrossDeptShare,
      canManageAcl: canManageDocAcl(user, doc),
    })
  }
  res.json({ success: true, data: visible })
})

app.get('/api/wai/shared-space', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  const userDepts = getUserDepts(user)
  const allDocs = stateStore.get().documents

  const sharedWithMe = []
  const sharedByUs = []

  for (const doc of allDocs) {
    const evalRes = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
    if (evalRes.allowed && evalRes.isCrossDeptShare) {
      sharedWithMe.push({
        ...doc,
        accessSource: evalRes.accessSource,
        effectivePermission: evalRes.effectivePermission,
        isCrossDeptShare: true,
        canManageAcl: canManageDocAcl(user, doc),
      })
    }

    const isOutgoing =
      doc.acl.sharedDepts.length > 0 &&
      (user.role === 'super_admin' || doc.ownerId === user.id || userDepts.includes(doc.ownerDeptId))
    if (isOutgoing) {
      sharedByUs.push({
        ...doc,
        accessSource: 'department',
        effectivePermission: 'read_download',
        isCrossDeptShare: false,
        canManageAcl: canManageDocAcl(user, doc),
      })
    }
  }

  res.json({ success: true, data: { sharedWithMe, sharedByUs } })
})

app.post('/api/wai/documents', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  if (user.role === 'viewer') {
    res.status(403).json({ success: false, message: 'L1 只读成员无权上传文档，请提升至 L2 及以上权限' })
    return
  }

  const b = req.body || {}
  const name = String(b.name || '').trim()
  if (!name) {
    res.status(400).json({ success: false, message: '文档名称不能为空' })
    return
  }

  const chunkMode: ChunkMode = b.chunkMode === 'standard' ? 'standard' : 'acl'
  const visibility: DocVisibility = ['private', 'department', 'shared', 'public'].includes(b.visibility)
    ? b.visibility
    : chunkMode === 'acl'
      ? 'department'
      : 'public'
  const securityLevel: ClearanceLevel = [1, 2, 3, 4].includes(Number(b.securityLevel))
    ? (Number(b.securityLevel) as ClearanceLevel)
    : chunkMode === 'acl'
      ? Math.min(user.clearanceLevel, 2) as ClearanceLevel
      : 1
  const ownerDeptId = String(b.ownerDeptId || user.primaryDeptId || 'dept-rd')
  const sharedDepts: string[] = Array.isArray(b.sharedDepts)
    ? b.sharedDepts.map(String).filter((d: string) => d && d !== ownerDeptId)
    : []
  const sharedPermission: SharedPermissionLevel = ['ai_cite_only', 'read_only', 'read_download'].includes(
    b.sharedPermission,
  )
    ? b.sharedPermission
    : 'ai_cite_only'

  const acl: DocumentAcl = {
    visibility: sharedDepts.length > 0 ? 'shared' : visibility,
    securityLevel,
    allowDepts: [ownerDeptId],
    sharedDepts,
    sharedPermission,
    allowUsers: [],
    denyUsers: [],
    shareExpiresAt: b.shareExpiresAt || null,
    dlp: {
      maxQuoteCharsPerTurn: Number(b.dlp?.maxQuoteCharsPerTurn || 180),
      maxCumulativeRevealChars: Number(b.dlp?.maxCumulativeRevealChars || 520),
      redactSensitiveFields: b.dlp?.redactSensitiveFields !== false,
      shareableSummaryOnly: Boolean(b.dlp?.shareableSummaryOnly),
      shareableSummary: String(b.dlp?.shareableSummary || ''),
    },
  }

  const docId = `doc-${Date.now()}`
  const kbId = String(b.kbId || 'kb-1')
  const rawContent =
    String(b.sampleContent || '').trim() ||
    `${name} 核心内容摘要：归属于部门 ${ownerDeptId}，采用 ${chunkMode === 'acl' ? 'ACL Chunk 权限切片' : '普通 Chunk'} 模式解析入库，支持混合检索与引用溯源。`

  const paragraphs = rawContent
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean)
  const chunkTexts = paragraphs.length ? paragraphs : [rawContent]

  const newDoc: KnowledgeDocRecord = {
    id: docId,
    kbId,
    name,
    origin: b.origin === 'cloud' ? 'cloud' : 'local',
    platform: String(b.platform || (b.origin === 'cloud' ? '飞书云文档' : '本地文件')),
    parser: String(b.parser || 'DocReader'),
    chunkMode,
    ownerId: user.id,
    ownerName: user.displayName,
    ownerDeptId,
    status: 'ready',
    chunkCount: chunkTexts.length,
    acl,
    updatedAt: new Date().toISOString(),
  }

  const newChunks: KnowledgeChunkRecord[] = chunkTexts.map((txt, idx) => ({
    id: `chk-${docId}-${idx + 1}`,
    docId,
    kbId,
    chunkIndex: idx,
    page: `P.${idx + 1}`,
    content: txt,
    chunkMode,
    acl,
  }))

  stateStore.update((draft) => {
    draft.documents.unshift(newDoc)
    draft.chunks.unshift(...newChunks)
  })
  stateStore.addAudit(
    user.id,
    user.displayName,
    'doc.import',
    newDoc.name,
    `导入文档 (${chunkMode === 'acl' ? 'ACL Chunk' : '普通 Chunk'}, L${acl.securityLevel}, ${acl.visibility})`,
  )

  res.json({
    success: true,
    data: {
      ...newDoc,
      accessSource: 'owner',
      effectivePermission: 'read_download',
      isCrossDeptShare: false,
      canManageAcl: true,
    },
  })
})

// Hot-update document ACL & cross-department sharing (pushes down to ALL child chunks immediately!)
app.put('/api/wai/documents/:id/acl', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  const id = req.params.id
  const targetDoc = stateStore.get().documents.find((d) => d.id === id)
  if (!targetDoc) {
    res.status(404).json({ success: false, message: '文档不存在' })
    return
  }
  if (!canManageDocAcl(user, targetDoc)) {
    res.status(403).json({ success: false, message: '仅文档所有者、所属部门管理员 (L3) 或超级管理员可修改权限与跨部门共享' })
    return
  }

  const b = req.body || {}
  let updatedDoc: KnowledgeDocRecord | undefined
  stateStore.update((draft) => {
    const doc = draft.documents.find((d) => d.id === id)
    if (!doc) return

    if (b.chunkMode === 'standard' || b.chunkMode === 'acl') doc.chunkMode = b.chunkMode
    if (['private', 'department', 'shared', 'public'].includes(b.visibility)) doc.acl.visibility = b.visibility
    if ([1, 2, 3, 4].includes(Number(b.securityLevel))) {
      doc.acl.securityLevel = Number(b.securityLevel) as ClearanceLevel
    }
    if (Array.isArray(b.allowDepts)) doc.acl.allowDepts = b.allowDepts.map(String)
    if (Array.isArray(b.sharedDepts)) {
      doc.acl.sharedDepts = b.sharedDepts.map(String).filter((d: string) => d && d !== doc.ownerDeptId)
      if (doc.acl.sharedDepts.length > 0 && doc.acl.visibility === 'department') {
        doc.acl.visibility = 'shared'
      } else if (doc.acl.sharedDepts.length === 0 && doc.acl.visibility === 'shared') {
        doc.acl.visibility = 'department'
      }
    }
    if (['ai_cite_only', 'read_only', 'read_download'].includes(b.sharedPermission)) {
      doc.acl.sharedPermission = b.sharedPermission
    }
    if (b.shareExpiresAt !== undefined) doc.acl.shareExpiresAt = b.shareExpiresAt || null
    if (b.dlp && typeof b.dlp === 'object') {
      doc.acl.dlp = {
        ...doc.acl.dlp,
        ...(typeof b.dlp.maxQuoteCharsPerTurn === 'number' ? { maxQuoteCharsPerTurn: b.dlp.maxQuoteCharsPerTurn } : {}),
        ...(typeof b.dlp.maxCumulativeRevealChars === 'number' ? { maxCumulativeRevealChars: b.dlp.maxCumulativeRevealChars } : {}),
        ...(typeof b.dlp.redactSensitiveFields === 'boolean' ? { redactSensitiveFields: b.dlp.redactSensitiveFields } : {}),
        ...(typeof b.dlp.shareableSummaryOnly === 'boolean' ? { shareableSummaryOnly: b.dlp.shareableSummaryOnly } : {}),
        ...(typeof b.dlp.shareableSummary === 'string' ? { shareableSummary: b.dlp.shareableSummary } : {}),
      }
    }
    doc.updatedAt = new Date().toISOString()

    // Metadata-only hot pushdown to ALL child chunks (zero re-embedding!)
    for (const chk of draft.chunks) {
      if (chk.docId === id) {
        chk.chunkMode = doc.chunkMode
        chk.acl = JSON.parse(JSON.stringify(doc.acl))
      }
    }
    updatedDoc = doc
  })

  dlpTracker.resetForUser()
  stateStore.addAudit(
    user.id,
    user.displayName,
    'doc.acl_update',
    updatedDoc!.name,
    `更新 ACL: ${updatedDoc!.chunkMode}, L${updatedDoc!.acl.securityLevel}, 跨部门共享=[${updatedDoc!.acl.sharedDepts.join(',')}]`,
  )
  res.json({ success: true, data: updatedDoc })
})

app.post('/api/wai/documents/:id/revoke-share', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  const id = req.params.id
  const targetDeptId = typeof req.body?.deptId === 'string' ? req.body.deptId : ''
  const targetDoc = stateStore.get().documents.find((d) => d.id === id)
  if (!targetDoc) {
    res.status(404).json({ success: false, message: '文档不存在' })
    return
  }
  if (!canManageDocAcl(user, targetDoc)) {
    res.status(403).json({ success: false, message: '无权撤回此文档共享' })
    return
  }

  let updatedDoc: KnowledgeDocRecord | undefined
  stateStore.update((draft) => {
    const doc = draft.documents.find((d) => d.id === id)
    if (!doc) return
    doc.acl.sharedDepts = targetDeptId
      ? doc.acl.sharedDepts.filter((d) => d !== targetDeptId)
      : []
    if (doc.acl.sharedDepts.length === 0 && doc.acl.visibility === 'shared') {
      doc.acl.visibility = 'department'
    }
    doc.updatedAt = new Date().toISOString()
    for (const chk of draft.chunks) {
      if (chk.docId === id) {
        chk.acl = JSON.parse(JSON.stringify(doc.acl))
      }
    }
    updatedDoc = doc
  })

  dlpTracker.resetForUser()
  stateStore.addAudit(
    user.id,
    user.displayName,
    'doc.share_revoke',
    updatedDoc!.name,
    targetDeptId ? `撤回对部门 ${targetDeptId} 的跨部门共享` : '撤回全部跨部门共享',
  )
  res.json({ success: true, data: updatedDoc, message: '已立即撤回跨部门共享，关联切片与记忆访问权限同步失效' })
})

// ==================== Pre-Filtered + DLP RAG Search (Zero Existence Disclosure) ====================
app.post('/api/wai/rag/search', requireAuth, (req, res) => {
  const user = req.waiAuth!.effectiveUser
  const { query, kbIds, includeSharedSpace = true, topK = 5 } = req.body || {}
  const state = stateStore.get()

  const result = retrieveAuthorizedChunks({
    user,
    query: String(query || ''),
    kbIds: Array.isArray(kbIds) ? kbIds.map(String) : undefined,
    includeSharedSpace: Boolean(includeSharedSpace),
    docs: state.documents,
    chunks: state.chunks,
    topK: Number(topK || 5),
  })

  // Security rule #4: NEVER return skipped/denied counts! Only authorized result count.
  res.json({
    success: true,
    data: {
      hits: result.hits,
      authorizedCount: result.hits.length,
      dlpTriggeredCount: result.dlpTriggeredCount,
    },
  })
})

app.get('/api/wai/audit-logs', requireSuperAdmin, (_req, res) => {
  res.json({ success: true, data: stateStore.get().auditLogs.slice(0, 60) })
})

// ==================== System & Status ====================
app.get('/api/wai/status', async (_req, res) => {
  const state = stateStore.get()
  const [weknora, llamaBin] = await Promise.all([
    checkWeKnoraHealth(),
    llamaManager.checkBinary(),
  ])
  const runningLlama = state.llamaInstances.filter(
    (i) => llamaManager.getRuntime(i).status === 'running',
  ).length

  res.json({
    success: true,
    data: {
      brandName: state.general.brandName,
      version: '1.1.0-wai',
      weknora,
      llamaBin,
      runningLlamaCount: runningLlama,
      totalLlamaCount: state.llamaInstances.length,
    },
  })
})

// ==================== General Config ====================
app.get('/api/wai/config', (_req, res) => {
  res.json({ success: true, data: stateStore.get().general })
})

app.put('/api/wai/config', (req, res) => {
  const body = req.body || {}
  const updated = stateStore.update((draft) => {
    if (typeof body.brandName === 'string' && body.brandName.trim()) {
      draft.general.brandName = body.brandName.trim()
    }
    if (typeof body.weknoraApiUrl === 'string') draft.general.weknoraApiUrl = body.weknoraApiUrl.trim()
    if (typeof body.weknoraApiKey === 'string') draft.general.weknoraApiKey = body.weknoraApiKey.trim()
    if (typeof body.llamaServerBin === 'string') draft.general.llamaServerBin = body.llamaServerBin.trim()
    if (Array.isArray(body.ggufDirs)) {
      draft.general.ggufDirs = body.ggufDirs.map((s: unknown) => String(s).trim()).filter(Boolean)
    }
    if (typeof body.ollamaBaseUrl === 'string') draft.general.ollamaBaseUrl = body.ollamaBaseUrl.trim()
    if (typeof body.defaultChatModel === 'string') draft.general.defaultChatModel = body.defaultChatModel
    if (typeof body.defaultEmbeddingModel === 'string') draft.general.defaultEmbeddingModel = body.defaultEmbeddingModel
    if (typeof body.defaultRerankModel === 'string') draft.general.defaultRerankModel = body.defaultRerankModel
    if (typeof body.defaultVlmModel === 'string') draft.general.defaultVlmModel = body.defaultVlmModel
  })
  res.json({ success: true, data: updated.general })
})

// ==================== Agent Permissions ====================
app.get('/api/wai/agent-permissions', (_req, res) => {
  res.json({ success: true, data: stateStore.get().agentPermissions })
})

app.put('/api/wai/agent-permissions', async (req, res) => {
  const body = (req.body || {}) as Partial<AgentPermissionConfig>
  const order = { read_only: 0, confirm: 1, auto_write: 2 }

  const updated = stateStore.update((draft) => {
    const p = draft.agentPermissions
    if (body.workspaceCeiling && body.workspaceCeiling in order) {
      p.workspaceCeiling = body.workspaceCeiling
    }
    if (body.accessLevel && body.accessLevel in order) {
      p.accessLevel = order[body.accessLevel] > order[p.workspaceCeiling]
        ? p.workspaceCeiling
        : body.accessLevel
    } else if (order[p.accessLevel] > order[p.workspaceCeiling]) {
      p.accessLevel = p.workspaceCeiling
    }
    if (typeof body.copilotName === 'string' && body.copilotName.trim()) {
      p.copilotName = body.copilotName.trim().slice(0, 24)
    }
    if (body.entry) p.entry = body.entry
    if (body.layout) p.layout = body.layout
    if (body.objectPermissions) {
      p.objectPermissions = { ...p.objectPermissions, ...body.objectPermissions }
    }
  })

  let weknoraSynced = false
  try {
    const { weknoraApiUrl, weknoraApiKey } = stateStore.get().general
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (weknoraApiKey) headers['X-API-Key'] = weknoraApiKey
    const r = await fetch(`${weknoraApiUrl.replace(/\/+$/, '')}/api/v1/tenants/kv/assistant-config`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        display_name: updated.agentPermissions.copilotName,
        max_access_level: updated.agentPermissions.workspaceCeiling,
      }),
      signal: AbortSignal.timeout(2000),
    })
    weknoraSynced = r.ok
  } catch {
    // standalone mode
  }

  res.json({ success: true, data: updated.agentPermissions, weknoraSynced })
})

// ==================== llama.cpp Engine Platform ====================
app.get('/api/wai/llama/binary', async (_req, res) => {
  const info = await llamaManager.checkBinary()
  res.json({ success: true, data: info })
})

app.get('/api/wai/llama/gguf', (req, res) => {
  const customDir = typeof req.query.dir === 'string' ? [req.query.dir] : undefined
  const scanned = llamaManager.scanGgufDirectories(customDir)
  res.json({ success: true, data: scanned })
})

app.get('/api/wai/llama/instances', (_req, res) => {
  const instances = stateStore.get().llamaInstances.map((inst) => ({
    ...inst,
    baseUrl: llamaManager.getBaseUrl(inst),
    runtime: llamaManager.getRuntime(inst),
  }))
  res.json({ success: true, data: instances })
})

app.post('/api/wai/llama/instances', (req, res) => {
  const b = req.body || {}
  const now = new Date().toISOString()
  const inst: LlamaInstanceConfig = {
    id: `llama-${Date.now()}`,
    name: String(b.name || '新 llama.cpp 实例').trim(),
    mode: b.mode === 'remote' ? 'remote' : 'managed',
    role: ['chat', 'embedding', 'rerank', 'vlm'].includes(b.role) ? b.role : 'chat',
    host: String(b.host || '127.0.0.1').trim(),
    port: Number(b.port || 8083),
    remoteUrl: b.remoteUrl ? String(b.remoteUrl).trim() : '',
    ggufPath: b.ggufPath ? String(b.ggufPath).trim() : '',
    mmprojPath: b.mmprojPath ? String(b.mmprojPath).trim() : '',
    gpuLayers: Number.isFinite(Number(b.gpuLayers)) ? Number(b.gpuLayers) : 99,
    ctxSize: Number(b.ctxSize || 32768),
    parallelSlots: Number(b.parallelSlots || 4),
    flashAttn: b.flashAttn !== false,
    kvQuant: ['f16', 'q8_0', 'q4_0'].includes(b.kvQuant) ? b.kvQuant : 'q8_0',
    apiKey: b.apiKey ? String(b.apiKey).trim() : '',
    extraArgs: b.extraArgs ? String(b.extraArgs).trim() : '',
    autoStart: Boolean(b.autoStart),
    createdAt: now,
    updatedAt: now,
  }
  stateStore.update((draft) => {
    draft.llamaInstances.push(inst)
  })
  res.json({
    success: true,
    data: { ...inst, baseUrl: llamaManager.getBaseUrl(inst), runtime: llamaManager.getRuntime(inst) },
  })
})

app.put('/api/wai/llama/instances/:id', (req, res) => {
  const id = req.params.id
  const b = req.body || {}
  let found: LlamaInstanceConfig | undefined
  stateStore.update((draft) => {
    const inst = draft.llamaInstances.find((x) => x.id === id)
    if (!inst) return
    if (typeof b.name === 'string') inst.name = b.name.trim()
    if (b.mode === 'managed' || b.mode === 'remote') inst.mode = b.mode
    if (['chat', 'embedding', 'rerank', 'vlm'].includes(b.role)) inst.role = b.role
    if (typeof b.host === 'string') inst.host = b.host.trim()
    if (b.port !== undefined) inst.port = Number(b.port)
    if (typeof b.remoteUrl === 'string') inst.remoteUrl = b.remoteUrl.trim()
    if (typeof b.ggufPath === 'string') inst.ggufPath = b.ggufPath.trim()
    if (typeof b.mmprojPath === 'string') inst.mmprojPath = b.mmprojPath.trim()
    if (b.gpuLayers !== undefined) inst.gpuLayers = Number(b.gpuLayers)
    if (b.ctxSize !== undefined) inst.ctxSize = Number(b.ctxSize)
    if (b.parallelSlots !== undefined) inst.parallelSlots = Number(b.parallelSlots)
    if (typeof b.flashAttn === 'boolean') inst.flashAttn = b.flashAttn
    if (['f16', 'q8_0', 'q4_0'].includes(b.kvQuant)) inst.kvQuant = b.kvQuant
    if (typeof b.apiKey === 'string') inst.apiKey = b.apiKey.trim()
    if (typeof b.extraArgs === 'string') inst.extraArgs = b.extraArgs.trim()
    inst.updatedAt = new Date().toISOString()
    found = inst
  })
  if (!found) {
    res.status(404).json({ success: false, message: '实例不存在' })
    return
  }
  res.json({
    success: true,
    data: { ...found, baseUrl: llamaManager.getBaseUrl(found), runtime: llamaManager.getRuntime(found) },
  })
})

app.delete('/api/wai/llama/instances/:id', async (req, res) => {
  const id = req.params.id
  await llamaManager.stopInstance(id)
  stateStore.update((draft) => {
    draft.llamaInstances = draft.llamaInstances.filter((x) => x.id !== id)
  })
  res.json({ success: true })
})

app.post('/api/wai/llama/instances/:id/start', async (req, res) => {
  try {
    const runtime = await llamaManager.startInstance(req.params.id)
    res.json({ success: true, data: runtime })
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || String(err) })
  }
})

app.post('/api/wai/llama/instances/:id/stop', async (req, res) => {
  const runtime = await llamaManager.stopInstance(req.params.id)
  res.json({ success: true, data: runtime })
})

app.post('/api/wai/llama/instances/:id/restart', async (req, res) => {
  try {
    await llamaManager.stopInstance(req.params.id)
    await new Promise((r) => setTimeout(r, 600))
    const runtime = await llamaManager.startInstance(req.params.id)
    res.json({ success: true, data: runtime })
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || String(err) })
  }
})

app.post('/api/wai/llama/instances/:id/probe', async (req, res) => {
  try {
    const runtime = await llamaManager.probeInstance(req.params.id)
    res.json({ success: true, data: runtime })
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || String(err) })
  }
})

app.get('/api/wai/llama/instances/:id/logs', (req, res) => {
  res.json({ success: true, data: llamaManager.getLogs(req.params.id) })
})

app.post('/api/wai/llama/instances/:id/register-weknora', async (req, res) => {
  try {
    const result = await llamaManager.registerToWeKnora(
      req.params.id,
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    )
    res.status(result.success ? 200 : 502).json(result)
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || String(err) })
  }
})

// Direct chat completion with ACL Pre-Filter, DLP, Read-Time Memory Verification & Unified Thinking Effort
app.post('/api/wai/llama/chat', async (req, res) => {
  const user = getEffectiveUserOrDefault(req)
  const {
    instanceId,
    messages,
    systemPrompt,
    reasoningEffort = 'medium',
    compactedSummary = '',
    kbIds,
    includeSharedSpace = true,
  } = req.body || {}
  const state = stateStore.get()
  const instances = state.llamaInstances
  const inst =
    (instanceId ? instances.find((x) => x.id === instanceId) : undefined) ||
    instances.find((x) => x.role === 'chat' && llamaManager.getRuntime(x).status === 'running')

  if (!inst) {
    res.status(400).json({ success: false, message: '暂无运行中的 llama.cpp Chat 实例' })
    return
  }

  const effort = String(reasoningEffort || 'none') as ReasoningEffort
  const thinkingEnabled = effort !== 'none'
  const thinkingBudget = getThinkingBudgetTokens(thinkingEnabled, effort)

  // Step 1: Pre-filtered ACL + DLP chunk retrieval for latest user query
  const lastUserMsg = Array.isArray(messages)
    ? [...messages].reverse().find((m: any) => m.role === 'user')?.content || ''
    : ''
  const rag = retrieveAuthorizedChunks({
    user,
    query: String(lastUserMsg),
    kbIds: Array.isArray(kbIds) ? kbIds.map(String) : undefined,
    includeSharedSpace: Boolean(includeSharedSpace),
    docs: state.documents,
    chunks: state.chunks,
    topK: 4,
  })

  // Step 2: Read-time provenance & revocation check on effectiveUser's long-term memories
  let injectedMemoryCount = 0
  const systemParts: string[] = []
  if (systemPrompt) systemParts.push(String(systemPrompt))

  if (state.longTermMemory.enabled) {
    const evalMem = evaluateUserMemories({
      user,
      items: state.longTermMemory.items,
      docs: state.documents,
      blockUntrackedSensitive: state.longTermMemory.blockUntrackedSensitive,
    })
    const activeMems = evalMem.injectable.slice(0, state.longTermMemory.maxInjectItems)
    injectedMemoryCount = activeMems.length
    if (activeMems.length > 0) {
      systemParts.push(
        `【当前用户已校验长期记忆】:\n${activeMems.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join('\n')}`,
      )
    }
  }

  if (rag.hits.length > 0) {
    systemParts.push(
      `【已授权知识库检索切片（严格遵守 DLP 与引用约束）】:\n${rag.hits
        .map((h, i) => `[${i + 1}] 《${h.docName}》(${h.page}): ${h.snippet}`)
        .join('\n')}`,
    )
  }

  if (compactedSummary) {
    systemParts.push(`【本会话早期上下文压缩摘要】:\n${compactedSummary}`)
  }

  const finalMessages = [
    ...(systemParts.length ? [{ role: 'system', content: systemParts.join('\n\n') }] : []),
    ...(Array.isArray(messages) ? messages : []),
  ]

  const baseUrl = llamaManager.getBaseUrl(inst)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (inst.apiKey) headers['Authorization'] = `Bearer ${inst.apiKey}`

  const payload: Record<string, unknown> = {
    model: 'local-gguf',
    messages: finalMessages,
    stream: false,
    chat_template_kwargs: { enable_thinking: thinkingEnabled },
  }
  if (thinkingEnabled) {
    if (effort !== 'auto') payload.reasoning_effort = effort
    if (thinkingBudget > 0) payload.thinking_budget_tokens = thinkingBudget
  }

  try {
    const upstream = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(120000),
    })
    const json: any = await upstream.json()
    const msg = json?.choices?.[0]?.message || {}
    let reply = String(msg.content || '')
    let thinking = String(msg.reasoning_content || msg.reasoning || '')

    const thinkMatch = reply.match(/<think>([\s\S]*?)<\/think>/i)
    if (thinkMatch) {
      thinking = thinking || thinkMatch[1].trim()
      reply = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
    }

    res.json({
      success: true,
      data: {
        reply,
        thinking: thinkingEnabled ? thinking : '',
        usage: json?.usage,
        instance: inst.name,
        memoryInjectedCount: injectedMemoryCount,
        citations: rag.hits,
        dlpTriggeredCount: rag.dlpTriggeredCount,
      },
    })
  } catch (err: any) {
    res.status(502).json({ success: false, message: `llama-server 调用失败: ${err?.message || err}` })
  }
})

// ==================== Long-Term Memory (Per-User + Source Provenance + Revocation Re-Check) ====================
app.get('/api/wai/memory', (req, res) => {
  const user = getEffectiveUserOrDefault(req)
  const state = stateStore.get()
  const evaluated = evaluateUserMemories({
    user,
    items: state.longTermMemory.items,
    docs: state.documents,
    blockUntrackedSensitive: state.longTermMemory.blockUntrackedSensitive,
  })
  res.json({
    success: true,
    data: {
      enabled: state.longTermMemory.enabled,
      autoExtract: state.longTermMemory.autoExtract,
      maxInjectItems: state.longTermMemory.maxInjectItems,
      blockUntrackedSensitive: state.longTermMemory.blockUntrackedSensitive,
      items: evaluated.allOwned,
      activeCount: evaluated.injectable.length,
    },
  })
})

app.put('/api/wai/memory', (req, res) => {
  const user = getEffectiveUserOrDefault(req)
  const b = req.body || {}
  const updated = stateStore.update((draft) => {
    if (typeof b.enabled === 'boolean') draft.longTermMemory.enabled = b.enabled
    if (typeof b.autoExtract === 'boolean') draft.longTermMemory.autoExtract = b.autoExtract
    if (typeof b.blockUntrackedSensitive === 'boolean') {
      draft.longTermMemory.blockUntrackedSensitive = b.blockUntrackedSensitive
    }
    if (typeof b.maxInjectItems === 'number' && b.maxInjectItems >= 1 && b.maxInjectItems <= 50) {
      draft.longTermMemory.maxInjectItems = Math.round(b.maxInjectItems)
    }
  })
  const evaluated = evaluateUserMemories({
    user,
    items: updated.longTermMemory.items,
    docs: updated.documents,
    blockUntrackedSensitive: updated.longTermMemory.blockUntrackedSensitive,
  })
  res.json({
    success: true,
    data: {
      ...updated.longTermMemory,
      items: evaluated.allOwned,
      activeCount: evaluated.injectable.length,
    },
  })
})

app.post('/api/wai/memory/items', (req, res) => {
  const user = getEffectiveUserOrDefault(req)
  const b = req.body || {}
  const content = String(b.content || '').trim()
  if (!content) {
    res.status(400).json({ success: false, message: '记忆内容不能为空' })
    return
  }
  const category = ['preference', 'fact', 'project', 'decision'].includes(b.category) ? b.category : 'fact'
  const sourceDocIds = Array.isArray(b.sourceDocIds) ? b.sourceDocIds.map(String).filter(Boolean) : []
  const sensitivity = b.sensitivity === 'sensitive' ? 'sensitive' : 'normal'
  const sourceConfidence =
    b.sourceConfidence === 'untracked'
      ? 'untracked'
      : sourceDocIds.length > 0 || sensitivity === 'normal'
        ? 'verified'
        : 'untracked'

  const item: MemoryItem = {
    id: `mem-${Date.now()}`,
    ownerUserId: user.id,
    content,
    category,
    sourceSession: b.sourceSession ? String(b.sourceSession) : '手动添加',
    sourceDocIds,
    sourceConfidence,
    sensitivity,
    expiresAt: b.expiresAt || null,
    createdAt: new Date().toISOString(),
  }
  const updated = stateStore.update((draft) => {
    draft.longTermMemory.items.unshift(item)
  })
  const evaluated = evaluateUserMemories({
    user,
    items: updated.longTermMemory.items,
    docs: updated.documents,
    blockUntrackedSensitive: updated.longTermMemory.blockUntrackedSensitive,
  })
  res.json({
    success: true,
    data: {
      ...updated.longTermMemory,
      items: evaluated.allOwned,
      activeCount: evaluated.injectable.length,
    },
    item,
  })
})

app.delete('/api/wai/memory/items/:id', (req, res) => {
  const user = getEffectiveUserOrDefault(req)
  const id = req.params.id
  const updated = stateStore.update((draft) => {
    draft.longTermMemory.items = draft.longTermMemory.items.filter(
      (x) => !(x.id === id && (x.ownerUserId === user.id || user.role === 'super_admin')),
    )
  })
  const evaluated = evaluateUserMemories({
    user,
    items: updated.longTermMemory.items,
    docs: updated.documents,
    blockUntrackedSensitive: updated.longTermMemory.blockUntrackedSensitive,
  })
  res.json({
    success: true,
    data: {
      ...updated.longTermMemory,
      items: evaluated.allOwned,
      activeCount: evaluated.injectable.length,
    },
  })
})

// ==================== Context Policy & Automatic Compaction ====================
app.get('/api/wai/context-policy', (_req, res) => {
  res.json({ success: true, data: stateStore.get().contextPolicy })
})

app.put('/api/wai/context-policy', (req, res) => {
  const b = req.body || {}
  const updated = stateStore.update((draft) => {
    if (typeof b.autoCompactEnabled === 'boolean') draft.contextPolicy.autoCompactEnabled = b.autoCompactEnabled
    if (typeof b.autoCompactThreshold === 'number') {
      draft.contextPolicy.autoCompactThreshold = Math.min(0.95, Math.max(0.5, b.autoCompactThreshold))
    }
    if (typeof b.keepRecentMessages === 'number') {
      draft.contextPolicy.keepRecentMessages = Math.min(12, Math.max(2, Math.round(b.keepRecentMessages)))
    }
    if (typeof b.outputReserveTokens === 'number') {
      draft.contextPolicy.outputReserveTokens = Math.min(16384, Math.max(512, Math.round(b.outputReserveTokens)))
    }
  })
  res.json({ success: true, data: updated.contextPolicy })
})

app.post('/api/wai/context/compact', async (req, res) => {
  try {
    const { messages, previousSummary, keepRecent } = req.body || {}
    const result = await compactConversation({
      messages: Array.isArray(messages) ? messages : [],
      previousSummary: typeof previousSummary === 'string' ? previousSummary : '',
      keepRecent: typeof keepRecent === 'number' ? keepRecent : undefined,
    })
    res.json({ success: true, data: result })
  } catch (err: any) {
    res.status(500).json({ success: false, message: `上下文压缩失败: ${err?.message || err}` })
  }
})

// ==================== Ollama Compatibility ====================
app.get('/api/wai/ollama/status', async (_req, res) => {
  const baseUrl = stateStore.get().general.ollamaBaseUrl.replace(/\/+$/, '')
  try {
    const r = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2500) })
    if (!r.ok) {
      res.json({ success: true, data: { available: false, baseUrl, models: [] } })
      return
    }
    const json: any = await r.json()
    res.json({
      success: true,
      data: {
        available: true,
        baseUrl,
        models: Array.isArray(json?.models) ? json.models : [],
      },
    })
  } catch {
    res.json({ success: true, data: { available: false, baseUrl, models: [] } })
  }
})

// ==================== Cloud Document Connectors Registry ====================
app.get('/api/wai/cloud-connectors', (_req, res) => {
  res.json({ success: true, data: stateStore.get().cloudConnectors })
})

app.put('/api/wai/cloud-connectors/:id', (req, res) => {
  const id = req.params.id
  const b = req.body || {}
  let target: any
  stateStore.update((draft) => {
    const c = draft.cloudConnectors.find((x) => x.id === id)
    if (!c) return
    if (typeof b.enabled === 'boolean') c.enabled = b.enabled
    if (typeof b.endpoint === 'string') c.endpoint = b.endpoint.trim()
    if (typeof b.defaultDeptId === 'string') c.defaultDeptId = b.defaultDeptId
    if ([1, 2, 3, 4].includes(Number(b.defaultSecurityLevel))) {
      c.defaultSecurityLevel = Number(b.defaultSecurityLevel) as ClearanceLevel
    }
    if (typeof b.token === 'string' && b.token.trim()) {
      const t = b.token.trim()
      c.tokenMasked = t.length > 8 ? `${t.slice(0, 4)}****${t.slice(-4)}` : '****'
      c.status = 'connected'
    }
    if (typeof b.syncIntervalMinutes === 'number') c.syncIntervalMinutes = b.syncIntervalMinutes
    if (typeof b.parseAttachments === 'boolean') c.parseAttachments = b.parseAttachments
    target = c
  })
  if (!target) {
    res.status(404).json({ success: false, message: '连接器不存在' })
    return
  }
  res.json({ success: true, data: target })
})

app.post('/api/wai/cloud-connectors/:id/sync', (req, res) => {
  const id = req.params.id
  let target: any
  stateStore.update((draft) => {
    const c = draft.cloudConnectors.find((x) => x.id === id)
    if (!c) return
    c.status = 'connected'
    c.enabled = true
    c.lastSyncAt = new Date().toISOString()
    target = c
  })
  if (!target) {
    res.status(404).json({ success: false, message: '连接器不存在' })
    return
  }
  res.json({ success: true, data: target, message: `已触发 ${target.name} 云端文档解析同步` })
})

// ==================== Production Static Frontend ====================
const webDist = path.resolve(__dirname, '..', '..', 'web', 'dist')
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.sendFile(path.join(webDist, 'index.html'))
  })
}

const server = app.listen(PORT, HOST, () => {
  const ips = getLanIpv4Addresses()
  console.log(`[wAi Server] 本机访问: http://127.0.0.1:${PORT}`)
  if (ips.length) {
    console.log(`[wAi Server] 局域网员工访问: http://${ips[0]}:${PORT}`)
  }
  console.log(`[wAi Server] 核心引擎代理目标: ${stateStore.get().general.weknoraApiUrl}`)
})

function gracefulExit() {
  llamaManager.shutdownAll()
  server.close(() => process.exit(0))
}
process.on('SIGINT', gracefulExit)
process.on('SIGTERM', gracefulExit)
