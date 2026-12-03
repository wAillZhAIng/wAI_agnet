import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { getAuthSigningSecret } from './security/crypto.js'
import { repo } from './store.js'
import type { ClearanceLevel, UserRoleCode, WaiUserPublic, WaiUserRecord } from './types.js'

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

const PUBLIC_ALLOWLIST: Array<{ method: string; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/api\/wai\/auth\/login$/ },
  { method: 'POST', pattern: /^\/api\/wai\/auth\/register$/ },
  { method: 'POST', pattern: /^\/api\/wai\/auth\/bootstrap$/ },
  { method: 'GET', pattern: /^\/api\/wai\/auth\/public-info$/ },
  { method: 'GET', pattern: /^\/api\/wai\/invites\/verify\/[^/]+$/ },
  { method: 'GET', pattern: /^\/health$/ },
]

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(12).toString('hex')
  const derived = crypto.scryptSync(password, salt, 32).toString('hex')
  return `${salt}:${derived}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':')
  if (!salt || !expectedHex) return false
  const derived = crypto.scryptSync(password, salt, 32)
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return crypto.timingSafeEqual(derived, expected)
}

export function roleToDefaultClearance(role: UserRoleCode): ClearanceLevel {
  switch (role) {
    case 'super_admin': return 4
    case 'dept_admin': return 3
    case 'contributor': return 2
    default: return 1
  }
}

export function toPublicUser(u: WaiUserRecord): WaiUserPublic {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    clearanceLevel: u.clearanceLevel,
    primaryDeptId: u.primaryDeptId,
    extraDeptIds: [...(u.extraDeptIds || [])],
    status: u.status,
    invitedByCode: u.invitedByCode,
    createdAt: u.createdAt,
  }
}

interface TokenPayload {
  uid: string
  exp: number
}

export function signAuthToken(userId: string): string {
  const payload: TokenPayload = { uid: userId, exp: Date.now() + TOKEN_TTL_MS }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url')
  const sig = crypto.createHmac('sha256', getAuthSigningSecret()).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  const expected = crypto.createHmac('sha256', getAuthSigningSecret()).update(encoded).digest('base64url')
  if (sig.length !== expected.length) return null
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TokenPayload
    if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null
    return parsed
  } catch {
    return null
  }
}

export interface AuthContext {
  realUser: WaiUserRecord
  effectiveUser: WaiUserRecord
  isImpersonating: boolean
}

declare global {
  namespace Express {
    interface Request {
      waiAuth?: AuthContext
    }
  }
}

export async function resolveAuthFromRequest(req: Request): Promise<AuthContext | null> {
  const authHeader = String(req.headers.authorization || '')
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!token) return null
  const payload = verifyAuthToken(token)
  if (!payload) return null

  const realUser = await repo.findUserById(payload.uid)
  if (!realUser || realUser.status !== 'active') return null

  const actAsId = String(req.headers['x-wai-act-as'] || '').trim()
  if (actAsId && realUser.role === 'super_admin' && actAsId !== realUser.id) {
    const target = await repo.findUserById(actAsId)
    if (target && target.status === 'active') {
      return { realUser, effectiveUser: target, isImpersonating: true }
    }
  }

  return { realUser, effectiveUser: realUser, isImpersonating: false }
}

/**
 * Default-Deny Global Authentication Gate for ALL /api/wai/* routes.
 * Any route not explicitly declared in PUBLIC_ALLOWLIST requires a valid signed token.
 */
export function globalAuthGate(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api/')) {
    next()
    return
  }
  const isPublic = PUBLIC_ALLOWLIST.some(
    (rule) => rule.method === req.method.toUpperCase() && rule.pattern.test(req.path),
  )
  if (isPublic) {
    next()
    return
  }

  void resolveAuthFromRequest(req)
    .then((ctx) => {
      if (!ctx) {
        res.status(401).json({ success: false, message: '未授权访问，请先登录 wAi 账号' })
        return
      }
      req.waiAuth = ctx
      next()
    })
    .catch((err) => {
      res.status(500).json({ success: false, message: `鉴权异常: ${err?.message || err}` })
    })
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.waiAuth) {
    res.status(401).json({ success: false, message: '请先登录' })
    return
  }
  if (req.waiAuth.realUser.role !== 'super_admin') {
    void repo.addAudit(
      req.waiAuth.realUser.id,
      req.waiAuth.realUser.displayName,
      'auth.denied',
      req.path,
      `越权访问管理接口被拦截 (role=${req.waiAuth.realUser.role})`,
    )
    res.status(403).json({ success: false, message: '仅 L4 超级管理员可执行此操作' })
    return
  }
  next()
}
