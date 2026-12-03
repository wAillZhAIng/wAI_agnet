import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const tmpDb = path.join(os.tmpdir(), `wai_queue_fencing_${Date.now()}.db`)
process.env.WAI_SQLITE_PATH = tmpDb
delete process.env.DATABASE_URL

describe('P1: Multi-Worker Fencing Token & Scoped Idempotency Fault-Injection', () => {
  let dbMod: typeof import('../src/db.js')
  let jqMod: typeof import('../src/jobQueue.js')

  beforeAll(async () => {
    dbMod = await import('../src/db.js')
    jqMod = await import('../src/jobQueue.js')
    await dbMod.db.init()
  })

  afterAll(async () => {
    await dbMod.db.close()
    for (const s of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(tmpDb + s)
      } catch {}
    }
  })

  it('isolates identical business idempotency keys across different users', async () => {
    const q = new jqMod.AsyncJobQueue({ workerId: 'worker-scope-test' })
    const j1 = await q.enqueue({
      type: 'doc.ingest',
      payload: { docId: 'd-u1' },
      createdBy: 'alice',
      ownerUserId: 'u-alice',
      ownerDeptId: 'dept-rd',
      idempotencyKey: 'shared-biz-key-001',
    })
    const j2 = await q.enqueue({
      type: 'doc.ingest',
      payload: { docId: 'd-u2' },
      createdBy: 'bob',
      ownerUserId: 'u-bob',
      ownerDeptId: 'dept-marketing',
      idempotencyKey: 'shared-biz-key-001',
    })
    expect(j1.deduplicated).toBe(false)
    expect(j2.deduplicated).toBe(false)
    expect(j1.job.id).not.toBe(j2.job.id)
  })

  it('blocks stale zombie Worker A from overwriting newer Worker B after lease expiration via monotonic lease_version Fencing Token', async () => {
    const workerA = new jqMod.AsyncJobQueue({ workerId: 'worker-A', leaseTtlMs: 500 })
    const workerB = new jqMod.AsyncJobQueue({ workerId: 'worker-B', leaseTtlMs: 5000 })

    const { job } = await workerA.enqueue({
      type: 'doc.ingest',
      payload: { docId: 'd-fence' },
      createdBy: 'admin',
      ownerUserId: 'u-admin',
      ownerDeptId: 'dept-rd',
      idempotencyKey: `fence-test-${Date.now()}`,
    })

    // Ensure earlier test jobs won't be claimed before ours
    await dbMod.db.run(`UPDATE wai_jobs SET status = 'completed' WHERE id != ?`, [job.id])

    // 1. Worker A claims the job -> leaseVersion = 1
    const claimedA = await workerA.claimNextLeased()
    expect(claimedA?.id).toBe(job.id)
    expect(claimedA?.leaseVersion).toBe(1)

    // 2. Simulate Worker A stalling beyond lease expiration
    const pastIso = new Date(Date.now() - 10_000).toISOString()
    await dbMod.db.run(`UPDATE wai_jobs SET lease_expires_at = ? WHERE id = ?`, [pastIso, job.id])

    // 3. Worker B recovers expired job -> leaseVersion = 2
    const claimedB = await workerB.claimNextLeased()
    expect(claimedB?.id).toBe(job.id)
    expect(claimedB?.leaseVersion).toBe(2)
    expect(claimedB?.workerId).toBe('worker-B')

    // 4. Stale Worker A wakes up and attempts to commit result with old leaseVersion=1 -> REJECTED!
    const staleCommit = await workerA.commitCompletedFenced(job.id, 1, { writtenBy: 'stale-worker-A' })
    expect(staleCommit).toBe(false)

    // 5. Healthy Worker B commits with valid leaseVersion=2 -> SUCCEEDS!
    const freshCommit = await workerB.commitCompletedFenced(job.id, 2, { writtenBy: 'healthy-worker-B' })
    expect(freshCommit).toBe(true)

    const finalRow = await dbMod.db.get(`SELECT status, result_json, lease_version FROM wai_jobs WHERE id = ?`, [job.id])
    expect(finalRow?.status).toBe('completed')
    expect(JSON.parse(finalRow?.result_json).writtenBy).toBe('healthy-worker-B')
    expect(Number(finalRow?.lease_version)).toBe(2)
  })
})
