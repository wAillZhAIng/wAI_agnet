import { llamaManager } from './llamaManager.js'
import { circuitBreakers } from './resilience.js'
import { repo } from './store.js'
import { tokenManager } from './tokenizer.js'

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

export function estimateMessageTokens(m: CompactableMessage, includeThinking = false): number {
  let total = 6 + tokenManager.countScaled(m.content)
  if (m.ragContext) total += tokenManager.countScaled(m.ragContext)
  if (includeThinking && m.thinking) total += tokenManager.countScaled(m.thinking)
  return total
}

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

export async function compactConversation(params: {
  messages: CompactableMessage[]
  previousSummary?: string
  keepRecent?: number
}): Promise<CompactionResult> {
  const policy = await repo.getContextPolicy()
  const keepRecent = Math.max(2, params.keepRecent ?? policy.keepRecentMessages ?? 4)
  const previousSummary = params.previousSummary || ''
  const all = params.messages || []

  const tokensBefore =
    tokenManager.countScaled(previousSummary) +
    all.reduce((acc, m) => acc + estimateMessageTokens(m, true), 0)

  if (all.length <= keepRecent) {
    const pruned = all.map((m, i) => (i < all.length - 1 ? { role: m.role, content: m.content } : m))
    const tokensAfter =
      tokenManager.countScaled(previousSummary) +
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
  const keptMessages = all.slice(all.length - keepRecent).map((m) => ({
    role: m.role,
    content: m.content,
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
        '请将以下历史对话压缩为结构化「上下文交接摘要」，用于后续多轮推理延续，禁止编造信息。',
        '必须严格包含 4 个小节，总字数控制在 350 字以内：',
        '1. 核心目标与约束',
        '2. 已确认事实与文档结论',
        '3. 已做决策与关键参数',
        '4. 待继续跟进事项',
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

  const tokensAfter =
    tokenManager.countScaled(summary) +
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
