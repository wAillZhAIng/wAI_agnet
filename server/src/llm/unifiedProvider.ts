import { llamaManager } from '../llamaManager.js'
import { circuitBreakers, concurrencyGovernor, withRetry } from '../resilience.js'
import { securityPolicy } from '../security/policyEngine.js'
import { repo } from '../store.js'
import { tokenManager } from '../tokenizer.js'
import type { ModelCapabilities, ModelConfigRecord, ReasoningEffort } from '../types.js'

export interface LlmToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface LlmToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  rawArguments: string
}

export type LlmMessageContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>
  | null

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: LlmMessageContent
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

export interface LlmInvokeResult {
  content: string
  thinking: string
  toolCalls: LlmToolCall[]
  finishReason: string
  /** Real TTFT measured ONLY on true streaming first valid token; null on non-streaming calls! */
  ttftMs: number | null
  totalMs: number
  prefillMs?: number
  decodeTokPerSec?: number
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  /** Strictly engine-reported cache hit rate (never fabricated from prefix hash!) */
  cacheHitRate: number | null
  cacheSource: string
}

function normalizeEndpoint(endpoint: string): string {
  return endpoint.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
}

export async function resolvePrimaryModel(primaryModelId?: string): Promise<{
  model?: ModelConfigRecord
  endpoint?: string
  apiKey: string
  modelName: string
  isExternal: boolean
  isLocalLlama: boolean
  ctxSize: number
  parallelSlots: number
  supportsVision: boolean
}> {
  if (primaryModelId) {
    const m = await repo.findModel(primaryModelId, true)
    if (m) {
      if (m.source === 'llama.cpp') {
        const inst = (await repo.getLlamaInstances()).find(
          (i) => i.registeredModelId === m.id || i.name === m.name,
        )
        const running = inst ? await llamaManager.probeInstance(inst.id).catch(() => null) : null
        if (inst && running?.status === 'running') {
          return {
            model: m,
            endpoint: `${llamaManager.getBaseUrl(inst)}/v1`,
            apiKey: inst.apiKey || m.apiKey || '',
            modelName: m.modelId || m.name,
            isExternal: false,
            isLocalLlama: true,
            ctxSize: inst.ctxSize || m.ctxSize || 32768,
            parallelSlots: Math.max(1, running.totalSlots || inst.parallelSlots || 1),
            supportsVision: Boolean(m.capabilities?.vision || m.type === 'VLM' || inst.mmprojPath),
          }
        }
      }
      return {
        model: m,
        endpoint: m.endpoint ? normalizeEndpoint(m.endpoint) : undefined,
        apiKey: m.apiKey || '',
        modelName: m.modelId || m.name,
        isExternal: m.isExternal,
        isLocalLlama: m.source === 'llama.cpp',
        ctxSize: m.ctxSize || 32768,
        parallelSlots: 1,
        supportsVision: Boolean(m.capabilities?.vision || m.type === 'VLM'),
      }
    }
  }

  const runningLlama = await llamaManager.findRunningByRole('chat')
  if (runningLlama) {
    const rt = await llamaManager.probeInstance(runningLlama.id).catch(() => null)
    return {
      endpoint: `${llamaManager.getBaseUrl(runningLlama)}/v1`,
      apiKey: runningLlama.apiKey || '',
      modelName: runningLlama.name,
      isExternal: false,
      isLocalLlama: true,
      ctxSize: runningLlama.ctxSize || 32768,
      parallelSlots: Math.max(1, rt?.totalSlots || runningLlama.parallelSlots || 1),
      supportsVision: Boolean(runningLlama.mmprojPath),
    }
  }

  const all = await repo.listModels(true)
  const fallback =
    all.find((m) => (m.type === 'Chat' || m.type === 'VLM') && m.isDefault) ||
    all.find((m) => m.type === 'Chat' || m.type === 'VLM')
  if (fallback) {
    return {
      model: fallback,
      endpoint: fallback.endpoint ? normalizeEndpoint(fallback.endpoint) : undefined,
      apiKey: fallback.apiKey || '',
      modelName: fallback.modelId || fallback.name,
      isExternal: fallback.isExternal,
      isLocalLlama: fallback.source === 'llama.cpp',
      ctxSize: fallback.ctxSize || 32768,
      parallelSlots: 1,
      supportsVision: Boolean(fallback.capabilities?.vision || fallback.type === 'VLM'),
    }
  }

  return {
    apiKey: '',
    modelName: 'none',
    isExternal: false,
    isLocalLlama: false,
    ctxSize: 32768,
    parallelSlots: 1,
    supportsVision: false,
  }
}

export async function fetchAvailableRemoteModels(endpoint: string, apiKey?: string, isSuperAdmin = false): Promise<string[]> {
  const check = await securityPolicy.validateEndpointDestination(endpoint, { isSuperAdmin })
  if (!check.allowed) throw new Error(check.reason || '模型地址被安全策略拦截')

  const base = normalizeEndpoint(endpoint)
  const headers: Record<string, string> = {}
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
  const res = await fetch(`${base}/models`, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`拉取模型列表失败 (HTTP ${res.status})`)
  const data: any = await res.json()
  return (data?.data || []).map((m: any) => String(m.id || m.name)).filter(Boolean)
}

/**
 * Real capability prober: tests live connection, Chat, Function Calling (strictly requiring real `tool_calls`),
 * and Structured Output. Never blindly trusts unverified user declarations.
 */
export async function probeModelCapabilities(modelId: string): Promise<ModelCapabilities> {
  const model = await repo.findModel(modelId, true)
  if (!model) throw new Error('模型不存在')

  const base = normalizeEndpoint(model.endpoint)
  const destCheck = await securityPolicy.validateEndpointDestination(base, { isSuperAdmin: true, allowUnapprovedPrivateIp: true })
  const caps: ModelCapabilities = {
    chat: false,
    functionCalling: false,
    structuredOutput: false,
    thinking: false,
    vision: model.type === 'VLM',
    contextWindow: model.ctxSize || 32768,
    verified: true,
    online: false,
    probedAt: new Date().toISOString(),
  }

  if (!destCheck.allowed) {
    caps.error = destCheck.reason || '模型地址被出境策略拦截'
    await repo.upsertModel({ ...model, capabilities: caps })
    return caps
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (model.apiKey) headers['Authorization'] = `Bearer ${model.apiKey}`

  if (model.type === 'Embedding' || model.type === 'Rerank') {
    try {
      const t0 = Date.now()
      const probePath = model.type === 'Embedding' ? '/embeddings' : '/reranking'
      const body =
        model.type === 'Embedding'
          ? { model: model.modelId || model.name, input: ['ping'] }
          : { model: model.modelId || model.name, query: 'ping', documents: ['ping'], top_n: 1 }
      const r = await fetch(`${base}${probePath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      caps.online = r.ok
      caps.ttftMs = Date.now() - t0
      if (!r.ok) caps.error = `HTTP ${r.status}`
    } catch (err: any) {
      caps.online = false
      caps.error = err?.message || '连接失败'
    }
    await repo.upsertModel({ ...model, capabilities: caps })
    return caps
  }

  // 1. Chat probe
  try {
    const t0 = Date.now()
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.modelId || model.name,
        messages: [{ role: 'user', content: 'Reply OK' }],
        max_tokens: 16,
        temperature: 0,
        stream: false,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    caps.ttftMs = Date.now() - t0
    if (!r.ok) {
      caps.error = `Chat 探测失败 (HTTP ${r.status})`
      await repo.upsertModel({ ...model, capabilities: caps })
      return caps
    }
    const json: any = await r.json()
    caps.online = true
    caps.chat = Boolean(json?.choices?.length)
    const msg = json?.choices?.[0]?.message || {}
    if (msg.reasoning_content || msg.reasoning || /<think>/i.test(String(msg.content || ''))) {
      caps.thinking = true
    } else if (/qwen3|deepseek-r1|qwq|o1|o3|claude|gemini/i.test(model.modelId || model.name)) {
      caps.thinking = true
    }
  } catch (err: any) {
    caps.online = false
    caps.error = err?.name === 'TimeoutError' ? '连接超时' : String(err?.message || '无法连接')
    await repo.upsertModel({ ...model, capabilities: caps })
    return caps
  }

  // 2. Real Function Calling probe (strictly requires non-empty `tool_calls`)
  try {
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.modelId || model.name,
        messages: [{ role: 'user', content: 'Call the ping tool with value="ok".' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'ping',
              description: 'Health check ping tool',
              parameters: {
                type: 'object',
                properties: { value: { type: 'string' } },
                required: ['value'],
              },
            },
          },
        ],
        tool_choice: 'auto',
        max_tokens: 64,
        temperature: 0,
        stream: false,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    if (r.ok) {
      const json: any = await r.json()
      const msg = json?.choices?.[0]?.message || {}
      caps.functionCalling = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0
    }
  } catch {
    caps.functionCalling = false
  }

  // 3. Structured Output probe
  try {
    const r = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model.modelId || model.name,
        messages: [{ role: 'user', content: 'Return JSON {"ok":true}' }],
        response_format: { type: 'json_object' },
        max_tokens: 32,
        temperature: 0,
        stream: false,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (r.ok) {
      const json: any = await r.json()
      const txt = String(json?.choices?.[0]?.message?.content || '')
      JSON.parse(txt)
      caps.structuredOutput = true
    }
  } catch {
    caps.structuredOutput = false
  }

  await repo.upsertModel({ ...model, capabilities: caps })
  return caps
}

function extractCacheMetrics(json: any): {
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  cacheHitRate: number | null
  cacheSource: string
  prefillMs?: number
  decodeTokPerSec?: number
} {
  const promptTokens =
    typeof json?.usage?.prompt_tokens === 'number'
      ? json.usage.prompt_tokens
      : typeof json?.timings?.prompt_n === 'number'
        ? json.timings.prompt_n + (Number(json?.timings?.cache_n) || 0)
        : undefined
  const completionTokens =
    typeof json?.usage?.completion_tokens === 'number'
      ? json.usage.completion_tokens
      : typeof json?.timings?.predicted_n === 'number'
        ? json.timings.predicted_n
        : undefined

  const prefillMs = typeof json?.timings?.prompt_ms === 'number' ? Number(json.timings.prompt_ms.toFixed(1)) : undefined
  const decodeTokPerSec =
    typeof json?.timings?.predicted_per_second === 'number'
      ? Number(json.timings.predicted_per_second.toFixed(2))
      : undefined

  const openaiCached = json?.usage?.prompt_tokens_details?.cached_tokens
  const anthropicCached = json?.usage?.cache_read_input_tokens
  const llamaCached = json?.timings?.cache_n

  let cachedTokens: number | undefined
  let cacheSource = 'not_reported'

  if (typeof openaiCached === 'number') {
    cachedTokens = openaiCached
    cacheSource = 'provider.cached_tokens'
  } else if (typeof anthropicCached === 'number') {
    cachedTokens = anthropicCached
    cacheSource = 'provider.cache_read_input_tokens'
  } else if (typeof llamaCached === 'number') {
    cachedTokens = llamaCached
    cacheSource = 'llama.timings.cache_n'
  }

  const cacheHitRate =
    cachedTokens !== undefined && promptTokens && promptTokens > 0
      ? Number(Math.min(1, cachedTokens / promptTokens).toFixed(4))
      : null

  return { promptTokens, completionTokens, cachedTokens, cacheHitRate, cacheSource, prefillMs, decodeTokPerSec }
}

function parseSafeJsonArgs(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : { value: parsed }
  } catch {
    return { _raw: raw }
  }
}

/**
 * Unified single-model LLM invocation with:
 * - Data Egress destination verification
 * - Per-model Concurrency Governance (isolated from background jobs) + Circuit Breaker + AbortSignal
 * - Stream-ONLY real TTFT (non-streaming returns `ttftMs: null`!)
 * - Real engine-reported Prompt Cache metrics & per-model tokenizer calibration
 */
export async function invokeUnifiedLlm(params: {
  endpoint: string
  apiKey?: string
  modelName: string
  isLocalLlama?: boolean
  serviceKey: string
  messages: LlmMessage[]
  tools?: LlmToolDefinition[]
  reasoningEffort?: ReasoningEffort
  temperature?: number
  maxTokens?: number
  stream?: boolean
  estimatedPromptTokens?: number
  signal?: AbortSignal
  onToken?: (delta: string) => void
  onThinking?: (delta: string) => void
}): Promise<LlmInvokeResult> {
  const base = normalizeEndpoint(params.endpoint)
  const destCheck = await securityPolicy.validateEndpointDestination(base, {
    isSuperAdmin: true,
    allowUnapprovedPrivateIp: true,
  })
  if (!destCheck.allowed) {
    throw new Error(destCheck.reason || '模型接口地址被安全出境策略拦截')
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (params.apiKey) headers['Authorization'] = `Bearer ${params.apiKey}`

  const body: Record<string, unknown> = {
    model: params.modelName,
    messages: params.messages,
    temperature: params.temperature ?? 0.4,
    max_tokens: params.maxTokens ?? 2048,
    stream: Boolean(params.stream),
  }

  if (params.stream) {
    body.stream_options = { include_usage: true }
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools
    body.tool_choice = 'auto'
  }
  if (params.isLocalLlama) {
    body.cache_prompt = true
    const effort = params.reasoningEffort || 'auto'
    if (effort === 'none') {
      body.chat_template_kwargs = { enable_thinking: false }
    } else if (effort !== 'auto') {
      body.chat_template_kwargs = { enable_thinking: true }
      body.reasoning_effort = effort
    }
  }

  const startedAt = Date.now()
  let streamBytesEmitted = false

  // Isolate LLM traffic by model serviceKey so background embedding/sync never blocks interactive chat
  const releaseSlot = await concurrencyGovernor.acquire(`llm:${params.serviceKey}`, 6, {
    maxQueueDepth: 24,
    timeoutMs: 20_000,
    signal: params.signal,
  })

  try {
    return await circuitBreakers.execute(params.serviceKey, () =>
      withRetry(
        async () => {
          const res = await fetch(`${base}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            redirect: 'error',
            signal: params.signal,
          })
          if (!res.ok) {
            const errTxt = await res.text().catch(() => '')
            const err: any = new Error(`模型服务返回 HTTP ${res.status}: ${errTxt.slice(0, 240)}`)
            err.status = res.status
            throw err
          }

          if (!params.stream || !res.body) {
            const json: any = await res.json()
            const totalMs = Date.now() - startedAt
            const msg = json?.choices?.[0]?.message || {}
            const finishReason = String(json?.choices?.[0]?.finish_reason || 'stop')
            let content = String(msg.content || '')
            let thinking = String(msg.reasoning_content || msg.reasoning || '')

            if (!thinking && content.includes('<think>')) {
              const m = content.match(/<think>([\s\S]*?)<\/think>/i)
              if (m) {
                thinking = m[1].trim()
                content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
              }
            }

            const toolCalls: LlmToolCall[] = Array.isArray(msg.tool_calls)
              ? msg.tool_calls.map((tc: any, idx: number) => ({
                  id: String(tc.id || `call_${Date.now()}_${idx}`),
                  name: String(tc.function?.name || ''),
                  rawArguments: String(tc.function?.arguments || '{}'),
                  arguments: parseSafeJsonArgs(String(tc.function?.arguments || '{}')),
                }))
              : []

            const metrics = extractCacheMetrics(json)
            if (params.estimatedPromptTokens && metrics.promptTokens) {
              tokenManager.recordCalibrationSample(params.estimatedPromptTokens, metrics.promptTokens, params.serviceKey)
            }

            return {
              content,
              thinking,
              toolCalls,
              finishReason,
              // Non-streaming requests MUST NOT report full response latency as TTFT!
              ttftMs: null,
              totalMs,
              ...metrics,
            }
          }

          // Real SSE Streaming parser with true first-valid-token TTFT measurement
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buf = ''
          let content = ''
          let thinking = ''
          let finishReason = 'stop'
          let ttftMs: number | null = null
          let lastUsageJson: any = {}
          const toolAcc = new Map<number, { id: string; name: string; args: string }>()

          while (true) {
            if (params.signal?.aborted) {
              await reader.cancel().catch(() => {})
              const err: any = new Error(String(params.signal.reason || '流式生成已取消'))
              err.name = 'AbortError'
              throw err
            }
            const { done, value } = await reader.read()
            if (done) break
            buf += decoder.decode(value, { stream: true })
            const lines = buf.split(/\r?\n/)
            buf = lines.pop() || ''

            for (const rawLine of lines) {
              const line = rawLine.trim()
              if (!line.startsWith('data:')) continue
              const payload = line.slice(5).trim()
              if (!payload || payload === '[DONE]') continue
              try {
                const chunk = JSON.parse(payload)
                if (chunk.usage || chunk.timings) lastUsageJson = chunk
                const choice = chunk.choices?.[0]
                if (!choice) continue
                if (choice.finish_reason) finishReason = String(choice.finish_reason)
                const delta = choice.delta || {}

                const thinkPiece = delta.reasoning_content || delta.reasoning || ''
                if (thinkPiece) {
                  if (ttftMs === null) ttftMs = Date.now() - startedAt
                  streamBytesEmitted = true
                  thinking += thinkPiece
                  params.onThinking?.(thinkPiece)
                }

                const contentPiece = delta.content || ''
                if (contentPiece) {
                  if (ttftMs === null) ttftMs = Date.now() - startedAt
                  streamBytesEmitted = true
                  content += contentPiece
                  params.onToken?.(contentPiece)
                }

                if (Array.isArray(delta.tool_calls)) {
                  if (ttftMs === null) ttftMs = Date.now() - startedAt
                  for (const tc of delta.tool_calls) {
                    const idx = Number(tc.index ?? 0)
                    const cur = toolAcc.get(idx) || { id: `call_${Date.now()}_${idx}`, name: '', args: '' }
                    if (tc.id) cur.id = String(tc.id)
                    if (tc.function?.name) cur.name += String(tc.function.name)
                    if (tc.function?.arguments) cur.args += String(tc.function.arguments)
                    toolAcc.set(idx, cur)
                  }
                }
              } catch {
                // ignore malformed SSE chunk
              }
            }
          }

          const totalMs = Date.now() - startedAt
          if (!thinking && content.includes('<think>')) {
            const m = content.match(/<think>([\s\S]*?)<\/think>/i)
            if (m) {
              thinking = m[1].trim()
              content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
            }
          }

          const toolCalls: LlmToolCall[] = Array.from(toolAcc.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([, v]) => ({
              id: v.id,
              name: v.name,
              rawArguments: v.args,
              arguments: parseSafeJsonArgs(v.args),
            }))

          const metrics = extractCacheMetrics(lastUsageJson)
          if (params.estimatedPromptTokens && metrics.promptTokens) {
            tokenManager.recordCalibrationSample(params.estimatedPromptTokens, metrics.promptTokens, params.serviceKey)
          }

          return {
            content,
            thinking,
            toolCalls,
            finishReason,
            ttftMs,
            totalMs,
            ...metrics,
          }
        },
        {
          maxAttempts: 2,
          signal: params.signal,
          // NEVER retry once streaming bytes have already been sent to the user!
          shouldRetry: (err) => !streamBytesEmitted && (err as any)?.name !== 'AbortError' && !/HTTP 40[0134]/.test(String((err as any)?.message || '')),
        },
      ),
    )
  } finally {
    releaseSlot()
  }
}
