import { encode } from 'gpt-tokenizer'
import type { ReasoningEffort } from './types.js'

const MIN_SCALE = 0.5
const MAX_SCALE = 1.5

/**
 * Production Token Counter with:
 * 1. Exact llama-server `POST /tokenize` when an active local GGUF engine is reachable
 * 2. Real cl100k_base BPE tokenizer (`gpt-tokenizer`) as fast local baseline
 * 3. Online usage calibration (`scale`) learned from actual LLM `usage.prompt_tokens`
 */
class TokenManager {
  private scale = 1.0
  private samplesActual = 0
  private samplesEstimated = 0

  getScale(): number {
    return Number(this.scale.toFixed(3))
  }

  countBpeRaw(text: string): number {
    if (!text) return 0
    return encode(text).length
  }

  countScaled(text: string): number {
    if (!text) return 0
    return Math.ceil(this.countBpeRaw(text) * this.scale)
  }

  recordCalibrationSample(estimatedPromptTokens: number, actualPromptTokens: number) {
    if (estimatedPromptTokens < 128 || actualPromptTokens <= 0) return
    const ratio = actualPromptTokens / estimatedPromptTokens
    if (ratio < 0.3 || ratio > 3.0) return
    this.samplesEstimated += estimatedPromptTokens
    this.samplesActual += actualPromptTokens
    if (this.samplesEstimated >= 256) {
      const learned = this.samplesActual / this.samplesEstimated
      this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, learned))
    }
  }

  async countExactViaLlama(
    baseUrl: string,
    text: string,
    apiKey?: string,
  ): Promise<{ tokens: number; method: 'llama_tokenize' | 'bpe_calibrated' }> {
    if (!text) return { tokens: 0, method: 'bpe_calibrated' }
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
      const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/tokenize`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ content: text }),
        signal: AbortSignal.timeout(2000),
      })
      if (res.ok) {
        const json: any = await res.json()
        if (Array.isArray(json?.tokens)) {
          return { tokens: json.tokens.length, method: 'llama_tokenize' }
        }
      }
    } catch {
      // fall back to calibrated BPE
    }
    return { tokens: this.countScaled(text), method: 'bpe_calibrated' }
  }
}

export const tokenManager = new TokenManager()

export function getThinkingBudgetTokens(effort: ReasoningEffort): number {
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
