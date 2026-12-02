import crypto from 'node:crypto'
import type { Request, Response, NextFunction } from 'express'
import { stateStore } from './store.js'
import type { ClearanceLevel, UserRoleCode, WaiUserPublic, WaiUserRecord } from './types.js'

const TOKEN_SECRET = process.env.WAI_AUTH_SECRET || 'wai-local-hmac-secret-2026'
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000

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
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(encoded).digest('base64url')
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
  /** Real authenticated login account */
  realUser: WaiUserRecord
  /** Effective user for ACL evaluation (may be impersonated when realUser is super_admin) */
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

export function resolveAuthFromRequest(req: Request): AuthContext | null {
  const authHeader = String(req.headers.authorization || '')
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!token) return null
  const payload = verifyAuthToken(token)
  if (!payload) return null

  const users = stateStore.get().users
  const realUser = users.find((u) => u.id === payload.uid && u.status === 'active')
  if (!realUser) return null

  const actAsId = String(req.headers['x-wai-act-as'] || '').trim()
  if (actAsId && realUser.role === 'super_admin' && actAsId !== realUser.id) {
    const target = users.find((u) => u.id === actAsId && u.status === 'active')
    if (target) {
      return { realUser, effectiveUser: target, isImpersonating: true }
    }
  }

  return { realUser, effectiveUser: realUser, isImpersonating: false }
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const ctx = resolveAuthFromRequest(req)
  if (!ctx) {
    res.status(401).json({ success: false, message: '请先登录 wAi 账号' })
    return
  }
  req.waiAuth = ctx
  next()
}

export function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const ctx = resolveAuthFromRequest(req)
  if (!ctx) {
    res.status(401).json({ success: false, message: '请先登录' })
    return
  }
  if (ctx.realUser.role !== 'super_admin') {
    res.status(403).json({ success: false, message: '仅 L4 超级管理员可执行此操作' })
    return
  }
  req.waiAuth = ctx
  next()
}
