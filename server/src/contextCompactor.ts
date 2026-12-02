import { llamaManager } from './llamaManager.js'
import { stateStore } from './store.js'
import type { ReasoningEffort } from './types.js'

export interface CompactableMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  thinking?: string
  ragContext?: string
}

export interface CompactionResult {
  summary: string
  keptMessages: CompactableMessage[]
  compactedCount: number
  tokensBefore: number
  tokensAfter: number
  savedTokens: number
  method: 'llm_summary' | 'micro_and_extractive'
}

/**
 * Bilingual-aware token estimator inspired by Claude / DeepSeek harness tokenizers:
 * - CJK characters average ~1.5 tokens/char (or ~0.65 chars/token in byte-level BPE)
 * - ASCII/Latin words & code average ~0.28 tokens/char (~3.6 chars/token)
 * - Punctuation/symbols & JSON syntax overhead add ~0.5 tokens/char
 * - Every chat message incurs ~4 formatting tokens (<|im_start|>role\n...<|im_end|>)
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  let ascii = 0
  let other = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++
    } else if (code <= 0x7f) {
      ascii++
    } else {
      other++
    }
  }
  return Math.ceil(cjk * 1.45 + ascii * 0.28 + other * 0.9)
}

export function getThinkingBudgetTokens(enabled: boolean, effort: ReasoningEffort): number {
  if (!enabled || effort === 'none') return 0
  switch (effort) {
    case 'minimal': return 512
    case 'low': return 1536
    case 'medium': return 4096
    case 'high': return 8192
    case 'max': return 16384
    case 'auto':
    default:
      return 3072
  }
}

export function estimateMessageTokens(m: CompactableMessage, includeThinking = false): number {
  let total = 6 + estimateTokens(m.content)
  if (m.ragContext) total += estimateTokens(m.ragContext)
  if (includeThinking && m.thinking) total += estimateTokens(m.thinking)
  return total
}

/**
 * Deterministic structured checkpoint builder (used as fast fallback when no LLM is running
 * or when micro-compaction alone is needed).
 */
function buildDeterministicCheckpoint(
  previousSummary: string,
  olderMessages: CompactableMessage[],
): string {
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
      if (sentences[0]) {
        keyFacts.push(sentences[0].slice(0, 140) + (sentences[0].length > 140 ? '…' : ''))
      }
      if (sentences[1] && /(建议|决定|方案|配置|采用|推荐|结论)/.test(sentences[1])) {
        decisions.push(sentences[1].slice(0, 120))
      }
    }
  }

  const lines: string[] = ['【上下文自动压缩检查点 (Context Checkpoint)】']
  if (previousSummary.trim()) {
    lines.push('• 早期摘要延续：' + previousSummary.replace(/\s+/g, ' ').slice(0, 260))
  }
  if (userGoals.length) {
    lines.push('• 核心问题与诉求：\n  - ' + userGoals.slice(-4).join('\n  - '))
  }
  if (keyFacts.length) {
    lines.push('• 已确认事实与检索结论：\n  - ' + keyFacts.slice(-5).join('\n  - '))
  }
  if (decisions.length) {
    lines.push('• 已确认方案与参数：\n  - ' + decisions.slice(-3).join('\n  - '))
  }
  return lines.join('\n')
}

/**
 * Two-stage Claude / DeepSeek Harness Context Compactor:
 * 1. Micro-compaction: strips historical `<think>` traces & bulky raw RAG chunks from older turns
 * 2. Structured Rolling Summary: keeps the latest `keepRecent` messages verbatim, summarizes earlier turns
 *    via local running llama.cpp instance if available, otherwise deterministic extractive checkpoint.
 */
export async function compactConversation(params: {
  messages: CompactableMessage[]
  previousSummary?: string
  keepRecent?: number
}): Promise<CompactionResult> {
  const keepRecent = Math.max(2, params.keepRecent ?? stateStore.get().contextPolicy.keepRecentMessages ?? 4)
  const previousSummary = params.previousSummary || ''
  const all = params.messages || []

  const tokensBefore =
    estimateTokens(previousSummary) +
    all.reduce((acc, m) => acc + estimateMessageTokens(m, true), 0)

  if (all.length <= keepRecent) {
    // Only apply micro-compaction (prune thinking traces & raw RAG text from older turns)
    const pruned = all.map((m, i) =>
      i < all.length - 1 ? { role: m.role, content: m.content } : m,
    )
    const tokensAfter =
      estimateTokens(previousSummary) +
      pruned.reduce((acc, m) => acc + estimateMessageTokens(m, false), 0)
    return {
      summary: previousSummary,
      keptMessages: pruned,
      compactedCount: 0,
      tokensBefore,
      tokensAfter,
      savedTokens: Math.max(0, tokensBefore - tokensAfter),
      method: 'micro_and_extractive',
    }
  }

  const older = all.slice(0, all.length - keepRecent)
  // Keep recent messages verbatim (still drop bulky raw thinking from older assistant turns)
  const keptMessages = all.slice(all.length - keepRecent).map((m) => ({
    role: m.role,
    content: m.content,
  }))

  // Try LLM-powered structured compaction via any running llama.cpp chat instance
  let summary = ''
  let method: CompactionResult['method'] = 'micro_and_extractive'

  const runningChat = stateStore
    .get()
    .llamaInstances.find((x) => x.role === 'chat' && llamaManager.getRuntime(x).status === 'running')

  if (runningChat) {
    try {
      const baseUrl = llamaManager.getBaseUrl(runningChat)
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (runningChat.apiKey) headers['Authorization'] = `Bearer ${runningChat.apiKey}`

      const transcript = older
        .map((m) => `[${m.role === 'user' ? '用户' : '助手'}]: ${m.content.slice(0, 1200)}`)
        .join('\n')

      const prompt = [
        '请将以下历史对话压缩为结构化「上下文交接摘要」，用于后续多轮推理延续，禁止编造信息。',
        '必须严格包含 4 个小节，总字数控制在 350 字以内：',
        '1. 核心目标与约束',
        '2. 已确认事实与文档结论',
        '3. 已做决策与关键参数',
        '4. 待继续跟进事项',
        previousSummary ? `\n【已有早期摘要】:\n${previousSummary}` : '',
        `\n【待压缩历史对话】:\n${transcript}`,
      ].join('\n')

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
      if (res.ok) {
        const json: any = await res.json()
        const rawReply: string = json?.choices?.[0]?.message?.content || ''
        const cleaned = rawReply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
        if (cleaned.length > 20) {
          summary = cleaned
          method = 'llm_summary'
        }
      }
    } catch {
      // fall back to deterministic checkpoint
    }
  }

  if (!summary) {
    summary = buildDeterministicCheckpoint(previousSummary, older)
  }

  const tokensAfter =
    estimateTokens(summary) +
    keptMessages.reduce((acc, m) => acc + estimateMessageTokens(m, false), 0)

  return {
    summary,
    keptMessages,
    compactedCount: older.length,
    tokensBefore,
    tokensAfter,
    savedTokens: Math.max(0, tokensBefore - tokensAfter),
    method,
  }
}
