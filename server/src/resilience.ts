export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export interface BreakerSnapshot {
  service: string
  state: BreakerState
  failures: number
  failureThreshold: number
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
  lastFailureAt?: string
  totalCalls: number
  totalRejected: number
}

class CircuitBreakerRegistry {
  private breakers = new Map<string, BreakerInternal>()

  private getOrCreate(service: string, failureThreshold = 5, cooldownMs = 30000): BreakerInternal {
    let b = this.breakers.get(service)
    if (!b) {
      b = {
        state: 'CLOSED',
        failures: 0,
        failureThreshold,
        cooldownMs,
        openedAt: 0,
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
    opts?: { failureThreshold?: number; cooldownMs?: number },
  ): Promise<T> {
    const b = this.getOrCreate(service, opts?.failureThreshold ?? 5, opts?.cooldownMs ?? 30000)
    b.totalCalls++

    if (b.state === 'OPEN') {
      if (Date.now() - b.openedAt >= b.cooldownMs) {
        b.state = 'HALF_OPEN'
      } else {
        b.totalRejected++
        const waitSec = Math.ceil((b.cooldownMs - (Date.now() - b.openedAt)) / 1000)
        throw new Error(`服务 [${service}] 处于熔断保护状态，将在 ${waitSec}s 后自动半开探测`)
      }
    }

    try {
      const result = await fn()
      b.failures = 0
      b.state = 'CLOSED'
      return result
    } catch (err) {
      b.failures++
      b.lastFailureAt = new Date().toISOString()
      if (b.state === 'HALF_OPEN' || b.failures >= b.failureThreshold) {
        b.state = 'OPEN'
        b.openedAt = Date.now()
      }
      throw err
    }
  }

  snapshots(): BreakerSnapshot[] {
    const out: BreakerSnapshot[] = []
    for (const [service, b] of this.breakers.entries()) {
      out.push({
        service,
        state: b.state,
        failures: b.failures,
        failureThreshold: b.failureThreshold,
        lastFailureAt: b.lastFailureAt,
        openedUntil: b.state === 'OPEN' ? new Date(b.openedAt + b.cooldownMs).toISOString() : undefined,
        totalCalls: b.totalCalls,
        totalRejected: b.totalRejected,
      })
    }
    return out
  }
}

export const circuitBreakers = new CircuitBreakerRegistry()

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts?: {
    maxAttempts?: number
    baseDelayMs?: number
    maxDelayMs?: number
    shouldRetry?: (err: unknown) => boolean
  },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 3)
  const baseDelayMs = opts?.baseDelayMs ?? 300
  const maxDelayMs = opts?.maxDelayMs ?? 4000
  const shouldRetry =
    opts?.shouldRetry ??
    ((err: any) => {
      const msg = String(err?.message || err || '')
      if (/熔断保护|HTTP 400|HTTP 401|HTTP 403|HTTP 404|AbortError|已取消/.test(msg)) return false
      return true
    })

  let lastErr: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt)
    } catch (err) {
      lastErr = err
      if (attempt >= maxAttempts || !shouldRetry(err)) {
        throw err
      }
      const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1))
      const jitter = Math.floor(Math.random() * exp * 0.4)
      await new Promise((r) => setTimeout(r, exp + jitter))
    }
  }
  throw lastErr
}

interface Waiter {
  resolve: () => void
  reject: (err: Error) => void
  timer?: NodeJS.Timeout
}

/**
 * Bounded Concurrency Governor (Semaphore with max queue depth + acquire timeout).
 * Prevents unbounded backpressure and protects interactive chat latency from background spikes.
 */
class ConcurrencyGovernor {
  private active = new Map<string, number>()
  private queues = new Map<string, Waiter[]>()
  private rejected = new Map<string, number>()

  async acquire(
    key: string,
    limit: number,
    opts?: { maxQueueDepth?: number; timeoutMs?: number },
  ): Promise<() => void> {
    if (limit <= 0) return () => {}
    const current = this.active.get(key) || 0
    if (current < limit) {
      this.active.set(key, current + 1)
      return () => this.release(key)
    }

    const maxQueueDepth = opts?.maxQueueDepth ?? 32
    const timeoutMs = opts?.timeoutMs ?? 15000
    const q = this.queues.get(key) || []
    if (q.length >= maxQueueDepth) {
      this.rejected.set(key, (this.rejected.get(key) || 0) + 1)
      const err: any = new Error(`并发队列 [${key}] 已满 (${q.length}/${maxQueueDepth})，请稍后重试`)
      err.status = 429
      throw err
    }

    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { resolve, reject }
      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          const idx = q.indexOf(waiter)
          if (idx >= 0) q.splice(idx, 1)
          this.rejected.set(key, (this.rejected.get(key) || 0) + 1)
          const err: any = new Error(`等待并发槽位 [${key}] 超时 (${timeoutMs}ms)`)
          err.status = 503
          reject(err)
        }, timeoutMs)
      }
      q.push(waiter)
      this.queues.set(key, q)
    })

    this.active.set(key, (this.active.get(key) || 0) + 1)
    return () => this.release(key)
  }

  private release(key: string) {
    const nextCount = Math.max(0, (this.active.get(key) || 1) - 1)
    this.active.set(key, nextCount)
    const q = this.queues.get(key)
    if (q && q.length > 0) {
      const wake = q.shift()!
      if (wake.timer) clearTimeout(wake.timer)
      wake.resolve()
    }
  }

  snapshots() {
    const keys = new Set([...this.active.keys(), ...this.queues.keys(), ...this.rejected.keys()])
    return Array.from(keys).map((k) => ({
      key: k,
      active: this.active.get(k) || 0,
      queued: (this.queues.get(k) || []).length,
      rejected: this.rejected.get(k) || 0,
    }))
  }
}

export const concurrencyGovernor = new ConcurrencyGovernor()
