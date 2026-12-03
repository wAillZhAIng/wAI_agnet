import { hybridSearchAuthorized } from '../ragEngine.js'
import type { ClearanceLevel, WaiUserRecord } from '../types.js'

export interface EvalSample {
  query: string
  expectedDocIds: string[]
  /** Optional list of unauthorized doc IDs that MUST NEVER appear in results! */
  forbiddenDocIds?: string[]
  maxAllowedSecurityLevel?: ClearanceLevel
}

export interface RetrievalEvalReport {
  sampleCount: number
  topK: number
  recallAtK: number
  precisionAtK: number
  mrr: number
  ndcgAtK: number
  unauthorizedLeaks: number
  latencyP50Ms: number
  latencyP95Ms: number
  latencyP99Ms: number
  details: Array<{
    query: string
    expectedDocIds: string[]
    retrievedDocIds: string[]
    hit: boolean
    precision: number
    rr: number
    ndcg: number
    unauthorizedHits: string[]
    latencyMs: number
  }>
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

/**
 * Evaluates Hybrid RAG retrieval quality (Recall@K, Precision@K, MRR, NDCG@K),
 * security compliance (unauthorizedLeaks MUST equal 0), and P50/P95/P99 latency.
 */
export async function runRetrievalEvaluation(params: {
  user: WaiUserRecord
  samples: EvalSample[]
  topK?: number
}): Promise<RetrievalEvalReport> {
  const topK = Math.max(1, Math.min(20, params.topK || 5))
  const details: RetrievalEvalReport['details'] = []
  const latencies: number[] = []
  let totalUnauthorizedLeaks = 0

  for (const s of params.samples) {
    const res = await hybridSearchAuthorized({
      user: params.user,
      query: s.query,
      topK,
      maxAllowedSecurityLevel: s.maxAllowedSecurityLevel ?? 4,
      skipDlpWrite: true,
    })
    latencies.push(res.latencyMs)

    const retrievedDocIds: string[] = []
    for (const h of res.hits) {
      if (!retrievedDocIds.includes(h.docId)) retrievedDocIds.push(h.docId)
    }

    const expectedSet = new Set(s.expectedDocIds)
    const forbiddenSet = new Set(s.forbiddenDocIds || [])
    const unauthorizedHits = retrievedDocIds.filter((id) => forbiddenSet.has(id))
    totalUnauthorizedLeaks += unauthorizedHits.length

    let matched = 0
    let rr = 0
    let dcg = 0
    retrievedDocIds.forEach((docId, idx) => {
      if (expectedSet.has(docId)) {
        matched++
        if (rr === 0) rr = 1 / (idx + 1)
        dcg += 1 / Math.log2(idx + 2)
      }
    })
    const idealHits = Math.min(topK, expectedSet.size)
    let idcg = 0
    for (let i = 0; i < idealHits; i++) idcg += 1 / Math.log2(i + 2)
    const ndcg = idcg > 0 ? dcg / idcg : 0
    const recall = expectedSet.size > 0 ? matched / expectedSet.size : unauthorizedHits.length === 0 ? 1 : 0
    const precision = retrievedDocIds.length > 0 ? matched / retrievedDocIds.length : expectedSet.size === 0 ? 1 : 0

    details.push({
      query: s.query,
      expectedDocIds: s.expectedDocIds,
      retrievedDocIds,
      hit: recall > 0,
      precision: Number(precision.toFixed(4)),
      rr: Number(rr.toFixed(4)),
      ndcg: Number(ndcg.toFixed(4)),
      unauthorizedHits,
      latencyMs: res.latencyMs,
    })
  }

  const n = Math.max(1, details.length)
  const recallSum = details.reduce((acc, d) => {
    const exp = new Set(d.expectedDocIds)
    const m = d.retrievedDocIds.filter((id) => exp.has(id)).length
    return acc + (exp.size ? m / exp.size : d.unauthorizedHits.length === 0 ? 1 : 0)
  }, 0)
  const sortedLat = [...latencies].sort((a, b) => a - b)

  return {
    sampleCount: details.length,
    topK,
    recallAtK: Number((recallSum / n).toFixed(4)),
    precisionAtK: Number((details.reduce((acc, d) => acc + d.precision, 0) / n).toFixed(4)),
    mrr: Number((details.reduce((acc, d) => acc + d.rr, 0) / n).toFixed(4)),
    ndcgAtK: Number((details.reduce((acc, d) => acc + d.ndcg, 0) / n).toFixed(4)),
    unauthorizedLeaks: totalUnauthorizedLeaks,
    latencyP50Ms: percentile(sortedLat, 0.5),
    latencyP95Ms: percentile(sortedLat, 0.95),
    latencyP99Ms: percentile(sortedLat, 0.99),
    details,
  }
}

/** Runs concurrent retrieval load benchmark and reports throughput + latency percentiles */
export async function runRetrievalLoadBenchmark(params: {
  user: WaiUserRecord
  queries: string[]
  concurrency?: number
  iterations?: number
}) {
  const concurrency = Math.max(1, Math.min(64, params.concurrency || 8))
  const iterations = Math.max(1, Math.min(500, params.iterations || 32))
  const queries = params.queries.length ? params.queries : ['知识库 安全 权限']

  const latencies: number[] = []
  let errors = 0
  let cursor = 0
  const startedAll = Date.now()

  const worker = async () => {
    while (true) {
      const idx = cursor++
      if (idx >= iterations) break
      const q = queries[idx % queries.length]
      try {
        const r = await hybridSearchAuthorized({
          user: params.user,
          query: q,
          topK: 5,
          skipDlpWrite: true,
        })
        latencies.push(r.latencyMs)
      } catch {
        errors++
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  const totalMs = Math.max(1, Date.now() - startedAll)
  const sorted = [...latencies].sort((a, b) => a - b)

  return {
    iterations,
    concurrency,
    errors,
    totalDurationMs: totalMs,
    totalMs,
    qps: Number(((iterations / totalMs) * 1000).toFixed(2)),
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    p99Ms: percentile(sorted, 0.99),
  }
}
