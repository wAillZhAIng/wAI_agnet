import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'

const PLACEHOLDER_SECRETS = new Set([
  '',
  'change-me-to-a-strong-random-secret',
  'change-me-to-a-different-strong-kms-key',
  'wai-local-hmac-secret-2026',
  'wai-local-kms-key-2026',
  'secret',
  'password',
])

export const IS_PRODUCTION = process.env.NODE_ENV === 'production'

function resolveAuthSigningSecret(): string {
  const raw = (process.env.WAI_AUTH_SECRET || '').trim()
  if (raw) return raw
  return 'wai-dev-auth-signing-key-only-do-not-use-in-prod'
}

function resolveKmsKeyMaterial(): string {
  const raw = (process.env.WAI_KMS_KEY || '').trim()
  if (raw) return raw
  // Cryptographically distinct domain-separated dev KMS key (NEVER identical to auth signing key!)
  return 'wai-dev-kms-encryption-key-only-do-not-use-in-prod'
}

export const IS_USING_DEFAULT_SECRET =
  !process.env.WAI_AUTH_SECRET ||
  PLACEHOLDER_SECRETS.has(process.env.WAI_AUTH_SECRET.trim()) ||
  !process.env.WAI_KMS_KEY ||
  PLACEHOLDER_SECRETS.has(process.env.WAI_KMS_KEY.trim())

export function getAuthSigningSecret(): string {
  return resolveAuthSigningSecret()
}

function deriveAesKey(material: string): Buffer {
  return crypto.createHash('sha256').update(`wai-kms-v2:${material}`).digest()
}

function deriveLegacyAesKey(material: string): Buffer {
  return crypto.createHash('sha256').update(material).digest()
}

function getActiveKmsKey(): Buffer {
  return deriveAesKey(resolveKmsKeyMaterial())
}

function getAllCandidateDecryptionKeys(): Buffer[] {
  const keys: Buffer[] = [getActiveKmsKey()]
  const prevRaw = (process.env.WAI_KMS_PREVIOUS_KEYS || '').trim()
  if (prevRaw) {
    for (const k of prevRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
      keys.push(deriveAesKey(k))
      keys.push(deriveLegacyAesKey(k))
    }
  }
  // Backward-compatibility for existing local dev data encrypted under legacy key derivation
  keys.push(deriveLegacyAesKey(resolveKmsKeyMaterial()))
  if (process.env.WAI_AUTH_SECRET) {
    keys.push(deriveLegacyAesKey(process.env.WAI_AUTH_SECRET.trim()))
  }
  keys.push(deriveLegacyAesKey('wai-local-hmac-secret-2026'))
  return keys
}

/**
 * Enforces strict fail-fast secret hygiene in production mode:
 * 1. Separate WAI_AUTH_SECRET and WAI_KMS_KEY must both be configured
 * 2. Neither may use placeholder/weak (< 24 chars) values
 * 3. Auth signing key and KMS encryption key MUST NOT be equal
 */
export function validateSecurityStartup(env: NodeJS.ProcessEnv = process.env): {
  mode: 'production' | 'development'
  warnings: string[]
} {
  const isProd = env.NODE_ENV === 'production'
  const authSecret = (env.WAI_AUTH_SECRET || '').trim()
  const kmsKey = (env.WAI_KMS_KEY || '').trim()
  const warnings: string[] = []
  const errors: string[] = []

  if (!authSecret || PLACEHOLDER_SECRETS.has(authSecret) || authSecret.length < 24) {
    const msg = 'WAI_AUTH_SECRET 未配置或强度不足（生产环境要求 >= 24 字符随机密钥且非占位符）'
    if (isProd) errors.push(msg)
    else warnings.push(msg)
  }
  if (!kmsKey || PLACEHOLDER_SECRETS.has(kmsKey) || kmsKey.length < 24) {
    const msg = 'WAI_KMS_KEY 未配置或强度不足（生产环境要求独立的数据加密密钥 >= 24 字符）'
    if (isProd) errors.push(msg)
    else warnings.push(msg)
  }
  if (authSecret && kmsKey && authSecret === kmsKey) {
    const msg = 'WAI_AUTH_SECRET 与 WAI_KMS_KEY 禁止使用相同密钥（必须实现认证签名与数据加密密钥分离）'
    if (isProd) errors.push(msg)
    else warnings.push(msg)
  }

  if (errors.length > 0) {
    throw new Error(`[wAi Production Security Gate] 启动被拒绝:\n- ${errors.join('\n- ')}`)
  }
  return { mode: isProd ? 'production' : 'development', warnings }
}

/** Parses allowed CORS origins from env (explicit allowlist in production) */
export function getAllowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] | 'dev_local' {
  const raw = (env.CORS_ALLOWED_ORIGINS || '').trim()
  if (raw) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  if (env.NODE_ENV === 'production') {
    return [] // Deny arbitrary cross-origin requests in production unless explicitly allowlisted
  }
  return 'dev_local'
}

/** Encrypt sensitive strings (API keys, MCP tokens, Env JSON) with AES-256-GCM (v2 domain-separated KMS key) */
export function encryptSecret(plain: string): string {
  if (!plain) return ''
  if (plain.startsWith('enc:v2:')) return plain
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getActiveKmsKey(), iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `enc:v2:${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`
}

/** Decrypt AES-256-GCM payload with key rotation support (enc:v2: & legacy enc:v1:) */
export function decryptSecret(stored?: string): string {
  if (!stored) return ''
  const isV2 = stored.startsWith('enc:v2:')
  const isV1 = stored.startsWith('enc:v1:')
  if (!isV2 && !isV1) return stored
  const body = stored.slice(7)
  const parts = body.split('.')
  if (parts.length !== 3) return ''
  const iv = Buffer.from(parts[0], 'base64url')
  const tag = Buffer.from(parts[1], 'base64url')
  const data = Buffer.from(parts[2], 'base64url')

  for (const key of getAllCandidateDecryptionKeys()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    } catch {
      // try next rotation / legacy key
    }
  }
  return ''
}

/** Re-encrypts legacy enc:v1: or previous-key secrets onto active enc:v2: KMS key */
export function reencryptSecretIfNeeded(stored?: string): { value: string; rotated: boolean } {
  if (!stored) return { value: '', rotated: false }
  if (stored.startsWith('enc:v2:')) {
    // Verify decryptable with active key directly
    const parts = stored.slice(7).split('.')
    if (parts.length === 3) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', getActiveKmsKey(), Buffer.from(parts[0], 'base64url'))
        decipher.setAuthTag(Buffer.from(parts[1], 'base64url'))
        decipher.update(Buffer.from(parts[2], 'base64url'))
        decipher.final()
        return { value: stored, rotated: false }
      } catch {
        // encrypted with previous key; rotate below
      }
    }
  }
  const plain = decryptSecret(stored)
  if (!plain) return { value: stored, rotated: false }
  return { value: encryptSecret(plain), rotated: true }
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
      .replace(/(?:sk-[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,}|Bearer\s+[A-Za-z0-9._-]{10,})/gi, '[已脱敏凭据]')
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

/** Bounded sliding-window rate limiter supporting IP or authenticated user keying */
export function createRateLimiter(opts: {
  windowMs: number
  maxRequests: number
  keyPrefix?: string
  keyByUser?: boolean
  message?: string
}) {
  const buckets = new Map<string, { count: number; resetAt: number }>()
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = opts.keyByUser ? (req as any).waiAuth?.realUser?.id : ''
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown')
    const key = `${opts.keyPrefix || 'rl'}:${userId || ip}`
    const now = Date.now()
    if (buckets.size > 5000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k)
      }
    }
    const entry = buckets.get(key)
    if (!entry || entry.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + opts.windowMs })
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
