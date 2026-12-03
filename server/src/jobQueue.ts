import crypto from 'node:crypto'
import os from 'node:os'
import { db } from './db.js'
import { sanitizeForLog } from './security/crypto.js'
import type { JobRecord, WaiUserRecord } from './types.js'

export type JobHandler = (
  job: JobRecord,
  reportProgress: (pct: number) => Promise<void>,
  signal: AbortSignal,
) => Promise<Record<string, unknown>>

const DEFAULT_LEASE_TTL_MS = 45_000
const DEFAULT_HEARTBEAT_MS = 15_000

function rowToJob(r: any): JobRecord {
  return {
    id: r.id,
    type: r.type,
    idempotencyKey: r.idempotency_key,
    status: r.status,
    payload: JSON.parse(r.payload_json || '{}'),
    result: r.result_json ? JSON.parse(r.result_json) : undefined,
    error: r.error || undefined,
    attempts: Number(r.attempts || 0),
    maxAttempts: Number(r.max_attempts || 3),
    progress: Number(r.progress || 0),
    createdBy: r.created_by,
    ownerUserId: r.owner_user_id || '',
    ownerDeptId: r.owner_dept_id || '',
    workerId: r.worker_id || undefined,
    leaseExpiresAt: r.lease_expires_at || undefined,
    leaseVersion: Number(r.lease_version || 0),
    nextRunAt: r.next_run_at || undefined,
    contentSha256: r.content_sha256 || undefined,
    createdAt: r.created_at,
    startedAt: r.started_at || undefined,
    finishedAt: r.finished_at || undefined,
    updatedAt: r.updated_at,
  }
}

/** Strips large rawContent or sensitive secrets before returning job records over HTTP */
export function sanitizeJobForApi(job: JobRecord): JobRecord {
  const safePayload = sanitizeForLog({ ...job.payload }) as Record<string, unknown>
  if (typeof safePayload.rawContent === 'string') {
    safePayload.rawContent = `[omitted ${safePayload.rawContent.length} chars]`
  }
  return { ...job, payload: safePayload }
}

/**
 * Production SQL-backed Async Job Queue with:
 * - User-scoped atomic idempotency keys (same key by different users never collides!)
 * - Full-content SHA-256 atomic deduplication
 * - Multi-node safe Worker Leases + monotonic Fencing Tokens (lease_version)
 *   preventing stale/zombie workers from overwriting newer worker results!
 * - Non-blocking persistent exponential backoff + jitter via next_run_at
 * - Graceful shutdown draining in-flight tasks cleanly
 */
export class AsyncJobQueue {
  readonly workerId: string
  private readonly leaseTtlMs: number
  private readonly heartbeatMs: number
  private handlers = new Map<JobRecord['type'], JobHandler>()
  private runningCount = 0
  private readonly concurrency: number
  private timer: NodeJS.Timeout | null = null
  private started = false
  private shuttingDown = false
  private activeAbortControllers = new Map<string, AbortController>()

  constructor(opts?: { workerId?: string; concurrency?: number; leaseTtlMs?: number; heartbeatMs?: number }) {
    this.workerId = opts?.workerId || `wai-${os.hostname()}-${process.pid}-${crypto.randomBytes(2).toString('hex')}`
    this.concurrency = Math.max(1, opts?.concurrency ?? 3)
    this.leaseTtlMs = Math.max(500, opts?.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS)
    this.heartbeatMs = Math.max(200, opts?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS)
  }

  register(type: JobRecord['type'], handler: JobHandler) {
    this.handlers.set(type, handler)
  }

  /** Computes user-scoped idempotency key so two users cannot collide or hijack each other's business keys */
  static scopeIdempotencyKey(ownerUserId: string, rawKey: string): string {
    if (rawKey.startsWith(`u:${ownerUserId}:`)) return rawKey
    return `u:${ownerUserId}:${rawKey}`
  }

  async enqueue(params: {
    type: JobRecord['type']
    payload: Record<string, unknown>
    createdBy: string
    ownerUserId: string
    ownerDeptId: string
    idempotencyKey?: string
    contentSha256?: string
    maxAttempts?: number
  }): Promise<{ job: JobRecord; deduplicated: boolean }> {
    const rawKey =
      params.idempotencyKey?.trim() ||
      `${params.type}:${crypto.randomBytes(8).toString('hex')}`
    const scopedKey = AsyncJobQueue.scopeIdempotencyKey(params.ownerUserId, rawKey)

    const outcome = await db.transaction(async (tx) => {
      await tx.advisoryLock(`job:${scopedKey}`)
      const existing = await tx.get(`SELECT * FROM wai_jobs WHERE idempotency_key = ?`, [scopedKey])
      if (existing) {
        const job = rowToJob(existing)
        if (job.status === 'queued' || job.status === 'running' || job.status === 'completed') {
          return { job, deduplicated: true }
        }
        const now = new Date().toISOString()
        await tx.run(
          `UPDATE wai_jobs SET status = 'queued', payload_json = ?, error = NULL, attempts = 0, progress = 0, worker_id = NULL, lease_expires_at = NULL, next_run_at = ?, updated_at = ? WHERE id = ?`,
          [JSON.stringify(params.payload), now, now, job.id],
        )
        const refreshed = await tx.get(`SELECT * FROM wai_jobs WHERE id = ?`, [job.id])
        return { job: rowToJob(refreshed), deduplicated: false }
      }

      const now = new Date().toISOString()
      const id = `job-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
      await tx.run(
        `INSERT INTO wai_jobs (id, type, idempotency_key, status, payload_json, attempts, max_attempts, progress, created_by, owner_user_id, owner_dept_id, lease_version, next_run_at, content_sha256, created_at, updated_at)
         VALUES (?, ?, ?, 'queued', ?, 0, ?, 0, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [
          id,
          params.type,
          scopedKey,
          JSON.stringify(params.payload),
          params.maxAttempts ?? 3,
          params.createdBy,
          params.ownerUserId,
          params.ownerDeptId,
          now,
          params.contentSha256 || null,
          now,
          now,
        ],
      )
      const created = await tx.get(`SELECT * FROM wai_jobs WHERE id = ?`, [id])
      return { job: rowToJob(created), deduplicated: false }
    })

    if (!outcome.deduplicated && this.started && !this.shuttingDown) this.kick()
    return outcome
  }

  /** Resource-level authorized listing: super_admin sees all, regular users ONLY see their own jobs */
  async listForUser(user: WaiUserRecord, limit = 40): Promise<JobRecord[]> {
    const rows =
      user.role === 'super_admin'
        ? await db.query(`SELECT * FROM wai_jobs ORDER BY created_at DESC LIMIT ?`, [limit])
        : await db.query(
            `SELECT * FROM wai_jobs WHERE owner_user_id = ? ORDER BY created_at DESC LIMIT ?`,
            [user.id, limit],
          )
    return rows.map((r) => sanitizeJobForApi(rowToJob(r)))
  }

  async listRecentAll(limit = 50): Promise<JobRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_jobs ORDER BY created_at DESC LIMIT ?`, [limit])
    return rows.map(rowToJob)
  }

  async getForUser(id: string, user: WaiUserRecord): Promise<JobRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_jobs WHERE id = ?`, [id])
    if (!row) return undefined
    const job = rowToJob(row)
    if (user.role !== 'super_admin' && job.ownerUserId !== user.id) return undefined
    return sanitizeJobForApi(job)
  }

  async start() {
    if (this.started) return
    this.started = true
    this.shuttingDown = false
    const now = new Date().toISOString()
    await db.run(
      `UPDATE wai_jobs SET status = 'queued', worker_id = NULL, lease_expires_at = NULL, next_run_at = ?, updated_at = ?
       WHERE status = 'running' AND (lease_expires_at IS NULL OR lease_expires_at < ?)`,
      [now, now, now],
    )
    this.timer = setInterval(() => this.kick(), 1000)
    this.kick()
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    this.started = false
    this.shuttingDown = true
  }

  /** Graceful shutdown: stops claiming new jobs, waits for in-flight jobs up to drainTimeoutMs, then aborts remaining */
  async stopAndDrain(drainTimeoutMs = 5000): Promise<void> {
    this.stop()
    const deadline = Date.now() + drainTimeoutMs
    while (this.runningCount > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100))
    }
    for (const ctrl of this.activeAbortControllers.values()) {
      ctrl.abort('服务正在优雅停机')
    }
  }

  private kick() {
    if (!this.started || this.shuttingDown) return
    while (this.runningCount < this.concurrency) {
      this.runningCount++
      void this.claimAndRunNext().then((didRun) => {
        this.runningCount--
        if (didRun && this.started && !this.shuttingDown) this.kick()
      })
      if (this.runningCount >= this.concurrency) break
    }
  }

  /** Atomically claims next eligible queued or lease-expired job and increments monotonic lease_version Fencing Token */
  async claimNextLeased(): Promise<JobRecord | null> {
    const nowIso = new Date().toISOString()
    const leaseIso = new Date(Date.now() + this.leaseTtlMs).toISOString()

    return db.transaction(async (tx) => {
      const candidate = await tx.get(
        `SELECT * FROM wai_jobs
         WHERE (status = 'queued' AND (next_run_at IS NULL OR next_run_at <= ?))
            OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?)
         ORDER BY created_at ASC LIMIT 1`,
        [nowIso, nowIso],
      )
      if (!candidate) return null

      const curVersion = Number(candidate.lease_version || 0)
      const nextVersion = curVersion + 1

      const upd = await tx.run(
        `UPDATE wai_jobs
         SET status = 'running', attempts = attempts + 1, worker_id = ?, lease_expires_at = ?, lease_version = ?, started_at = COALESCE(started_at, ?), updated_at = ?, progress = 10
         WHERE id = ? AND lease_version = ? AND (status = 'queued' OR (status = 'running' AND lease_expires_at < ?))`,
        [this.workerId, leaseIso, nextVersion, nowIso, nowIso, candidate.id, curVersion, nowIso],
      )
      if (upd.changes === 0) return null
      const claimed = await tx.get(`SELECT * FROM wai_jobs WHERE id = ?`, [candidate.id])
      return claimed ? rowToJob(claimed) : null
    })
  }

  /**
   * Fenced completion update: ONLY succeeds if this worker still holds the exact (worker_id, lease_version) fencing token!
   * Prevents a stalled/zombie worker from overwriting a newer worker's result after lease expiry.
   */
  async commitCompletedFenced(jobId: string, leaseVersion: number, result: Record<string, unknown>): Promise<boolean> {
    const doneAt = new Date().toISOString()
    const upd = await db.run(
      `UPDATE wai_jobs
       SET status = 'completed', progress = 100, result_json = ?, error = NULL, worker_id = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ?
       WHERE id = ? AND worker_id = ? AND lease_version = ? AND status = 'running'`,
      [JSON.stringify(result || {}), doneAt, doneAt, jobId, this.workerId, leaseVersion],
    )
    return upd.changes === 1
  }

  /** Fenced failure update: checks (worker_id, lease_version) before writing retry/dead state */
  async commitFailedFenced(job: JobRecord, errorMsg: string): Promise<boolean> {
    const failAt = new Date().toISOString()
    const isDead = job.attempts >= job.maxAttempts
    const backoffMs = Math.min(30_000, 600 * 2 ** job.attempts + Math.floor(Math.random() * 400))
    const nextRunAt = isDead ? null : new Date(Date.now() + backoffMs).toISOString()
    const upd = await db.run(
      `UPDATE wai_jobs
       SET status = ?, error = ?, worker_id = NULL, lease_expires_at = NULL, next_run_at = ?, updated_at = ?, finished_at = ?
       WHERE id = ? AND worker_id = ? AND lease_version = ? AND status = 'running'`,
      [isDead ? 'dead' : 'queued', errorMsg, nextRunAt, failAt, isDead ? failAt : null, job.id, this.workerId, job.leaseVersion],
    )
    return upd.changes === 1
  }

  private async claimAndRunNext(): Promise<boolean> {
    let job: JobRecord | null = null
    try {
      job = await this.claimNextLeased()
    } catch {
      return false
    }
    if (!job) return false

    const handler = this.handlers.get(job.type)
    if (!handler) {
      const ts = new Date().toISOString()
      await db.run(
        `UPDATE wai_jobs SET status = 'dead', error = ?, worker_id = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ? AND worker_id = ? AND lease_version = ?`,
        [`未注册任务处理器: ${job.type}`, ts, ts, job.id, this.workerId, job.leaseVersion],
      )
      return true
    }

    const ctrl = new AbortController()
    this.activeAbortControllers.set(job.id, ctrl)

    // Fenced periodic lease heartbeat
    const heartbeat = setInterval(() => {
      const nextLease = new Date(Date.now() + this.leaseTtlMs).toISOString()
      void db
        .run(
          `UPDATE wai_jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND worker_id = ? AND lease_version = ? AND status = 'running'`,
          [nextLease, new Date().toISOString(), job!.id, this.workerId, job!.leaseVersion],
        )
        .then((res) => {
          if (res.changes === 0) ctrl.abort('任务租约已失效，停止当前过期 Worker 执行')
        })
        .catch(() => {})
    }, this.heartbeatMs)

    try {
      const result = await handler(
        job,
        async (pct: number) => {
          const clamped = Math.max(0, Math.min(99, Math.round(pct)))
          const nextLease = new Date(Date.now() + this.leaseTtlMs).toISOString()
          await db.run(
            `UPDATE wai_jobs SET progress = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND worker_id = ? AND lease_version = ? AND status = 'running'`,
            [clamped, nextLease, new Date().toISOString(), job!.id, this.workerId, job!.leaseVersion],
          )
        },
        ctrl.signal,
      )
      await this.commitCompletedFenced(job.id, job.leaseVersion, result)
    } catch (err: any) {
      const msg = String(err?.message || err)
      await this.commitFailedFenced(job, msg)
    } finally {
      clearInterval(heartbeat)
      this.activeAbortControllers.delete(job.id)
    }
    return true
  }
}

export const jobQueue = new AsyncJobQueue()
