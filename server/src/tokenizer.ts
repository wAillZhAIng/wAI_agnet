import { encode } from 'gpt-tokenizer'
import type { ReasoningEffort } from './types.js'

const MIN_SCALE = 0.5
const MAX_SCALE = 1.6

interface CalibrationBucket {
  scale: number
  samplesActual: number
  samplesEstimated: number
  sampleCount: number
}

/**
 * Per-Model / Per-Provider Isolated Token Counter:
 * 1. Exact llama-server `POST /tokenize` when an active local GGUF engine is reachable
 * 2. Real cl100k_base BPE tokenizer (`gpt-tokenizer`) as fast local baseline
 * 3. Per-model online usage calibration (`scale`) learned independently per modelKey
 *    (NEVER mixes calibration ratios across different tokenizers/providers!)
 */
class TokenManager {
  private buckets = new Map<string, CalibrationBucket>()

  private normalizeKey(modelKey?: string): string {
    return (modelKey || 'default').trim().toLowerCase()
  }

  getScale(modelKey?: string): number {
    const b = this.buckets.get(this.normalizeKey(modelKey))
    return Number((b?.scale ?? 1.0).toFixed(3))
  }

  getPrecision(modelKey?: string): 'bpe_calibrated' | 'bpe_estimated' {
    const b = this.buckets.get(this.normalizeKey(modelKey))
    return b && b.sampleCount > 0 ? 'bpe_calibrated' : 'bpe_estimated'
  }

  countBpeRaw(text: string): number {
    if (!text) return 0
    return encode(text).length
  }

  countScaled(text: string, modelKey?: string): number {
    if (!text) return 0
    const scale = this.getScale(modelKey)
    return Math.ceil(this.countBpeRaw(text) * scale)
  }

  recordCalibrationSample(estimatedPromptTokens: number, actualPromptTokens: number, modelKey = 'default') {
    if (estimatedPromptTokens < 64 || actualPromptTokens <= 0) return
    const ratio = actualPromptTokens / estimatedPromptTokens
    if (ratio < 0.3 || ratio > 3.0) return
    const key = this.normalizeKey(modelKey)
    const cur = this.buckets.get(key) || { scale: 1.0, samplesActual: 0, samplesEstimated: 0, sampleCount: 0 }
    cur.samplesEstimated += estimatedPromptTokens
    cur.samplesActual += actualPromptTokens
    cur.sampleCount++
    if (cur.samplesEstimated >= 128) {
      const learned = cur.samplesActual / cur.samplesEstimated
      cur.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, learned))
    }
    this.buckets.set(key, cur)
  }

  snapshots(): Record<string, { scale: number; sampleCount: number; precision: string }> {
    const out: Record<string, { scale: number; sampleCount: number; precision: string }> = {}
    for (const [k, b] of this.buckets.entries()) {
      out[k] = {
        scale: Number(b.scale.toFixed(3)),
        sampleCount: b.sampleCount,
        precision: b.sampleCount > 0 ? 'bpe_calibrated' : 'bpe_estimated',
      }
    }
    return out
  }

  async countExactViaLlama(
    baseUrl: string,
    text: string,
    apiKey?: string,
    modelKey?: string,
  ): Promise<{ tokens: number; method: 'llama_tokenize' | 'bpe_calibrated' | 'bpe_estimated' }> {
    if (!text) return { tokens: 0, method: this.getPrecision(modelKey) }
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
      // fall back to per-model calibrated BPE
    }
    return { tokens: this.countScaled(text, modelKey), method: this.getPrecision(modelKey) }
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
