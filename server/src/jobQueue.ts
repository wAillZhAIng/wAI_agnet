import crypto from 'node:crypto'
import { db } from './db.js'
import type { JobRecord } from './types.js'

export type JobHandler = (
  job: JobRecord,
  reportProgress: (pct: number) => Promise<void>,
) => Promise<Record<string, unknown>>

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
    createdAt: r.created_at,
    startedAt: r.started_at || undefined,
    finishedAt: r.finished_at || undefined,
    updatedAt: r.updated_at,
  }
}

/**
 * Persistent SQL-backed Async Job Queue & Worker Pool.
 * Features:
 * - Idempotency key deduplication (prevents duplicate ingest/sync jobs)
 * - Automatic retry with backoff up to maxAttempts, then dead-letter ('dead')
 * - Stale lock recovery on startup/poll if a worker crashed mid-job
 * - Configurable concurrent worker slots
 */
class AsyncJobQueue {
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
    idempotencyKey?: string
    maxAttempts?: number
  }): Promise<{ job: JobRecord; deduplicated: boolean }> {
    const key =
      params.idempotencyKey?.trim() ||
      `${params.type}:${crypto.randomBytes(8).toString('hex')}`

    // Idempotent check: if an active/queued job with the same key already exists, return it!
    const existing = await db.get(
      `SELECT * FROM wai_jobs WHERE idempotency_key = ?`,
      [key],
    )
    if (existing) {
      const job = rowToJob(existing)
      if (job.status === 'queued' || job.status === 'running' || job.status === 'completed') {
        return { job, deduplicated: true }
      }
      // Allow re-queueing a previously failed/dead idempotent key
      const now = new Date().toISOString()
      await db.run(
        `UPDATE wai_jobs SET status = 'queued', payload_json = ?, error = NULL, attempts = 0, progress = 0, updated_at = ? WHERE id = ?`,
        [JSON.stringify(params.payload), now, job.id],
      )
      const refreshed = await db.get(`SELECT * FROM wai_jobs WHERE id = ?`, [job.id])
      this.kick()
      return { job: rowToJob(refreshed), deduplicated: false }
    }

    const now = new Date().toISOString()
    const id = `job-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
    await db.run(
      `INSERT INTO wai_jobs (id, type, idempotency_key, status, payload_json, attempts, max_attempts, progress, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, 0, ?, 0, ?, ?, ?)`,
      [id, params.type, key, JSON.stringify(params.payload), params.maxAttempts ?? 3, params.createdBy, now, now],
    )
    const created = await db.get(`SELECT * FROM wai_jobs WHERE id = ?`, [id])
    this.kick()
    return { job: rowToJob(created), deduplicated: false }
  }

  async listRecent(limit = 40): Promise<JobRecord[]> {
    const rows = await db.query(
      `SELECT * FROM wai_jobs ORDER BY created_at DESC LIMIT ?`,
      [limit],
    )
    return rows.map(rowToJob)
  }

  async getById(id: string): Promise<JobRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_jobs WHERE id = ?`, [id])
    return row ? rowToJob(row) : undefined
  }

  async start() {
    if (this.started) return
    this.started = true
    // Recover any jobs left in 'running' state after an unexpected process crash
    const now = new Date().toISOString()
    await db.run(
      `UPDATE wai_jobs SET status = 'queued', updated_at = ? WHERE status = 'running'`,
      [now],
    )
    this.timer = setInterval(() => this.kick(), 1500)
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
        if (didRun) this.kick()
      })
      if (this.runningCount >= this.concurrency) break
    }
  }

  private async claimAndRunNext(): Promise<boolean> {
    const nextRow = await db.get(
      `SELECT * FROM wai_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`,
    )
    if (!nextRow) return false

    const now = new Date().toISOString()
    const claim = await db.run(
      `UPDATE wai_jobs SET status = 'running', attempts = attempts + 1, started_at = ?, updated_at = ?, progress = 10
       WHERE id = ? AND status = 'queued'`,
      [now, now, nextRow.id],
    )
    if (claim.changes === 0) return false

    const jobRow = await db.get(`SELECT * FROM wai_jobs WHERE id = ?`, [nextRow.id])
    if (!jobRow) return false
    const job = rowToJob(jobRow)
    const handler = this.handlers.get(job.type)

    if (!handler) {
      await db.run(
        `UPDATE wai_jobs SET status = 'dead', error = ?, finished_at = ?, updated_at = ? WHERE id = ?`,
        [`未注册任务处理器: ${job.type}`, new Date().toISOString(), new Date().toISOString(), job.id],
      )
      return true
    }

    try {
      const result = await handler(job, async (pct: number) => {
        const clamped = Math.max(0, Math.min(99, Math.round(pct)))
        await db.run(`UPDATE wai_jobs SET progress = ?, updated_at = ? WHERE id = ?`, [
          clamped,
          new Date().toISOString(),
          job.id,
        ])
      })
      const doneAt = new Date().toISOString()
      await db.run(
        `UPDATE wai_jobs SET status = 'completed', progress = 100, result_json = ?, error = NULL, finished_at = ?, updated_at = ? WHERE id = ?`,
        [JSON.stringify(result || {}), doneAt, doneAt, job.id],
      )
    } catch (err: any) {
      const msg = String(err?.message || err)
      const failAt = new Date().toISOString()
      const nextStatus = job.attempts >= job.maxAttempts ? 'dead' : 'queued'
      await db.run(
        `UPDATE wai_jobs SET status = ?, error = ?, updated_at = ?, finished_at = ? WHERE id = ?`,
        [nextStatus, msg, failAt, nextStatus === 'dead' ? failAt : null, job.id],
      )
      if (nextStatus === 'queued') {
        await new Promise((r) => setTimeout(r, Math.min(3000, 400 * 2 ** job.attempts)))
      }
    }
    return true
  }
}

export const jobQueue = new AsyncJobQueue()
