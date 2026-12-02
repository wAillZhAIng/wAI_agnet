import type { ReasoningEffort } from '@/api/wai'

export interface ContextBreakdown {
  systemTokens: number
  memoryTokens: number
  compactedSummaryTokens: number
  ragTokens: number
  historyTokens: number
  draftTokens: number
  outputReserveTokens: number
  thinkingReserveTokens: number
  usedInputTokens: number
  effectiveInputLimit: number
  totalContextWindow: number
  usageRatio: number
  percentDisplay: number
  status: 'healthy' | 'warning' | 'critical'
}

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

export function thinkingReserveForEffort(effort: ReasoningEffort): number {
  switch (effort) {
    case 'none': return 0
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

export function formatTokenCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 1 : 2)}K`
  return String(n)
}

export function computeContextBreakdown(params: {
  totalContextWindow: number
  parallelSlots?: number
  systemPrompt: string
  memoryTexts: string[]
  compactedSummary: string
  messages: Array<{ role: string; text: string; thinking?: string; citations?: Array<{ snippet: string; title: string }> }>
  draftText: string
  outputReserveTokens: number
  reasoningEffort: ReasoningEffort
  autoCompactThreshold: number
}): ContextBreakdown {
  const slots = Math.max(1, params.parallelSlots || 1)
  const perSlotWindow = Math.max(2048, Math.floor((params.totalContextWindow || 32768) / slots))
  const outputReserveTokens = Math.min(Math.floor(perSlotWindow * 0.25), params.outputReserveTokens || 2048)
  const rawThinkingReserve = thinkingReserveForEffort(params.reasoningEffort)
  const thinkingReserveTokens = Math.min(Math.floor(perSlotWindow * 0.35), rawThinkingReserve)

  const effectiveInputLimit = Math.max(1024, perSlotWindow - outputReserveTokens - thinkingReserveTokens)

  const systemTokens = 32 + estimateTokens(params.systemPrompt)
  const memoryTokens = params.memoryTexts.length
    ? 24 + params.memoryTexts.reduce((acc, s) => acc + 6 + estimateTokens(s), 0)
    : 0
  const compactedSummaryTokens = params.compactedSummary ? 20 + estimateTokens(params.compactedSummary) : 0

  let historyTokens = 0
  let ragTokens = 0
  for (const m of params.messages) {
    historyTokens += 6 + estimateTokens(m.text)
    if (m.citations?.length) {
      for (const c of m.citations) {
        ragTokens += 10 + estimateTokens(c.title) + estimateTokens(c.snippet)
      }
    }
  }

  const draftTokens = params.draftText ? 6 + estimateTokens(params.draftText) : 0
  const usedInputTokens =
    systemTokens + memoryTokens + compactedSummaryTokens + ragTokens + historyTokens + draftTokens

  const usageRatio = usedInputTokens / effectiveInputLimit
  const percentDisplay = Math.min(100, Math.round(usageRatio * 1000) / 10)
  const status: ContextBreakdown['status'] =
    usageRatio >= params.autoCompactThreshold
      ? 'critical'
      : usageRatio >= params.autoCompactThreshold * 0.78
        ? 'warning'
        : 'healthy'

  return {
    systemTokens,
    memoryTokens,
    compactedSummaryTokens,
    ragTokens,
    historyTokens,
    draftTokens,
    outputReserveTokens,
    thinkingReserveTokens,
    usedInputTokens,
    effectiveInputLimit,
    totalContextWindow: perSlotWindow,
    usageRatio,
    percentDisplay,
    status,
  }
}
