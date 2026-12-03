export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export interface BreakerSnapshot {
  service: string
  state: BreakerState
  failures: number
  failureThreshold: number
  halfOpenInFlight: number
  lastFailureAt?: string
  openedUntil?: string
  totalCalls: number
  totalRejected: number
}

interface BreakerInternal {
  state: BreakerState
  failures: number
  failureThreshold: number
  cooldownMs: number
  openedAt: number
  halfOpenMaxProbes: number
  halfOpenInFlight: number
  lastFailureAt?: string
  totalCalls: number
  totalRejected: number
}

class CircuitBreakerRegistry {
  private breakers = new Map<string, BreakerInternal>()

  private getOrCreate(
    service: string,
    failureThreshold = 5,
    cooldownMs = 30000,
    halfOpenMaxProbes = 1,
  ): BreakerInternal {
    let b = this.breakers.get(service)
    if (!b) {
      b = {
        state: 'CLOSED',
        failures: 0,
        failureThreshold,
        cooldownMs,
        openedAt: 0,
        halfOpenMaxProbes: Math.max(1, halfOpenMaxProbes),
        halfOpenInFlight: 0,
        totalCalls: 0,
        totalRejected: 0,
      }
      this.breakers.set(service, b)
    }
    return b
  }

  async execute<T>(
    service: string,
    fn: () => Promise<T>,
    opts?: { failureThreshold?: number; cooldownMs?: number; halfOpenMaxProbes?: number },
  ): Promise<T> {
    const b = this.getOrCreate(
      service,
      opts?.failureThreshold ?? 5,
      opts?.cooldownMs ?? 30000,
      opts?.halfOpenMaxProbes ?? 1,
    )
    b.totalCalls++

    let isHalfOpenProbe = false
    if (b.state === 'OPEN') {
      if (Date.now() - b.openedAt >= b.cooldownMs) {
        b.state = 'HALF_OPEN'
        b.halfOpenInFlight = 0
      } else {
        b.totalRejected++
        const waitSec = Math.ceil((b.cooldownMs - (Date.now() - b.openedAt)) / 1000)
        throw new Error(`服务 [${service}] 处于熔断保护状态，将在 ${waitSec}s 后自动半开探测`)
      }
    }

    if (b.state === 'HALF_OPEN') {
      if (b.halfOpenInFlight >= b.halfOpenMaxProbes) {
        b.totalRejected++
        throw new Error(`服务 [${service}] 正在半开探测中（并发上限 ${b.halfOpenMaxProbes}），已限流保护`)
      }
      b.halfOpenInFlight++
      isHalfOpenProbe = true
    }

    try {
      const result = await fn()
      if (isHalfOpenProbe) b.halfOpenInFlight = Math.max(0, b.halfOpenInFlight - 1)
      b.failures = 0
      b.state = 'CLOSED'
      return result
    } catch (err) {
      if (isHalfOpenProbe) b.halfOpenInFlight = Math.max(0, b.halfOpenInFlight - 1)
      // User-initiated AbortError should NOT trip the circuit breaker!
      const isAbort = (err as any)?.name === 'AbortError' || /AbortError|已取消/.test(String((err as any)?.message || ''))
      if (!isAbort) {
        b.failures++
        b.lastFailureAt = new Date().toISOString()
        if (b.state === 'HALF_OPEN' || b.failures >= b.failureThreshold) {
          b.state = 'OPEN'
          b.openedAt = Date.now()
        }
      }
      throw err
    }
  }

  reset(service?: string) {
    if (service) this.breakers.delete(service)
    else this.breakers.clear()
  }

  snapshots(): Record<string, BreakerSnapshot> {
    const out: Record<string, BreakerSnapshot> = {}
    for (const [service, b] of this.breakers.entries()) {
      out[service] = {
        service,
        state: b.state,
        failures: b.failures,
        failureThreshold: b.failureThreshold,
        halfOpenInFlight: b.halfOpenInFlight,
        lastFailureAt: b.lastFailureAt,
        openedUntil: b.state === 'OPEN' ? new Date(b.openedAt + b.cooldownMs).toISOString() : undefined,
        totalCalls: b.totalCalls,
        totalRejected: b.totalRejected,
      }
    }
    return out
  }
}

export const circuitBreakers = new CircuitBreakerRegistry()

export function isRetryableError(err: unknown): boolean {
  const e = err as any
  if (!e) return false
  if (e.name === 'AbortError' || e.nonRetryable === true) return false
  const status = Number(e.status || e.statusCode || 0)
  if (status === 400 || status === 401 || status === 403 || status === 404 || status === 409 || status === 422) {
    return false
  }
  if (status === 429 || (status >= 500 && status <= 599)) return true
  const msg = String(e?.message || e || '')
  if (/熔断保护|半开探测|HTTP 400|HTTP 401|HTTP 403|HTTP 404|HTTP 409|HTTP 422|AbortError|已取消|权限不足|参数错误|execution_unknown/.test(msg)) {
    return false
  }
  return /HTTP 429|HTTP 5\d\d|ECONNRESET|ETIMEDOUT|ECONNREFUSED|fetch failed|TimeoutError|network/i.test(msg)
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err: any = new Error(String(signal.reason || '操作已取消'))
    err.name = 'AbortError'
    return Promise.reject(err)
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      const err: any = new Error(String(signal?.reason || '操作已取消'))
      err.name = 'AbortError'
      reject(err)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts?: {
    maxAttempts?: number
    baseDelayMs?: number
    maxDelayMs?: number
    signal?: AbortSignal
    shouldRetry?: (err: unknown) => boolean
  },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3)
  const baseDelayMs = opts?.baseDelayMs ?? 300
  const maxDelayMs = opts?.maxDelayMs ?? 4000
  const shouldRetry = opts?.shouldRetry ?? isRetryableError

  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts?.signal?.aborted) {
      const err: any = new Error(String(opts.signal.reason || '操作已取消'))
      err.name = 'AbortError'
      throw err
    }
    try {
      return await fn(attempt)
    } catch (err) {
      lastErr = err
      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1))
      const jitter = Math.floor(Math.random() * exp * 0.4)
      await abortableSleep(exp + jitter, opts?.signal)
    }
  }
  throw lastErr
}

interface Waiter {
  resolve: (releaseFn: () => void) => void
  reject: (err: Error) => void
  timer?: NodeJS.Timeout
  onAbort?: () => void
  signal?: AbortSignal
  settled: boolean
}

/**
 * Race-Free Bounded Concurrency Governor:
 * - Atomic direct slot handoff (release transfers slot directly to next waiter so active NEVER exceeds limit)
 * - Idempotent duplicate-release protection (calling release() twice is a safe no-op)
 * - AbortSignal-aware queue waiting + acquire timeout + bounded queue depth
 */
class ConcurrencyGovernor {
  private active = new Map<string, number>()
  private limits = new Map<string, number>()
  private maxQueues = new Map<string, number>()
  private queues = new Map<string, Waiter[]>()
  private rejected = new Map<string, number>()

  private makeGuardedRelease(key: string): () => void {
    let released = false
    return () => {
      if (released) return // Prevent double-release slot leak!
      released = true
      this.releaseInternal(key)
    }
  }

  async acquire(
    key: string,
    limit: number,
    opts?: { maxQueueDepth?: number; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<() => void> {
    if (limit <= 0) return () => {}
    if (opts?.signal?.aborted) {
      const err: any = new Error(String(opts.signal.reason || '等待并发槽位已取消'))
      err.name = 'AbortError'
      throw err
    }

    const maxQueueDepth = opts?.maxQueueDepth ?? 32
    this.limits.set(key, limit)
    this.maxQueues.set(key, maxQueueDepth)

    const current = this.active.get(key) || 0
    if (current < limit) {
      this.active.set(key, current + 1)
      return this.makeGuardedRelease(key)
    }

    const timeoutMs = opts?.timeoutMs ?? 15000
    const q = this.queues.get(key) || []
    if (q.length >= maxQueueDepth) {
      this.rejected.set(key, (this.rejected.get(key) || 0) + 1)
      const err: any = new Error(`并发队列 [${key}] 已满 (${q.length}/${maxQueueDepth})，请稍后重试`)
      err.status = 429
      throw err
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal: opts?.signal, settled: false }

      const cleanup = () => {
        if (waiter.timer) clearTimeout(waiter.timer)
        if (waiter.signal && waiter.onAbort) {
          waiter.signal.removeEventListener('abort', waiter.onAbort)
        }
        const idx = q.indexOf(waiter)
        if (idx >= 0) q.splice(idx, 1)
      }

      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          if (waiter.settled) return
          waiter.settled = true
          cleanup()
          this.rejected.set(key, (this.rejected.get(key) || 0) + 1)
          const err: any = new Error(`等待并发槽位 [${key}] 超时 (${timeoutMs}ms)`)
          err.status = 503
          reject(err)
        }, timeoutMs)
      }

      if (opts?.signal) {
        waiter.onAbort = () => {
          if (waiter.settled) return
          waiter.settled = true
          cleanup()
          const err: any = new Error(String(opts.signal?.reason || '等待并发槽位已取消'))
          err.name = 'AbortError'
          reject(err)
        }
        opts.signal.addEventListener('abort', waiter.onAbort, { once: true })
      }

      q.push(waiter)
      this.queues.set(key, q)
    })
  }

  private releaseInternal(key: string) {
    const q = this.queues.get(key)
    while (q && q.length > 0) {
      const wake = q.shift()!
      if (wake.settled) continue
      wake.settled = true
      if (wake.timer) clearTimeout(wake.timer)
      if (wake.signal && wake.onAbort) {
        wake.signal.removeEventListener('abort', wake.onAbort)
      }
      // ATOMIC SLOT HANDOFF: active count stays unchanged — directly transferred to woken waiter!
      wake.resolve(this.makeGuardedRelease(key))
      return
    }
    const nextCount = Math.max(0, (this.active.get(key) || 1) - 1)
    this.active.set(key, nextCount)
  }

  snapshots(): Record<string, { active: number; maxConcurrent: number; queued: number; maxQueueDepth: number; rejected: number }> {
    const keys = new Set([...this.active.keys(), ...this.queues.keys(), ...this.rejected.keys()])
    const out: Record<string, { active: number; maxConcurrent: number; queued: number; maxQueueDepth: number; rejected: number }> = {}
    for (const k of keys) {
      out[k] = {
        active: this.active.get(k) || 0,
        maxConcurrent: this.limits.get(k) || 0,
        queued: (this.queues.get(k) || []).length,
        maxQueueDepth: this.maxQueues.get(k) || 32,
        rejected: this.rejected.get(k) || 0,
      }
    }
    return out
  }
}

export const concurrencyGovernor = new ConcurrencyGovernor()
