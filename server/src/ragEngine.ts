import { db } from './db.js'
import { llamaManager } from './llamaManager.js'
import { circuitBreakers, concurrencyGovernor, withRetry } from './resilience.js'
import { repo } from './store.js'
import type {
  ClearanceLevel,
  DlpPolicy,
  DocumentAcl,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  MemoryItem,
  QueryScopeSelection,
  SharedPermissionLevel,
  WaiUserRecord,
} from './types.js'

// ==================== ACL Evaluation ====================

export interface UserAccessEvaluation {
  allowed: boolean
  accessSource: 'owner' | 'public' | 'department' | 'shared_dept' | 'allow_user' | 'super_admin' | 'denied'
  effectivePermission: SharedPermissionLevel
  isCrossDeptShare: boolean
}

export function getUserDepts(user: WaiUserRecord): string[] {
  return Array.from(new Set([user.primaryDeptId, ...(user.extraDeptIds || [])].filter(Boolean)))
}

export function isShareExpired(acl: DocumentAcl, now = Date.now()): boolean {
  if (!acl.shareExpiresAt) return false
  const ts = Date.parse(acl.shareExpiresAt)
  return Number.isFinite(ts) && ts < now
}

export function evaluateAclAccess(
  user: WaiUserRecord,
  acl: DocumentAcl,
  ownerId: string,
  ownerDeptId: string,
  chunkMode: 'standard' | 'acl' = 'acl',
  maxAllowedSecurityLevel: ClearanceLevel = 4,
): UserAccessEvaluation {
  // Hard Egress Security Cap (e.g., External Cloud Models block L3/L4 regardless of user clearance!)
  if (acl.securityLevel > maxAllowedSecurityLevel) {
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }
  if (acl.denyUsers?.includes(user.id)) {
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }
  if (user.role === 'super_admin') {
    return { allowed: true, accessSource: 'super_admin', effectivePermission: 'read_download', isCrossDeptShare: false }
  }
  if (ownerId === user.id) {
    return { allowed: true, accessSource: 'owner', effectivePermission: 'read_download', isCrossDeptShare: false }
  }

  const userDepts = getUserDepts(user)

  if (chunkMode === 'standard') {
    if (acl.visibility === 'public' || userDepts.includes(ownerDeptId)) {
      return {
        allowed: true,
        accessSource: acl.visibility === 'public' ? 'public' : 'department',
        effectivePermission: 'read_download',
        isCrossDeptShare: false,
      }
    }
    if (acl.visibility === 'shared' && !isShareExpired(acl) && acl.sharedDepts.some((d) => userDepts.includes(d))) {
      return {
        allowed: true,
        accessSource: 'shared_dept',
        effectivePermission: acl.sharedPermission || 'read_only',
        isCrossDeptShare: true,
      }
    }
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }

  if (acl.securityLevel > user.clearanceLevel && !acl.allowUsers?.includes(user.id)) {
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }
  if (acl.visibility === 'public') {
    return { allowed: true, accessSource: 'public', effectivePermission: 'read_download', isCrossDeptShare: false }
  }
  if (acl.allowUsers?.includes(user.id)) {
    return { allowed: true, accessSource: 'allow_user', effectivePermission: 'read_only', isCrossDeptShare: false }
  }
  const inAllowDept = acl.allowDepts.some((d) => userDepts.includes(d)) || userDepts.includes(ownerDeptId)
  if (inAllowDept && acl.visibility !== 'private') {
    return { allowed: true, accessSource: 'department', effectivePermission: 'read_download', isCrossDeptShare: false }
  }
  if (
    (acl.visibility === 'shared' || acl.sharedDepts.length > 0) &&
    !isShareExpired(acl) &&
    acl.sharedDepts.some((d) => userDepts.includes(d))
  ) {
    return {
      allowed: true,
      accessSource: 'shared_dept',
      effectivePermission: acl.sharedPermission || 'ai_cite_only',
      isCrossDeptShare: true,
    }
  }
  return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
}

export function canManageDocAcl(user: WaiUserRecord, doc: KnowledgeDocRecord): boolean {
  if (user.role === 'super_admin') return true
  if (doc.ownerId === user.id) return true
  if (user.role === 'dept_admin' && getUserDepts(user).includes(doc.ownerDeptId)) return true
  return false
}

// ==================== Bilingual Tokenization, BM25, FTS5 & pgvector Embeddings ====================

export function tokenizeForBm25(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []
  const words = lower.match(/[a-z0-9_.-]{2,}/g) || []
  for (const w of words) tokens.push(w)
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g) || []
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2))
      }
    }
  }
  return tokens
}

function localFeatureHashEmbedding(text: string, dims = 256): number[] {
  const vec = new Float64Array(dims)
  const toks = tokenizeForBm25(text)
  for (const tok of toks) {
    let h = 2166136261
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    const idx = Math.abs(h) % dims
    const sign = (h & 1) === 0 ? 1 : -1
    vec[idx] += sign
  }
  let norm = 0
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm) || 1
  return Array.from(vec, (v) => Number((v / norm).toFixed(5)))
}

export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

export async function embedTexts(
  texts: string[],
  opts?: { signal?: AbortSignal; maxSecurityLevel?: ClearanceLevel },
): Promise<{ vectors: number[][]; modelLabel: string; provider: 'llama.cpp' | 'embedding_api' | 'local_hash_fallback' }> {
  if (!texts.length) return { vectors: [], modelLabel: 'none', provider: 'local_hash_fallback' }

  const runningEmbed = await llamaManager.findRunningByRole('embedding')
  const models = await repo.listModels(true)
  const configuredEmbed = models.find((m) => m.type === 'Embedding' && m.endpoint && m.source !== 'llama.cpp')

  // Data Egress Policy: Do NOT send L3/L4 content to an external Embedding API!
  const allowConfigured =
    configuredEmbed && (!configuredEmbed.isExternal || (opts?.maxSecurityLevel ?? 4) <= 2)

  const targetEndpoint = runningEmbed
    ? `${llamaManager.getBaseUrl(runningEmbed)}/v1/embeddings`
    : allowConfigured
      ? `${configuredEmbed!.endpoint.replace(/\/+$/, '')}/embeddings`
      : ''
  const targetModel = runningEmbed?.name || configuredEmbed?.modelId || configuredEmbed?.name || 'local-embed'
  const apiKey = runningEmbed?.apiKey || configuredEmbed?.apiKey || ''

  if (targetEndpoint) {
    const release = await concurrencyGovernor.acquire('bg:embedding', 4, {
      maxQueueDepth: 32,
      timeoutMs: 12_000,
      signal: opts?.signal,
    })
    try {
      const vectors = await circuitBreakers.execute('embedding', () =>
        withRetry(
          async () => {
            const headers: Record<string, string> = { 'Content-Type': 'application/json' }
            if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
            const sig = opts?.signal
              ? AbortSignal.any([opts.signal, AbortSignal.timeout(15000)])
              : AbortSignal.timeout(15000)
            const res = await fetch(targetEndpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify({ model: targetModel, input: texts }),
              redirect: 'error',
              signal: sig,
            })
            if (!res.ok) throw new Error(`Embedding HTTP ${res.status}`)
            const json: any = await res.json()
            const arr: number[][] = (json?.data || []).map((d: any) => d.embedding)
            if (arr.length !== texts.length) throw new Error('Embedding 维度数量不匹配')
            return arr
          },
          { maxAttempts: 2, signal: opts?.signal },
        ),
      )
      return {
        vectors,
        modelLabel: targetModel,
        provider: runningEmbed ? 'llama.cpp' : 'embedding_api',
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err
      // Explicit degraded fallback to deterministic local hash vector when offline
    } finally {
      release()
    }
  }

  return {
    vectors: texts.map((t) => localFeatureHashEmbedding(t)),
    modelLabel: 'local-hash-256d',
    provider: 'local_hash_fallback',
  }
}

async function rerankCandidates(
  query: string,
  candidates: Array<{ idx: number; text: string }>,
  signal?: AbortSignal,
): Promise<{ scores: Map<number, number>; usedModel: string } | null> {
  if (!candidates.length) return null
  const runningRerank = await llamaManager.findRunningByRole('rerank')
  if (!runningRerank) return null

  const endpoint = `${llamaManager.getBaseUrl(runningRerank)}/v1/reranking`
  try {
    const scores = await circuitBreakers.execute('rerank', () =>
      withRetry(
        async () => {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' }
          if (runningRerank.apiKey) headers['Authorization'] = `Bearer ${runningRerank.apiKey}`
          const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000)
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: runningRerank.name,
              query,
              documents: candidates.map((c) => c.text),
              top_n: candidates.length,
            }),
            redirect: 'error',
            signal: sig,
          })
          if (!res.ok) throw new Error(`Rerank HTTP ${res.status}`)
          const json: any = await res.json()
          const out = new Map<number, number>()
          for (const row of json?.results || []) {
            if (typeof row.index === 'number' && typeof row.relevance_score === 'number') {
              out.set(candidates[row.index].idx, row.relevance_score)
            }
          }
          return out
        },
        { maxAttempts: 2, signal },
      ),
    )
    return { scores, usedModel: runningRerank.name }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err
    return null
  }
}

/** Indexed FTS5 / PostgreSQL GIN lexical recall boost */
async function queryFullTextIndex(query: string, limit = 60): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const cleanTokens = tokenizeForBm25(query).slice(0, 12)
  if (!cleanTokens.length) return out

  try {
    if (db.hasSqliteFts5) {
      const ftsExpr = cleanTokens.map((t) => `"${t.replace(/"/g, '')}"`).join(' OR ')
      const rows = await db.query<{ chunk_id: string; rank: number }>(
        `SELECT chunk_id, bm25(wai_chunks_fts) as rank FROM wai_chunks_fts WHERE wai_chunks_fts MATCH ? ORDER BY rank ASC LIMIT ?`,
        [ftsExpr, limit],
      )
      rows.forEach((r, idx) => out.set(r.chunk_id, 1 / (1 + idx)))
    } else if (db.dialect === 'postgres') {
      const rows = await db.query<{ id: string; rank: number }>(
        `SELECT id, ts_rank_cd(tsv, plainto_tsquery('simple', ?)) as rank FROM wai_chunks WHERE tsv @@ plainto_tsquery('simple', ?) ORDER BY rank DESC LIMIT ?`,
        [query, query, limit],
      )
      rows.forEach((r) => out.set(r.id, Number(r.rank || 0)))
    }
  } catch {
    // Graceful fallback to in-pool BM25 if FTS syntax cannot parse exotic query chars
  }
  return out
}

/** Optional PostgreSQL pgvector HNSW fast ANN lookup when pgvector is active */
async function queryPgVectorHnsw(qVec: number[], limit = 60): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const pgVecDim = Math.max(64, Number(process.env.WAI_VECTOR_DIM) || 1024)
  if (!db.hasPgVector || qVec.length !== pgVecDim) return out
  try {
    const vecLiteral = `[${qVec.join(',')}]`
    const rows = await db.query<{ id: string; sim: number }>(
      `SELECT id, 1 - (embedding_vec <=> ?::vector) as sim FROM wai_chunks WHERE embedding_vec IS NOT NULL ORDER BY embedding_vec <=> ?::vector ASC LIMIT ?`,
      [vecLiteral, vecLiteral, limit],
    )
    for (const r of rows) out.set(r.id, Math.max(0, Number(r.sim || 0)))
  } catch {
    // fall back to exact cosine in authorized pool
  }
  return out
}

// ==================== Chunk Splitting ====================

export function splitTextIntoChunks(raw: string, maxChars = 600, overlap = 80): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').trim()
  if (!normalized) return []
  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  const chunks: string[] = []
  let buf = ''

  for (const p of paragraphs) {
    if ((buf + '\n\n' + p).trim().length <= maxChars) {
      buf = buf ? `${buf}\n\n${p}` : p
    } else {
      if (buf) chunks.push(buf)
      if (p.length <= maxChars) {
        buf = p
      } else {
        let start = 0
        while (start < p.length) {
          const end = Math.min(p.length, start + maxChars)
          chunks.push(p.slice(start, end))
          if (end >= p.length) break
          start = Math.max(start + 1, end - overlap)
        }
        buf = ''
      }
    }
  }
  if (buf) chunks.push(buf)
  return chunks
}

// ==================== DLP Content Protection (Atomic SQL Transaction) ====================

const SENSITIVE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b1[3-9]\d{9}\b/g, label: '[手机号已脱敏]' },
  { pattern: /\b\d{17}[\dXx]\b/g, label: '[证件号已脱敏]' },
  { pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, label: '[邮箱已脱敏]' },
  { pattern: /(?:sk-|AKIA|ghp_|xoxb-)[A-Za-z0-9_-]{8,}/g, label: '[密钥已脱敏]' },
  { pattern: /(?:人民币|RMB|¥|￥|\$)\s*\d[\d,.]*(?:\s*(?:万|亿|元|USD|CNY))?/gi, label: '[敏感金额已脱敏]' },
]

export function redactSensitiveText(text: string): { text: string; redactedCount: number } {
  let out = text
  let redactedCount = 0
  for (const rule of SENSITIVE_PATTERNS) {
    out = out.replace(rule.pattern, () => {
      redactedCount++
      return rule.label
    })
  }
  return { text: out, redactedCount }
}

export interface SafeRetrievedChunk {
  chunkId: string
  docId: string
  docName: string
  folderPath: string
  page: string
  sourceLabel: string
  snippet: string
  score: number
  vectorScore: number
  bm25Score: number
  rerankScore?: number
  isCrossDeptShare: boolean
  dlpNotice?: string
}

/**
 * Full Hybrid RAG Pipeline:
 * 1. Hard ACL Pre-Filter + External-Model L3/L4 Egress Guard + @ Scope Filter (Zero Existence Disclosure)
 * 2. Indexed FTS5 / PG GIN + BM25 + pgvector HNSW / Cosine Vector Similarity + RRF Fusion
 * 3. Live Rerank stage (llama.cpp /v1/reranking)
 * 4. Atomic Transactional SQL DLP Guard (concurrency-safe!)
 */
export async function hybridSearchAuthorized(params: {
  user: WaiUserRecord
  query: string
  kbIds?: string[]
  includeSharedSpace?: boolean
  scope?: QueryScopeSelection
  strictEmptyScope?: boolean
  maxAllowedSecurityLevel?: ClearanceLevel
  topK?: number
  skipDlpWrite?: boolean
  signal?: AbortSignal
}): Promise<{
  hits: SafeRetrievedChunk[]
  retrievalEngine: string
  rerankEngine?: string
  dlpTriggeredCount: number
  latencyMs: number
  candidatesEvaluated: number
}> {
  const startedAt = Date.now()
  const {
    user,
    query,
    kbIds,
    includeSharedSpace = true,
    scope,
    strictEmptyScope = false,
    maxAllowedSecurityLevel = 4,
    topK = 5,
    skipDlpWrite = false,
    signal,
  } = params

  const indexTagBase = db.hasPgVector ? 'pgvector-HNSW+GIN' : db.hasSqliteFts5 ? 'SQLite-FTS5+SQLPushdown' : 'SQLPushdown+BM25'
  if (strictEmptyScope) {
    return {
      hits: [],
      retrievalEngine: `Hybrid(${indexTagBase})`,
      dlpTriggeredCount: 0,
      latencyMs: Date.now() - startedAt,
      candidatesEvaluated: 0,
    }
  }

  let effectiveKbIds: string[] | undefined = kbIds
  if (scope?.kbIds?.length) {
    effectiveKbIds = kbIds?.length ? scope.kbIds.filter((id) => kbIds.includes(id)) : scope.kbIds
  }
  const effectiveFolders = scope?.folderPaths?.filter(Boolean) || []
  const effectiveDocIds = scope?.docIds?.filter(Boolean) || []
  const effectiveIncludeShared =
    scope?.includeSharedSpace !== undefined ? includeSharedSpace && scope.includeSharedSpace : includeSharedSpace

  if (effectiveKbIds && effectiveKbIds.length === 0 && !effectiveIncludeShared) {
    return {
      hits: [],
      retrievalEngine: `Hybrid(${indexTagBase})`,
      dlpTriggeredCount: 0,
      latencyMs: Date.now() - startedAt,
      candidatesEvaluated: 0,
    }
  }

  const maxEffectiveSecurity = Math.min(
    maxAllowedSecurityLevel,
    user.role === 'super_admin' ? 4 : user.clearanceLevel,
  ) as ClearanceLevel

  // Step 1A: Indexed Full-Text Recall (FTS5 / PG GIN) + Query Embedding + PG HNSW ANN
  const [ftsBoostMap, embedResult] = await Promise.all([
    queryFullTextIndex(query, Math.max(80, topK * 12)),
    embedTexts([query], { signal, maxSecurityLevel: maxEffectiveSecurity }),
  ])
  const qVec = embedResult.vectors[0]
  const embedLabel = embedResult.modelLabel
  const hnswScores = await queryPgVectorHnsw(qVec, Math.max(60, topK * 10))

  // Step 1B: SQL Pushdown Candidate Fetching (NEVER loads full chunk table into Node.js memory!)
  const userDepts = getUserDepts(user)
  const preRankedIds = Array.from(new Set([...ftsBoostMap.keys(), ...hnswScores.keys()]))
  let sqlCandidates =
    preRankedIds.length > 0
      ? await repo.queryAuthorizedCandidateChunks({
          maxSecurityLevel: maxEffectiveSecurity,
          kbIds: effectiveKbIds,
          allowSharedSpace: effectiveIncludeShared,
          folderPaths: effectiveFolders,
          docIds: effectiveDocIds,
          candidateChunkIds: preRankedIds,
          userDepts,
          userId: user.id,
          isSuperAdmin: user.role === 'super_admin',
          limit: 240,
        })
      : []

  if (sqlCandidates.length < Math.max(topK * 3, 15)) {
    const extra = await repo.queryAuthorizedCandidateChunks({
      maxSecurityLevel: maxEffectiveSecurity,
      kbIds: effectiveKbIds,
      allowSharedSpace: effectiveIncludeShared,
      folderPaths: effectiveFolders,
      docIds: effectiveDocIds,
      userDepts,
      userId: user.id,
      isSuperAdmin: user.role === 'super_admin',
      limit: 200,
    })
    const seen = new Set(sqlCandidates.map((c) => c.chunk.id))
    for (const row of extra) {
      if (!seen.has(row.chunk.id)) {
        sqlCandidates.push(row)
        seen.add(row.chunk.id)
      }
    }
  }

  // Step 1C: Exact Chunk-Level ACL Double-Check + Scope Enforcement
  const pool: Array<{
    chunk: KnowledgeChunkRecord
    doc: KnowledgeDocRecord
    evalRes: UserAccessEvaluation
    tokens: string[]
  }> = []

  for (const { chunk, doc } of sqlCandidates) {
    if (doc.status !== 'ready') continue
    const evalRes = evaluateAclAccess(
      user,
      chunk.acl,
      doc.ownerId,
      doc.ownerDeptId,
      chunk.chunkMode,
      maxAllowedSecurityLevel,
    )
    if (!evalRes.allowed) continue

    if (effectiveDocIds.length > 0 && !effectiveDocIds.includes(doc.id)) continue
    if (
      effectiveFolders.length > 0 &&
      !effectiveFolders.some((fp) => doc.folderPath === fp || doc.folderPath.startsWith(`${fp}/`))
    ) {
      continue
    }
    if (effectiveKbIds && effectiveKbIds.length > 0) {
      const inKb = effectiveKbIds.includes(chunk.kbId)
      const isAllowedShare = effectiveIncludeShared && evalRes.isCrossDeptShare
      if (!inKb && !isAllowedShare) continue
    }
    if (!effectiveIncludeShared && evalRes.isCrossDeptShare) continue

    pool.push({
      chunk,
      doc,
      evalRes,
      tokens: tokenizeForBm25(`${doc.name} ${chunk.content}`),
    })
  }

  if (pool.length === 0) {
    return {
      hits: [],
      retrievalEngine: `Hybrid(${indexTagBase}:${embedLabel})`,
      dlpTriggeredCount: 0,
      latencyMs: Date.now() - startedAt,
      candidatesEvaluated: 0,
    }
  }

  // Step 2A: Real BM25 + Indexed FTS boost
  const qTokens = tokenizeForBm25(query)
  const N = pool.length
  const avgDl = pool.reduce((acc, p) => acc + p.tokens.length, 0) / Math.max(1, N)
  const df = new Map<string, number>()
  for (const qt of new Set(qTokens)) {
    let count = 0
    for (const p of pool) {
      if (p.tokens.includes(qt)) count++
    }
    df.set(qt, count)
  }

  const k1 = 1.5
  const b = 0.75
  const bm25Scores = pool.map((p) => {
    const dl = p.tokens.length || 1
    let score = 0
    for (const qt of qTokens) {
      let tf = 0
      for (const t of p.tokens) if (t === qt) tf++
      if (tf === 0) continue
      const n = df.get(qt) || 0
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5))
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgDl))))
    }
    const ftsBonus = ftsBoostMap.get(p.chunk.id) || 0
    return score + ftsBonus * 0.5
  })

  // Step 2B: Dense Vector Similarity with Strict Embedding Space Compatibility Check
  const vecScores = pool.map((p) => {
    const hnsw = hnswScores.get(p.chunk.id)
    if (typeof hnsw === 'number') return hnsw
    const sameSpace =
      p.chunk.embedding &&
      p.chunk.embedding.length === qVec.length &&
      (!p.chunk.embeddingModel || p.chunk.embeddingModel === embedLabel)
    if (sameSpace) {
      return Math.max(0, cosineSimilarity(qVec, p.chunk.embedding))
    }
    if (embedLabel === 'local-hash-256d') {
      const fallbackVec = localFeatureHashEmbedding(`${p.doc.name} ${p.chunk.content}`, qVec.length)
      return Math.max(0, cosineSimilarity(qVec, fallbackVec))
    }
    return 0
  })

  // Step 2C: Reciprocal Rank Fusion (RRF, k=60)
  const vecOrder = pool.map((_, i) => i).sort((a, b) => vecScores[b] - vecScores[a])
  const bm25Order = pool.map((_, i) => i).sort((a, b) => bm25Scores[b] - bm25Scores[a])
  const vecRank = new Map(vecOrder.map((idx, r) => [idx, r + 1]))
  const bm25Rank = new Map(bm25Order.map((idx, r) => [idx, r + 1]))

  const ranked = pool
    .map((item, idx) => {
      const rrf = 1 / (60 + (vecRank.get(idx) || N)) + 1 / (60 + (bm25Rank.get(idx) || N))
      return {
        idx,
        item,
        vecScore: Number(vecScores[idx].toFixed(3)),
        bm25Score: Number(bm25Scores[idx].toFixed(3)),
        rrfScore: rrf,
        finalScore: rrf,
        rerankScore: undefined as number | undefined,
      }
    })
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, Math.max(topK * 2, 10))

  // Step 3: Live Rerank stage (AbortSignal-aware)
  let rerankEngine: string | undefined
  const reranked = await rerankCandidates(
    query,
    ranked.map((r) => ({ idx: r.idx, text: r.item.chunk.content })),
    signal,
  )
  if (reranked) {
    rerankEngine = reranked.usedModel
    for (const r of ranked) {
      const s = reranked.scores.get(r.idx)
      if (typeof s === 'number') {
        r.rerankScore = Number(s.toFixed(3))
        r.finalScore = s
      }
    }
    ranked.sort((a, b) => b.finalScore - a.finalScore)
  }

  const topHits = ranked.slice(0, topK)

  // Step 4: ATOMIC Transactional SQL DLP Guards (Fail-Closed!)
  let dlpTriggeredCount = 0
  const hits: SafeRetrievedChunk[] = []

  for (const entry of topHits) {
    const { chunk, doc, evalRes } = entry.item
    const dlp: DlpPolicy = doc.acl.dlp
    let snippet = chunk.content
    let dlpNotice: string | undefined

    const enforceDlp = evalRes.isCrossDeptShare && evalRes.effectivePermission !== 'read_download'
    if (enforceDlp) {
      if (dlp.shareableSummaryOnly) {
        snippet =
          dlp.shareableSummary?.trim() ||
          '【DLP 安全摘要】该跨部门共享文档仅开放高层脱敏摘要引用，原文切片受保护。'
        dlpNotice = '专用可共享摘要模式'
        dlpTriggeredCount++
      } else {
        if (dlp.redactSensitiveFields) {
          const red = redactSensitiveText(snippet)
          snippet = red.text
          if (red.redactedCount > 0) {
            dlpNotice = `已脱敏 ${red.redactedCount} 处敏感字段`
            dlpTriggeredCount++
          }
        }
        const maxPerTurn = Math.max(40, dlp.maxQuoteCharsPerTurn || 180)
        if (snippet.length > maxPerTurn) {
          snippet = snippet.slice(0, maxPerTurn) + '…（单次引用长度受限）'
          dlpNotice = dlpNotice ? `${dlpNotice} · 单次截断` : '单次引用长度受限'
          dlpTriggeredCount++
        }

        if (!skipDlpWrite) {
          const maxCum = Math.max(120, dlp.maxCumulativeRevealChars || 600)
          const atomic = await repo.checkAndRecordDlpAtomic({
            userId: user.id,
            docId: doc.id,
            chunkId: chunk.id,
            candidateChars: snippet.length,
            maxCumulativeChars: maxCum,
          })
          if (!atomic.allowed) {
            snippet = atomic.failedClosed
              ? '【DLP 安全保护】当前无法校验累计披露额度，按故障关闭策略暂停返回跨部门原文。'
              : dlp.shareableSummary?.trim() ||
                `【DLP 累计披露保护触发】您今日对该跨部门受限文档的累计引用已达上限（${maxCum} 字），已自动切换为受控摘要模式。`
            dlpNotice = atomic.failedClosed ? 'DLP 故障关闭保护' : '触发累计披露上限保护'
            dlpTriggeredCount++
          }
        }
      }
    }

    hits.push({
      chunkId: chunk.id,
      docId: doc.id,
      docName: doc.name,
      folderPath: doc.folderPath || '',
      page: chunk.page,
      sourceLabel: evalRes.isCrossDeptShare ? `跨部门共享 · ${doc.platform}` : `${doc.platform} · ${doc.parser}`,
      snippet,
      score: Number(entry.finalScore.toFixed(3)),
      vectorScore: entry.vecScore,
      bm25Score: entry.bm25Score,
      rerankScore: entry.rerankScore,
      isCrossDeptShare: evalRes.isCrossDeptShare,
      dlpNotice,
    })
  }

  return {
    hits,
    retrievalEngine: `Hybrid(${indexTagBase}:${embedLabel}+RRF)`,
    rerankEngine,
    dlpTriggeredCount,
    latencyMs: Date.now() - startedAt,
    candidatesEvaluated: pool.length,
  }
}

/** Selects only the most relevant, deduplicated, authorized long-term memories for the current query */
export function selectRelevantMemories(
  injectable: EvaluatedMemoryItem[],
  query: string,
  maxItems = 8,
): EvaluatedMemoryItem[] {
  if (!injectable.length) return []
  const qTokens = new Set(tokenizeForBm25(query))
  const seenContent = new Set<string>()
  const scored: Array<{ item: EvaluatedMemoryItem; score: number }> = []

  for (const m of injectable) {
    const norm = m.content.replace(/\s+/g, ' ').trim().toLowerCase()
    if (!norm || seenContent.has(norm)) continue
    seenContent.add(norm)
    let score = m.category === 'preference' ? 1.5 : 0.2
    const mTokens = tokenizeForBm25(m.content)
    for (const t of mTokens) {
      if (qTokens.has(t)) score += 2
    }
    if (m.category === 'preference' || score >= 2 || qTokens.size === 0) {
      scored.push({ item: m, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, maxItems).map((s) => s.item)
}

// ==================== Read-Time Memory Provenance & Revocation Guard ====================

export interface EvaluatedMemoryItem extends MemoryItem {
  effectiveStatus: 'active' | 'revoked' | 'blocked_untracked' | 'expired'
  statusReason: string
}

export async function evaluateUserMemories(
  user: WaiUserRecord,
  maxAllowedSecurityLevel: ClearanceLevel = 4,
): Promise<{
  allOwned: EvaluatedMemoryItem[]
  injectable: EvaluatedMemoryItem[]
}> {
  const [policy, owned, docs] = await Promise.all([
    repo.getMemoryPolicy(),
    repo.listMemoriesByOwner(user.id),
    repo.listDocuments(),
  ])
  const docMap = new Map(docs.map((d) => [d.id, d]))
  const now = Date.now()
  const evaluated: EvaluatedMemoryItem[] = []

  for (const mem of owned) {
    if (mem.expiresAt) {
      const expTs = Date.parse(mem.expiresAt)
      if (Number.isFinite(expTs) && expTs < now) {
        evaluated.push({ ...mem, effectiveStatus: 'expired', statusReason: '已超过保守保留有效期，自动失效' })
        continue
      }
    }
    if (mem.sourceConfidence === 'untracked' && mem.sensitivity === 'sensitive' && policy.blockUntrackedSensitive) {
      evaluated.push({
        ...mem,
        effectiveStatus: 'blocked_untracked',
        statusReason: '敏感摘要无法可靠追踪来源文档，按保守策略停用注入',
      })
      continue
    }
    if (mem.sourceDocIds && mem.sourceDocIds.length > 0) {
      let revokedReason = ''
      for (const docId of mem.sourceDocIds) {
        const doc = docMap.get(docId)
        if (!doc) {
          revokedReason = '来源文档已删除，关联记忆自动撤权失效'
          break
        }
        const access = evaluateAclAccess(
          user,
          doc.acl,
          doc.ownerId,
          doc.ownerDeptId,
          doc.chunkMode,
          maxAllowedSecurityLevel,
        )
        if (!access.allowed) {
          revokedReason =
            doc.acl.securityLevel > maxAllowedSecurityLevel
              ? '当前外部云模型禁止访问 L3/L4 机密来源派生记忆'
              : '您已失去来源文档的访问权限，关联记忆已自动停止注入'
          break
        }
      }
      if (revokedReason) {
        evaluated.push({ ...mem, effectiveStatus: 'revoked', statusReason: revokedReason })
        continue
      }
    }
    evaluated.push({
      ...mem,
      effectiveStatus: 'active',
      statusReason:
        mem.sourceDocIds?.length > 0
          ? `已通过 ${mem.sourceDocIds.length} 份来源文档实时权限校验`
          : '个人偏好/非敏感记忆，校验通过',
    })
  }

  return {
    allOwned: evaluated,
    injectable: evaluated.filter((m) => m.effectiveStatus === 'active'),
  }
}
