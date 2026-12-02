import type {
  DlpPolicy,
  DocumentAcl,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  MemoryItem,
  SharedPermissionLevel,
  WaiUserRecord,
} from './types.js'

export interface UserAccessEvaluation {
  allowed: boolean
  accessSource: 'owner' | 'public' | 'department' | 'shared_dept' | 'allow_user' | 'super_admin' | 'denied'
  /** For cross-department shared docs, carries the enforced permission & DLP limits */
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

/**
 * Core Document / Chunk Pre-Filter ACL Evaluator.
 * Runs BEFORE retrieval ranking and BEFORE any text enters LLM context.
 */
export function evaluateAclAccess(
  user: WaiUserRecord,
  acl: DocumentAcl,
  ownerId: string,
  ownerDeptId: string,
  chunkMode: 'standard' | 'acl' = 'acl',
): UserAccessEvaluation {
  // Explicit deny always wins (except super_admin audit override? Even better: deny wins unless owner/super_admin)
  if (acl.denyUsers?.includes(user.id)) {
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }

  // Super admin has full governance visibility
  if (user.role === 'super_admin') {
    return { allowed: true, accessSource: 'super_admin', effectivePermission: 'read_download', isCrossDeptShare: false }
  }

  // Owner always has full access to their own document
  if (ownerId === user.id) {
    return { allowed: true, accessSource: 'owner', effectivePermission: 'read_download', isCrossDeptShare: false }
  }

  const userDepts = getUserDepts(user)

  // Standard (non-ACL) chunks only follow coarse workspace/public or same-dept visibility
  if (chunkMode === 'standard') {
    if (acl.visibility === 'public' || userDepts.includes(ownerDeptId)) {
      return {
        allowed: true,
        accessSource: acl.visibility === 'public' ? 'public' : 'department',
        effectivePermission: 'read_download',
        isCrossDeptShare: false,
      }
    }
    if (
      acl.visibility === 'shared' &&
      !isShareExpired(acl) &&
      acl.sharedDepts.some((d) => userDepts.includes(d))
    ) {
      return {
        allowed: true,
        accessSource: 'shared_dept',
        effectivePermission: acl.sharedPermission || 'read_only',
        isCrossDeptShare: true,
      }
    }
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }

  // ACL Chunk strict evaluation:
  // 1. Clearance level gate (except explicit allow_users grant or public L1)
  if (acl.securityLevel > user.clearanceLevel && !acl.allowUsers?.includes(user.id)) {
    return { allowed: false, accessSource: 'denied', effectivePermission: 'ai_cite_only', isCrossDeptShare: false }
  }

  // 2. Public document
  if (acl.visibility === 'public') {
    return { allowed: true, accessSource: 'public', effectivePermission: 'read_download', isCrossDeptShare: false }
  }

  // 3. Explicit allow_users grant
  if (acl.allowUsers?.includes(user.id)) {
    return { allowed: true, accessSource: 'allow_user', effectivePermission: 'read_only', isCrossDeptShare: false }
  }

  // 4. Native department membership
  const inAllowDept = acl.allowDepts.some((d) => userDepts.includes(d)) || userDepts.includes(ownerDeptId)
  if (inAllowDept && acl.visibility !== 'private') {
    return { allowed: true, accessSource: 'department', effectivePermission: 'read_download', isCrossDeptShare: false }
  }

  // 5. Cross-department shared space grant (enforces expiration & sharedPermission + DLP)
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

// ==================== DLP Content Protection & Cumulative Disclosure Guard ====================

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

/**
 * In-memory cumulative disclosure tracker per (userId, docId).
 * Prevents progressive full-document extraction across multi-turn Q&A on restricted shared docs!
 */
class CumulativeDlpTracker {
  private disclosedChars = new Map<string, number>()
  private disclosedChunks = new Map<string, Set<string>>()

  private key(userId: string, docId: string): string {
    return `${userId}::${docId}`
  }

  getDisclosedChars(userId: string, docId: string): number {
    return this.disclosedChars.get(this.key(userId, docId)) || 0
  }

  record(userId: string, docId: string, chunkId: string, chars: number) {
    const k = this.key(userId, docId)
    const set = this.disclosedChunks.get(k) || new Set<string>()
    if (!set.has(chunkId)) {
      set.add(chunkId)
      this.disclosedChunks.set(k, set)
      this.disclosedChars.set(k, (this.disclosedChars.get(k) || 0) + chars)
    }
  }

  resetForUser(userId?: string) {
    if (!userId) {
      this.disclosedChars.clear()
      this.disclosedChunks.clear()
      return
    }
    for (const k of Array.from(this.disclosedChars.keys())) {
      if (k.startsWith(`${userId}::`)) {
        this.disclosedChars.delete(k)
        this.disclosedChunks.delete(k)
      }
    }
  }
}

export const dlpTracker = new CumulativeDlpTracker()

export interface SafeRetrievedChunk {
  chunkId: string
  docId: string
  docName: string
  page: string
  sourceLabel: string
  snippet: string
  score: number
  isCrossDeptShare: boolean
  dlpNotice?: string
}

/**
 * Pre-Filtered Hybrid Chunk Retrieval + DLP Guard.
 * IMPORTANT SECURITY RULE: Never returns count of denied/filtered unauthorized chunks to prevent existence disclosure!
 */
export function retrieveAuthorizedChunks(params: {
  user: WaiUserRecord
  query: string
  kbIds?: string[]
  includeSharedSpace?: boolean
  docs: KnowledgeDocRecord[]
  chunks: KnowledgeChunkRecord[]
  topK?: number
}): {
  hits: SafeRetrievedChunk[]
  authorizedPoolCount: number
  dlpTriggeredCount: number
} {
  const { user, query, kbIds, includeSharedSpace = true, docs, chunks, topK = 5 } = params
  const docMap = new Map(docs.map((d) => [d.id, d]))
  const qLower = query.toLowerCase()
  const terms = qLower
    .split(/[\s,，。？！?!、;；:：/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)

  // Step 1: Hard Pre-Filtering BEFORE scoring!
  const authorizedCandidates: Array<{
    chunk: KnowledgeChunkRecord
    doc: KnowledgeDocRecord
    evalRes: UserAccessEvaluation
    score: number
  }> = []

  for (const chunk of chunks) {
    const doc = docMap.get(chunk.docId)
    if (!doc) continue

    const evalRes = evaluateAclAccess(user, chunk.acl, doc.ownerId, doc.ownerDeptId, chunk.chunkMode)
    if (!evalRes.allowed) continue // Silent drop — zero existence disclosure

    // Scope filter: either in selected KBs OR explicitly in shared space when enabled
    const inSelectedKb = !kbIds?.length || kbIds.includes(chunk.kbId)
    if (!inSelectedKb && !(includeSharedSpace && evalRes.isCrossDeptShare)) continue

    // Lightweight keyword + bigrams relevance scoring
    const hay = `${doc.name} ${chunk.content}`.toLowerCase()
    let score = 0.25
    for (const term of terms) {
      if (hay.includes(term)) score += 0.35
    }
    // Bonus for Chinese 2-char overlap
    if (qLower.length >= 2) {
      for (let i = 0; i < Math.min(qLower.length - 1, 24); i++) {
        const bi = qLower.slice(i, i + 2)
        if (/[\u4e00-\u9fff]{2}/.test(bi) && hay.includes(bi)) {
          score += 0.12
        }
      }
    }

    authorizedCandidates.push({ chunk, doc, evalRes, score })
  }

  authorizedCandidates.sort((a, b) => b.score - a.score)
  const selected = authorizedCandidates.slice(0, topK)

  // Step 2: Apply DLP protections on restricted cross-department shared chunks
  let dlpTriggeredCount = 0
  const hits: SafeRetrievedChunk[] = []

  for (const item of selected) {
    const { chunk, doc, evalRes, score } = item
    const dlp: DlpPolicy = doc.acl.dlp
    let snippet = chunk.content
    let dlpNotice: string | undefined

    const enforceDlp = evalRes.isCrossDeptShare && evalRes.effectivePermission !== 'read_download'
    if (enforceDlp) {
      // Option A: Shareable summary only mode
      if (dlp.shareableSummaryOnly) {
        snippet = dlp.shareableSummary?.trim() || '【DLP 安全摘要】该跨部门共享文档仅开放高层摘要引用，原文切片受保护。'
        dlpNotice = '专用可共享摘要模式'
        dlpTriggeredCount++
      } else {
        // Option B: Sensitive field redaction
        if (dlp.redactSensitiveFields) {
          const red = redactSensitiveText(snippet)
          snippet = red.text
          if (red.redactedCount > 0) {
            dlpNotice = `已脱敏 ${red.redactedCount} 处敏感字段`
            dlpTriggeredCount++
          }
        }

        // Option C: Per-turn quote length cap
        const maxPerTurn = Math.max(40, dlp.maxQuoteCharsPerTurn || 180)
        if (snippet.length > maxPerTurn) {
          snippet = snippet.slice(0, maxPerTurn) + '…（单次引用长度受限）'
          dlpNotice = dlpNotice ? `${dlpNotice} · 单次截断` : '单次引用长度受限'
          dlpTriggeredCount++
        }

        // Option D: Cumulative disclosure circuit-breaker across multi-turn Q&A
        const alreadyDisclosed = dlpTracker.getDisclosedChars(user.id, doc.id)
        const maxCum = Math.max(120, dlp.maxCumulativeRevealChars || 600)
        if (alreadyDisclosed >= maxCum) {
          snippet =
            dlp.shareableSummary?.trim() ||
            `【DLP 累计披露保护触发】您在本会话周期内对该跨部门受限文档的累计引用已达上限（${maxCum} 字），已自动切换为受控摘要模式以防渐进式全文套取。`
          dlpNotice = '触发累计披露上限保护'
          dlpTriggeredCount++
        } else {
          dlpTracker.record(user.id, doc.id, chunk.id, snippet.length)
        }
      }
    }

    hits.push({
      chunkId: chunk.id,
      docId: doc.id,
      docName: doc.name,
      page: chunk.page,
      sourceLabel: evalRes.isCrossDeptShare ? `跨部门共享 · ${doc.platform}` : `${doc.platform} · ${doc.parser}`,
      snippet,
      score: Number(Math.min(0.99, score).toFixed(2)),
      isCrossDeptShare: evalRes.isCrossDeptShare,
      dlpNotice,
    })
  }

  return {
    hits,
    authorizedPoolCount: authorizedCandidates.length,
    dlpTriggeredCount,
  }
}

// ==================== Long-Term Memory Read-Time Provenance & Revocation Guard ====================

export interface EvaluatedMemoryItem extends MemoryItem {
  effectiveStatus: 'active' | 'revoked' | 'blocked_untracked' | 'expired'
  statusReason: string
}

/**
 * Re-verifies every memory item against the user's CURRENT ACL permissions on all source documents.
 * Also applies conservative fail-closed invalidation to sensitive memories lacking reliable source lineage.
 */
export function evaluateUserMemories(params: {
  user: WaiUserRecord
  items: MemoryItem[]
  docs: KnowledgeDocRecord[]
  blockUntrackedSensitive: boolean
}): {
  allOwned: EvaluatedMemoryItem[]
  injectable: EvaluatedMemoryItem[]
} {
  const { user, items, docs, blockUntrackedSensitive } = params
  const docMap = new Map(docs.map((d) => [d.id, d]))
  const now = Date.now()

  const owned = items.filter((m) => m.ownerUserId === user.id)
  const evaluated: EvaluatedMemoryItem[] = []

  for (const mem of owned) {
    // 1. Check explicit expiration
    if (mem.expiresAt) {
      const expTs = Date.parse(mem.expiresAt)
      if (Number.isFinite(expTs) && expTs < now) {
        evaluated.push({
          ...mem,
          effectiveStatus: 'expired',
          statusReason: '已超过保守保留有效期，自动失效',
        })
        continue
      }
    }

    // 2. Conservative invalidation for sensitive memories without reliable source provenance
    if (mem.sourceConfidence === 'untracked' && mem.sensitivity === 'sensitive' && blockUntrackedSensitive) {
      evaluated.push({
        ...mem,
        effectiveStatus: 'blocked_untracked',
        statusReason: '敏感摘要无法可靠追踪来源文档，按保守策略停用注入',
      })
      continue
    }

    // 3. Re-verify current ACL on ALL tracked source documents!
    if (mem.sourceDocIds && mem.sourceDocIds.length > 0) {
      let revokedReason = ''
      for (const docId of mem.sourceDocIds) {
        const doc = docMap.get(docId)
        if (!doc) {
          revokedReason = '来源文档已删除，关联记忆自动撤权失效'
          break
        }
        const access = evaluateAclAccess(user, doc.acl, doc.ownerId, doc.ownerDeptId, doc.chunkMode)
        if (!access.allowed) {
          revokedReason = '您已失去来源文档的访问权限，关联记忆已自动停止注入'
          break
        }
      }
      if (revokedReason) {
        evaluated.push({
          ...mem,
          effectiveStatus: 'revoked',
          statusReason: revokedReason,
        })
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
