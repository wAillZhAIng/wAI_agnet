import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

const RAW_SECRET = process.env.WAI_KMS_KEY || process.env.WAI_AUTH_SECRET || 'wai-local-hmac-secret-2026'
const AES_KEY = crypto.createHash('sha256').update(RAW_SECRET).digest()

export const IS_USING_DEFAULT_SECRET =
  !process.env.WAI_AUTH_SECRET && !process.env.WAI_KMS_KEY

/** Encrypt sensitive strings (API keys, MCP tokens, Env JSON) with AES-256-GCM */
export function encryptSecret(plain: string): string {
  if (!plain) return ''
  if (plain.startsWith('enc:v1:')) return plain
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', AES_KEY, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `enc:v1:${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`
}

/** Decrypt AES-256-GCM payload; transparently passes legacy plain values for backward compatibility */
export function decryptSecret(stored?: string): string {
  if (!stored) return ''
  if (!stored.startsWith('enc:v1:')) return stored
  try {
    const parts = stored.slice(7).split('.')
    if (parts.length !== 3) return ''
    const iv = Buffer.from(parts[0], 'base64url')
    const tag = Buffer.from(parts[1], 'base64url')
    const data = Buffer.from(parts[2], 'base64url')
    const decipher = crypto.createDecipheriv('aes-256-gcm', AES_KEY, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  } catch {
    return ''
  }
}

export function maskSecret(plain?: string): string {
  if (!plain) return ''
  if (plain.length <= 6) return '••••'
  return `••••${plain.slice(-4)}`
}

/** Recursively mask sensitive keys/values before writing execution traces or audit logs */
export function sanitizeForLog(input: unknown): unknown {
  if (input === null || input === undefined) return input
  if (typeof input === 'string') {
    return input
      .replace(/(?:sk-|AKIA|ghp_|xoxb-|Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '[已脱敏凭据]')
      .replace(/\b1[3-9]\d{9}\b/g, '[手机号已脱敏]')
      .replace(/\b\d{17}[\dXx]\b/g, '[证件号已脱敏]')
  }
  if (Array.isArray(input)) return input.map(sanitizeForLog)
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/(key|token|secret|password|auth|cookie|credential|webhook)/i.test(k)) {
        out[k] = '[已脱敏]'
      } else {
        out[k] = sanitizeForLog(v)
      }
    }
    return out
  }
  return input
}

/** Simple sliding-window in-memory rate limiter for auth & sensitive endpoints */
export function createRateLimiter(opts: { windowMs: number; maxRequests: number; message?: string }) {
  const buckets = new Map<string, { count: number; resetAt: number }>()
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown')
    const now = Date.now()
    const entry = buckets.get(ip)
    if (!entry || entry.resetAt <= now) {
      buckets.set(ip, { count: 1, resetAt: now + opts.windowMs })
      next()
      return
    }
    entry.count++
    if (entry.count > opts.maxRequests) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retrySec))
      res.status(429).json({
        success: false,
        message: opts.message || `请求过于频繁，请在 ${retrySec} 秒后重试`,
      })
      return
    }
    next()
  }
}
