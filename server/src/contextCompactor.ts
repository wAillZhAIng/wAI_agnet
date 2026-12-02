import crypto from 'node:crypto'
import { llamaManager } from './llamaManager.js'
import { circuitBreakers } from './resilience.js'
import { repo } from './store.js'
import { tokenManager } from './tokenizer.js'

export interface CompactableMessage {
  id?: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  content: string
  thinking?: string
  ragContext?: string
  hasPendingToolCall?: boolean
  createdAt?: string
}

export interface CompactionResult {
  summary: string
  keptMessages: CompactableMessage[]
  archivedCount: number
  compactedCount: number
  tokensBefore: number
  tokensAfter: number
  savedTokens: number
  archiveId?: string
  method: 'llm_summary' | 'micro_and_extractive'
}

export function estimateMessageTokens(m: CompactableMessage, includeThinking = false): number {
  let total = 6 + tokenManager.countScaled(m.content)
  if (m.ragContext) total += tokenManager.countScaled(m.ragContext)
  if (includeThinking && m.thinking) total += tokenManager.countScaled(m.thinking)
  return total
}

/**
 * Computes exact per-slot token budget across ALL context layers (System, Pinned Facts,
 * Memories, Skills, Tool definitions, Attachments, Dynamic RAG, and History).
 */
export function evaluateExactTokenBudget(params: {
  contextWindow: number
  parallelSlots?: number
  outputReserveTokens: number
  thinkingBudgetTokens: number
  systemText: string
  pinnedFactsText: string
  memoryText: string
  skillsAndToolsText: string
  attachmentsText: string
  historyMessages: Array<{ role: string; content: string }>
  currentUserText: string
}) {
  const slots = Math.max(1, params.parallelSlots || 1)
  const perSlot = Math.max(2048, Math.floor((params.contextWindow || 32768) / slots))
  const outRes = Math.min(Math.floor(perSlot * 0.25), params.outputReserveTokens || 2048)
  const thinkRes = Math.min(Math.floor(perSlot * 0.3), params.thinkingBudgetTokens || 0)
  const effectiveInputLimit = Math.max(1024, perSlot - outRes - thinkRes)

  const breakdown = {
    system: tokenManager.countScaled(params.systemText) + 12,
    pinnedFacts: tokenManager.countScaled(params.pinnedFactsText),
    memory: tokenManager.countScaled(params.memoryText),
    skillsAndTools: tokenManager.countScaled(params.skillsAndToolsText),
    attachments: tokenManager.countScaled(params.attachmentsText),
    history: params.historyMessages.reduce((acc, m) => acc + 6 + tokenManager.countScaled(m.content), 0),
    currentUser: 6 + tokenManager.countScaled(params.currentUserText),
  }
  const usedInputTokens =
    breakdown.system +
    breakdown.pinnedFacts +
    breakdown.memory +
    breakdown.skillsAndTools +
    breakdown.attachments +
    breakdown.history +
    breakdown.currentUser

  return {
    perSlotWindow: perSlot,
    effectiveInputLimit,
    usedInputTokens,
    overflowTokens: Math.max(0, usedInputTokens - effectiveInputLimit),
    usageRatio: usedInputTokens / effectiveInputLimit,
    breakdown,
  }
}

function buildDeterministicCheckpoint(previousSummary: string, olderMessages: CompactableMessage[]): string {
  const userGoals: string[] = []
  const keyFacts: string[] = []
  const decisions: string[] = []

  for (const m of olderMessages) {
    const clean = m.content.replace(/\s+/g, ' ').trim()
    if (!clean) continue
    if (m.role === 'user') {
      userGoals.push(clean.slice(0, 120) + (clean.length > 120 ? '…' : ''))
    } else if (m.role === 'assistant') {
      const sentences = clean.split(/[。！？\n]/).map((s) => s.trim()).filter((s) => s.length > 8)
      if (sentences[0]) keyFacts.push(sentences[0].slice(0, 140) + (sentences[0].length > 140 ? '…' : ''))
      if (sentences[1] && /(建议|决定|方案|配置|采用|推荐|结论|确定|不要|改为)/.test(sentences[1])) {
        decisions.push(sentences[1].slice(0, 120))
      }
    }
  }

  const lines: string[] = ['【上下文自动压缩检查点 (Context Checkpoint)】']
  if (previousSummary.trim()) {
    lines.push('• 早期摘要延续：' + previousSummary.replace(/\s+/g, ' ').slice(0, 260))
  }
  if (userGoals.length) lines.push('• 核心问题与诉求：\n  - ' + userGoals.slice(-4).join('\n  - '))
  if (keyFacts.length) lines.push('• 已确认事实与检索结论：\n  - ' + keyFacts.slice(-5).join('\n  - '))
  if (decisions.length) lines.push('• 已确认方案与参数：\n  - ' + decisions.slice(-3).join('\n  - '))
  return lines.join('\n')
}

/**
 * Compacts older conversation turns while:
 * 1. NEVER splitting or evicting an unfinished ReAct tool-call chain
 * 2. Archiving raw compacted messages into `wai_message_archives` for audit & recall
 * 3. Preserving Pinned Facts intact outside the compaction window
 */
export async function compactConversation(params: {
  messages: CompactableMessage[]
  previousSummary?: string
  keepRecent?: number
  sessionId?: string
  ownerUserId?: string
}): Promise<CompactionResult> {
  const policy = await repo.getContextPolicy()
  const keepRecent = Math.max(2, params.keepRecent ?? policy.keepRecentMessages ?? 4)
  const previousSummary = params.previousSummary || ''
  const all = params.messages || []

  const tokensBefore =
    tokenManager.countScaled(previousSummary) +
    all.reduce((acc, m) => acc + estimateMessageTokens(m, true), 0)

  // Protect any trailing unfinished tool-call chain from being split
  let splitIdx = Math.max(0, all.length - keepRecent)
  while (splitIdx > 0 && (all[splitIdx]?.role === 'tool' || all[splitIdx - 1]?.hasPendingToolCall)) {
    splitIdx--
  }

  if (splitIdx <= 0) {
    const pruned = all.map((m, i) => (i < all.length - 1 ? { ...m, thinking: undefined } : m))
    const tokensAfter =
      tokenManager.countScaled(previousSummary) +
      pruned.reduce((acc, m) => acc + estimateMessageTokens(m, false), 0)
    return {
      summary: previousSummary,
      keptMessages: pruned,
      archivedCount: 0,
      compactedCount: 0,
      tokensBefore,
      tokensAfter,
      savedTokens: Math.max(0, tokensBefore - tokensAfter),
      method: 'micro_and_extractive',
    }
  }

  const older = all.slice(0, splitIdx)
  const keptMessages = all.slice(splitIdx).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    hasPendingToolCall: m.hasPendingToolCall,
    createdAt: m.createdAt,
  }))

  let summary = ''
  let method: CompactionResult['method'] = 'micro_and_extractive'

  const runningChat = await llamaManager.findRunningByRole('chat')
  if (runningChat) {
    try {
      const baseUrl = llamaManager.getBaseUrl(runningChat)
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (runningChat.apiKey) headers['Authorization'] = `Bearer ${runningChat.apiKey}`

      const transcript = older
        .map((m) => `[${m.role === 'user' ? '用户' : '助手'}]: ${m.content.slice(0, 1200)}`)
        .join('\n')

      const prompt = [
        '请将以下历史对话压缩为结构化「上下文交接摘要」，用于后续多轮延续，禁止编造信息。',
        '严格包含 4 个小节，总字数控制在 350 字以内：1.核心目标 2.已确认事实与引用结论 3.关键决策 4.待跟进事项。',
        previousSummary ? `\n【已有早期摘要】:\n${previousSummary}` : '',
        `\n【待压缩历史对话】:\n${transcript}`,
      ].join('\n')

      const cleaned = await circuitBreakers.execute(`llama:${runningChat.id}`, async () => {
        const res = await fetch(`${baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: 'local-gguf',
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.2,
            max_tokens: 512,
            chat_template_kwargs: { enable_thinking: false },
            stream: false,
          }),
          signal: AbortSignal.timeout(25000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json: any = await res.json()
        const rawReply: string = json?.choices?.[0]?.message?.content || ''
        return rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
      })
      if (cleaned.length > 20) {
        summary = cleaned
        method = 'llm_summary'
      }
    } catch {
      // fallback below
    }
  }

  if (!summary) {
    summary = buildDeterministicCheckpoint(previousSummary, older)
  }

  // Persist cold history archive if sessionId & ownerUserId provided
  let archiveId: string | undefined
  if (params.sessionId && params.ownerUserId && older.length > 0) {
    archiveId = `arch-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
    const now = new Date().toISOString()
    await repo.archiveMessagesBatch(
      {
        id: archiveId,
        sessionId: params.sessionId,
        ownerUserId: params.ownerUserId,
        batchLabel: `归档批次 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })} (${older.length} 条)`,
        messageCount: older.length,
        summaryText: summary,
        rawMessages: older.map((m) => ({
          role: m.role,
          content: m.content,
          createdAt: m.createdAt || now,
        })),
        createdAt: now,
      },
      older.map((m) => m.id).filter(Boolean) as string[],
    )
    const sess = await repo.findSessionForUser(params.sessionId, params.ownerUserId)
    if (sess) {
      await repo.upsertSession({ ...sess, compactedSummary: summary })
    }
  }

  const tokensAfter =
    tokenManager.countScaled(summary) +
    keptMessages.reduce((acc, m) => acc + estimateMessageTokens(m, false), 0)

  return {
    summary,
    keptMessages,
    archivedCount: archiveId ? older.length : 0,
    compactedCount: older.length,
    tokensBefore,
    tokensAfter,
    savedTokens: Math.max(0, tokensBefore - tokensAfter),
    archiveId,
    method,
  }
}
