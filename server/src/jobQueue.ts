import crypto from 'node:crypto'
import os from 'node:os'
import { db } from './db.js'
import { sanitizeForLog } from './security/crypto.js'
import type { JobRecord, WaiUserRecord } from './types.js'

export type JobHandler = (
  job: JobRecord,
  reportProgress: (pct: number) => Promise<void>,
) => Promise<Record<string, unknown>>

const LEASE_TTL_MS = 45_000
const HEARTBEAT_MS = 15_000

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
 * - Full-content SHA-256 atomic idempotency deduplication (handles concurrent UNIQUE races)
 * - Multi-node safe Worker Leases (worker_id + lease_expires_at + periodic heartbeat)
 * - Non-blocking persistent backoff scheduling via next_run_at (never sleeps inside a worker slot!)
 * - Resource-level ownership isolation (owner_user_id / owner_dept_id)
 */
class AsyncJobQueue {
  readonly workerId = `wai-${os.hostname()}-${process.pid}-${crypto.randomBytes(2).toString('hex')}`
  private handlers = new Map<JobRecord['type'], JobHandler>()
  private runningCount = 0
  private readonly concurrency = 3
  private timer: NodeJS.Timeout | null = null
  private started = false

  register(type: JobRecord['type'], handler: JobHandler) {
    this.handlers.set(type, handler)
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
    const key =
      params.idempotencyKey?.trim() ||
      `${params.type}:${crypto.randomBytes(8).toString('hex')}`

    const outcome = await db.transaction(async (tx) => {
      await tx.advisoryLock(`job:${key}`)
      const existing = await tx.get(`SELECT * FROM wai_jobs WHERE idempotency_key = ?`, [key])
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
        `INSERT INTO wai_jobs (id, type, idempotency_key, status, payload_json, attempts, max_attempts, progress, created_by, owner_user_id, owner_dept_id, next_run_at, content_sha256, created_at, updated_at)
         VALUES (?, ?, ?, 'queued', ?, 0, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          params.type,
          key,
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

    if (!outcome.deduplicated) this.kick()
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
    // Multi-node safe startup: ONLY recover jobs whose lease has genuinely expired or lacked a lease!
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
  }

  private kick() {
    while (this.runningCount < this.concurrency) {
      this.runningCount++
      void this.claimAndRunNext().then((didRun) => {
        this.runningCount--
        if (didRun && this.started) this.kick()
      })
      if (this.runningCount >= this.concurrency) break
    }
  }

  private async claimNextLeased(): Promise<JobRecord | null> {
    const nowIso = new Date().toISOString()
    const leaseIso = new Date(Date.now() + LEASE_TTL_MS).toISOString()

    return db.transaction(async (tx) => {
      const candidate = await tx.get(
        `SELECT * FROM wai_jobs
         WHERE (status = 'queued' AND (next_run_at IS NULL OR next_run_at <= ?))
            OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?)
         ORDER BY created_at ASC LIMIT 1`,
        [nowIso, nowIso],
      )
      if (!candidate) return null

      const upd = await tx.run(
        `UPDATE wai_jobs
         SET status = 'running', attempts = attempts + 1, worker_id = ?, lease_expires_at = ?, started_at = COALESCE(started_at, ?), updated_at = ?, progress = 10
         WHERE id = ? AND (status = 'queued' OR (status = 'running' AND lease_expires_at < ?))`,
        [this.workerId, leaseIso, nowIso, nowIso, candidate.id, nowIso],
      )
      if (upd.changes === 0) return null
      const claimed = await tx.get(`SELECT * FROM wai_jobs WHERE id = ?`, [candidate.id])
      return claimed ? rowToJob(claimed) : null
    })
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
        `UPDATE wai_jobs SET status = 'dead', error = ?, worker_id = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?`,
        [`未注册任务处理器: ${job.type}`, ts, ts, job.id],
      )
      return true
    }

    // Periodic lease heartbeat so long jobs never lose ownership while healthy
    const heartbeat = setInterval(() => {
      const nextLease = new Date(Date.now() + LEASE_TTL_MS).toISOString()
      void db
        .run(`UPDATE wai_jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND worker_id = ?`, [
          nextLease,
          new Date().toISOString(),
          job!.id,
          this.workerId,
        ])
        .catch(() => {})
    }, HEARTBEAT_MS)

    try {
      const result = await handler(job, async (pct: number) => {
        const clamped = Math.max(0, Math.min(99, Math.round(pct)))
        const nextLease = new Date(Date.now() + LEASE_TTL_MS).toISOString()
        await db.run(
          `UPDATE wai_jobs SET progress = ?, lease_expires_at = ?, updated_at = ? WHERE id = ? AND worker_id = ?`,
          [clamped, nextLease, new Date().toISOString(), job!.id, this.workerId],
        )
      })
      const doneAt = new Date().toISOString()
      await db.run(
        `UPDATE wai_jobs SET status = 'completed', progress = 100, result_json = ?, error = NULL, worker_id = NULL, lease_expires_at = NULL, finished_at = ?, updated_at = ? WHERE id = ?`,
        [JSON.stringify(result || {}), doneAt, doneAt, job.id],
      )
    } catch (err: any) {
      const msg = String(err?.message || err)
      const failAt = new Date().toISOString()
      const isDead = job.attempts >= job.maxAttempts
      // Non-blocking persistent exponential backoff + jitter via next_run_at!
      const backoffMs = Math.min(30_000, 600 * 2 ** job.attempts + Math.floor(Math.random() * 400))
      const nextRunAt = isDead ? null : new Date(Date.now() + backoffMs).toISOString()
      await db.run(
        `UPDATE wai_jobs SET status = ?, error = ?, worker_id = NULL, lease_expires_at = NULL, next_run_at = ?, updated_at = ?, finished_at = ? WHERE id = ?`,
        [isDead ? 'dead' : 'queued', msg, nextRunAt, failAt, isDead ? failAt : null, job.id],
      )
    } finally {
      clearInterval(heartbeat)
    }
    return true
  }
}

export const jobQueue = new AsyncJobQueue()
