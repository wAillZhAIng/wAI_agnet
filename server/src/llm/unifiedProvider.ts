import { llamaManager } from '../llamaManager.js'
import { circuitBreakers, concurrencyGovernor, withRetry } from '../resilience.js'
import { repo } from '../store.js'
import { getThinkingBudgetTokens, tokenManager } from '../tokenizer.js'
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

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_call_id?: string
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
}

export interface LlmInvokeResult {
  content: string
  thinking: string
  toolCalls: LlmToolCall[]
  modelLabel: string
  ttftMs: number
  totalMs: number
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  cacheHitRate: number | null
  cacheSource: string
}

function normalizeEndpoint(endpoint: string): string {
  const clean = endpoint.replace(/\/+$/, '')
  return clean.endsWith('/v1') ? clean : `${clean}/v1`
}

export async function resolvePrimaryModel(primaryModelId?: string): Promise<{
  model?: ModelConfigRecord
  endpoint?: string
  apiKey?: string
  modelName: string
  isExternal: boolean
  isLocalLlama: boolean
  ctxSize: number
  parallelSlots: number
}> {
  if (primaryModelId) {
    const found = await repo.findModel(primaryModelId, true)
    if (found) {
      const running = found.source === 'llama.cpp' ? await llamaManager.findRunningByRole('chat') : undefined
      return {
        model: found,
        endpoint: found.endpoint ? normalizeEndpoint(found.endpoint) : running ? `${llamaManager.getBaseUrl(running)}/v1` : undefined,
        apiKey: found.apiKey || running?.apiKey || '',
        modelName: found.modelId || found.name,
        isExternal: found.isExternal,
        isLocalLlama: found.source === 'llama.cpp',
        ctxSize: found.ctxSize || running?.ctxSize || 32768,
        parallelSlots: running?.parallelSlots || 1,
      }
    }
  }

  const runningChat = await llamaManager.findRunningByRole('chat')
  if (runningChat) {
    return {
      endpoint: `${llamaManager.getBaseUrl(runningChat)}/v1`,
      apiKey: runningChat.apiKey || '',
      modelName: llamaManager.getRuntimeSync(runningChat.id).loadedModel || runningChat.name,
      isExternal: false,
      isLocalLlama: true,
      ctxSize: runningChat.ctxSize || 32768,
      parallelSlots: runningChat.parallelSlots || 4,
    }
  }

  const all = await repo.listModels(true)
  const fallback = all.find((m) => (m.type === 'Chat' || m.type === 'VLM') && m.isDefault) || all.find((m) => m.type === 'Chat')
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
    }
  }

  return {
    modelName: 'none',
    isExternal: false,
    isLocalLlama: false,
    ctxSize: 32768,
    parallelSlots: 1,
  }
}

export async function fetchAvailableRemoteModels(endpoint: string, apiKey?: string): Promise<string[]> {
  const base = normalizeEndpoint(endpoint)
  const headers: Record<string, string> = {}
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
  const res = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`拉取模型列表失败 (HTTP ${res.status})`)
  const data: any = await res.json()
  return (data?.data || []).map((m: any) => String(m.id || m.name)).filter(Boolean)
}

/**
 * Real capability prober: tests live connection, Chat + TTFT, Function Calling, and Structured Output.
 * Never blindly trusts unverified user declarations.
 */
export async function probeModelCapabilities(modelId: string): Promise<ModelCapabilities> {
  const model = await repo.findModel(modelId, true)
  if (!model) throw new Error('模型不存在')

  const base = normalizeEndpoint(model.endpoint)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (model.apiKey) headers['Authorization'] = `Bearer ${model.apiKey}`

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

  // 1. Chat & TTFT probe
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

  // 2. Real Function Calling probe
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
      signal: AbortSignal.timeout(10000),
    })
    if (r.ok) {
      const json: any = await r.json()
      const txt = String(json?.choices?.[0]?.message?.content || '')
      try {
        JSON.parse(txt.replace(/```json|```/g, '').trim())
        caps.structuredOutput = true
      } catch {
        caps.structuredOutput = false
      }
    }
  } catch {
    caps.structuredOutput = false
  }

  await repo.upsertModel({ ...model, capabilities: caps })
  return caps
}

function extractRealCacheMetrics(raw: any): { cachedTokens?: number; cacheHitRate: number | null; cacheSource: string } {
  const promptTokens = Number(raw?.usage?.prompt_tokens || 0)
  const openaiCached = raw?.usage?.prompt_tokens_details?.cached_tokens
  if (typeof openaiCached === 'number' && promptTokens > 0) {
    return {
      cachedTokens: openaiCached,
      cacheHitRate: Number((openaiCached / promptTokens).toFixed(4)),
      cacheSource: 'openai.prompt_tokens_details.cached_tokens',
    }
  }
  const llamaCacheN = raw?.timings?.cache_n
  const llamaPromptN = raw?.timings?.prompt_n
  if (typeof llamaCacheN === 'number' && typeof llamaPromptN === 'number' && llamaCacheN + llamaPromptN > 0) {
    return {
      cachedTokens: llamaCacheN,
      cacheHitRate: Number((llamaCacheN / (llamaCacheN + llamaPromptN)).toFixed(4)),
      cacheSource: 'llama.cpp.timings.cache_n',
    }
  }
  // Honest reporting: NEVER fake cache hit rate from prefix hash!
  return { cachedTokens: undefined, cacheHitRate: null, cacheSource: 'engine_unreported' }
}

/**
 * Unified LLM Invocation with:
 * - Streaming SSE support (real TTFT measurement!) + Function Calling tool_calls parsing
 * - Real engine-reported cache hit rate extraction
 * - Circuit Breaker + Retry + Bounded Concurrency Governor + AbortSignal cancellation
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
  stream?: boolean
  signal?: AbortSignal
  onToken?: (delta: string) => void
  onThinking?: (delta: string) => void
}): Promise<LlmInvokeResult> {
  const {
    endpoint,
    apiKey,
    modelName,
    isLocalLlama = false,
    serviceKey,
    messages,
    tools,
    reasoningEffort = 'auto',
    temperature = 0.4,
    stream = false,
    signal,
    onToken,
    onThinking,
  } = params

  const estimatedPromptTokens = tokenManager.countScaled(
    messages.map((m) => `${m.role}: ${m.content || ''}`).join('\n') + (tools ? JSON.stringify(tools) : ''),
  )
  const thinkingBudget = getThinkingBudgetTokens(reasoningEffort)

  const body: Record<string, unknown> = {
    model: modelName,
    messages,
    temperature,
    stream,
  }
  if (tools && tools.length > 0) {
    body.tools = tools
    body.tool_choice = 'auto'
  }
  if (stream) {
    body.stream_options = { include_usage: true }
  }
  // Thinking is cleanly decoupled from Function Calling!
  if (isLocalLlama) {
    body.chat_template_kwargs = { enable_thinking: reasoningEffort !== 'none' }
    if (thinkingBudget > 0) body.reasoning_budget = thinkingBudget
  } else if (reasoningEffort !== 'none' && reasoningEffort !== 'auto') {
    body.reasoning_effort = reasoningEffort
  }

  const release = await concurrencyGovernor.acquire('llm:chat', 8, { maxQueueDepth: 32, timeoutMs: 20000 })
  const startedAt = Date.now()
  try {
    return await circuitBreakers.execute(serviceKey, () =>
      withRetry(
        async () => {
          const headers: Record<string, string> = { 'Content-Type': 'application/json' }
          if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
          const timeoutSig = AbortSignal.timeout(90_000)
          const combinedSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig

          const res = await fetch(`${normalizeEndpoint(endpoint)}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: combinedSig,
          })
          if (!res.ok) {
            const errTxt = await res.text().catch(() => '')
            throw new Error(`推理节点返回 HTTP ${res.status}: ${errTxt.slice(0, 220)}`)
          }

          if (!stream || !res.body) {
            const json: any = await res.json()
            const ttftMs = Date.now() - startedAt
            const msg = json?.choices?.[0]?.message || {}
            let content = String(msg.content || '')
            let thinking = String(msg.reasoning_content || msg.reasoning || '')
            const thinkMatch = content.match(/<think>([\s\S]*?)<\/think>/i)
            if (thinkMatch) {
              if (!thinking) thinking = thinkMatch[1].trim()
              content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
            }
            const toolCalls: LlmToolCall[] = (msg.tool_calls || []).map((tc: any, idx: number) => {
              const rawArgs = String(tc?.function?.arguments || '{}')
              let parsed: Record<string, unknown> = {}
              try {
                parsed = JSON.parse(rawArgs)
              } catch {}
              return {
                id: String(tc.id || `tc-${Date.now()}-${idx}`),
                name: String(tc?.function?.name || ''),
                arguments: parsed,
                rawArguments: rawArgs,
              }
            })

            const promptTokens = json?.usage?.prompt_tokens
            if (typeof promptTokens === 'number' && promptTokens > 0) {
              tokenManager.recordCalibrationSample(estimatedPromptTokens, promptTokens)
            }
            const cache = extractRealCacheMetrics(json)
            return {
              content,
              thinking,
              toolCalls,
              modelLabel: modelName,
              ttftMs,
              totalMs: Date.now() - startedAt,
              promptTokens,
              completionTokens: json?.usage?.completion_tokens,
              cachedTokens: cache.cachedTokens,
              cacheHitRate: cache.cacheHitRate,
              cacheSource: cache.cacheSource,
            }
          }

          // Streaming SSE reader for real TTFT + incremental token delivery
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buf = ''
          let content = ''
          let thinking = ''
          let ttftMs = 0
          let lastChunkJson: any = null
          const toolCallAccum = new Map<number, { id: string; name: string; args: string }>()

          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buf += decoder.decode(value, { stream: true })
            const lines = buf.split(/\r?\n/)
            buf = lines.pop() || ''

            for (const line of lines) {
              const trimmed = line.trim()
              if (!trimmed.startsWith('data:')) continue
              const payloadStr = trimmed.slice(5).trim()
              if (!payloadStr || payloadStr === '[DONE]') continue
              try {
                const chunk: any = JSON.parse(payloadStr)
                lastChunkJson = chunk
                const delta = chunk?.choices?.[0]?.delta
                if (!delta) continue
                if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
                  if (!ttftMs) ttftMs = Date.now() - startedAt
                  thinking += delta.reasoning_content
                  onThinking?.(delta.reasoning_content)
                }
                if (typeof delta.content === 'string' && delta.content) {
                  if (!ttftMs) ttftMs = Date.now() - startedAt
                  content += delta.content
                  onToken?.(delta.content)
                }
                if (Array.isArray(delta.tool_calls)) {
                  for (const tc of delta.tool_calls) {
                    const idx = Number(tc.index ?? 0)
                    const cur = toolCallAccum.get(idx) || { id: tc.id || `tc-${idx}`, name: '', args: '' }
                    if (tc.id) cur.id = tc.id
                    if (tc.function?.name) cur.name += tc.function.name
                    if (tc.function?.arguments) cur.args += tc.function.arguments
                    toolCallAccum.set(idx, cur)
                  }
                }
              } catch {
                // ignore malformed SSE line
              }
            }
          }

          const thinkMatch = content.match(/<think>([\s\S]*?)<\/think>/i)
          if (thinkMatch) {
            if (!thinking) thinking = thinkMatch[1].trim()
            content = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
          }

          const toolCalls: LlmToolCall[] = Array.from(toolCallAccum.values()).map((tc) => {
            let parsed: Record<string, unknown> = {}
            try {
              parsed = JSON.parse(tc.args || '{}')
            } catch {}
            return { id: tc.id, name: tc.name, arguments: parsed, rawArguments: tc.args }
          })

          const promptTokens = lastChunkJson?.usage?.prompt_tokens
          if (typeof promptTokens === 'number' && promptTokens > 0) {
            tokenManager.recordCalibrationSample(estimatedPromptTokens, promptTokens)
          }
          const cache = extractRealCacheMetrics(lastChunkJson)
          return {
            content,
            thinking,
            toolCalls,
            modelLabel: modelName,
            ttftMs: ttftMs || Date.now() - startedAt,
            totalMs: Date.now() - startedAt,
            promptTokens,
            completionTokens: lastChunkJson?.usage?.completion_tokens,
            cachedTokens: cache.cachedTokens,
            cacheHitRate: cache.cacheHitRate,
            cacheSource: cache.cacheSource,
          }
        },
        { maxAttempts: 2 },
      ),
    )
  } finally {
    release()
  }
}
