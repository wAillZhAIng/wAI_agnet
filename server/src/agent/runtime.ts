import crypto from 'node:crypto'
import { evaluateExactTokenBudget } from '../contextCompactor.js'
import {
  invokeUnifiedLlm,
  resolvePrimaryModel,
  type LlmMessage,
  type LlmToolDefinition,
} from '../llm/unifiedProvider.js'
import { executeAuthorizedMcpTool } from '../mcp/mcpManager.js'
import { evaluateUserMemories, hybridSearchAuthorized, redactSensitiveText, type SafeRetrievedChunk } from '../ragEngine.js'
import { decryptSecret, encryptSecret, sanitizeForLog } from '../security/crypto.js'
import { discoverAndLoadSkills } from '../skills/skillLoader.js'
import { repo } from '../store.js'
import { getThinkingBudgetTokens, tokenManager } from '../tokenizer.js'
import type {
  AgentConfigRecord,
  AgentRunRecord,
  ClearanceLevel,
  ExecutionMode,
  McpToolRecord,
  QueryScopeSelection,
  ReasoningEffort,
  ToolApprovalRecord,
  WaiUserRecord,
} from '../types.js'

// Active AbortControllers keyed by runId so users can cancel any running ReAct loop cleanly
const activeRunControllers = new Map<string, AbortController>()

export function cancelActiveRun(runId: string): boolean {
  const ctrl = activeRunControllers.get(runId)
  if (!ctrl) return false
  ctrl.abort(new Error('任务已被用户主动停止'))
  activeRunControllers.delete(runId)
  return true
}

export interface AgentRunStep {
  label: string
  detail: string
  toolName?: string
  status?: 'ok' | 'waiting_approval' | 'denied' | 'error'
  durationMs?: number
  sanitizedArgs?: Record<string, unknown>
}

export interface AgentRunOutcome {
  runId: string
  sessionId: string
  status: AgentRunRecord['status']
  mode: ExecutionMode
  reply: string
  thinking: string
  model: string
  steps: AgentRunStep[]
  citations: SafeRetrievedChunk[]
  retrievalEngine: string
  rerankEngine?: string
  dlpTriggeredCount: number
  injectedMemoryCount: number
  loadedSkills: string[]
  promptPrefixFingerprint: string
  estimatedPromptTokens: number
  tokenScale: number
  ttftMs?: number
  cacheHitRate?: number | null
  cacheSource?: string
  degradedReason?: string
  pendingApproval?: Omit<ToolApprovalRecord, 'rawArgsEnc' | 'resumeStateJson'>
}

export interface RuntimeStreamCallbacks {
  onStep?: (step: AgentRunStep) => void
  onToken?: (delta: string) => void
  onThinking?: (delta: string) => void
  onApprovalRequired?: (approval: Omit<ToolApprovalRecord, 'rawArgsEnc' | 'resumeStateJson'>) => void
}

async function resolveAccessibleAgent(agentId: string | undefined, user: WaiUserRecord): Promise<AgentConfigRecord> {
  const accessible = await repo.listAgentsForUser(user)
  if (agentId) {
    const exact = accessible.find((a) => a.id === agentId && a.enabled)
    if (exact) return exact
  }
  return accessible.find((a) => a.isDefault && a.enabled) || accessible[0] || {
    id: 'agent-fallback',
    name: '通用知识助手',
    icon: '✦',
    description: '',
    systemPrompt:
      '你是 wAi 企业知识库智能助手。请严格基于授权参考资料作答，在结论后标注 [1]、[2] 来源引用；如资料未涉及请诚实说明。',
    primaryModelId: '',
    visibility: 'private',
    ownerId: user.id,
    ownerName: user.displayName,
    ownerDeptId: user.primaryDeptId,
    ragEnabled: true,
    agenticRagEnabled: true,
    kbIds: ['kb-1', 'kb-2', 'kb-3'],
    includeSharedSpace: true,
    memoryEnabled: true,
    skillIds: [],
    mcpToolIds: [],
    maxTurns: 6,
    isDefault: true,
    enabled: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

function decideExecutionMode(params: {
  requestedMode: ExecutionMode
  agent: AgentConfigRecord
  hasExplicitScope: boolean
  hasBoundTools: boolean
  supportsFunctionCalling: boolean
  query: string
}): { mode: ExecutionMode; degradedReason?: string } {
  const { requestedMode, agent, hasExplicitScope, hasBoundTools, supportsFunctionCalling, query } = params

  if (requestedMode === 'direct') return { mode: 'direct' }
  if (requestedMode === 'standard_rag') return { mode: 'standard_rag' }
  if (requestedMode === 'agentic_rag') {
    if (!supportsFunctionCalling) {
      return {
        mode: agent.ragEnabled ? 'standard_rag' : 'direct',
        degradedReason: '当前主语言模型未通过 Function Calling 校验，已自动安全降级',
      }
    }
    return { mode: 'agentic_rag' }
  }

  // Auto Router (zero extra classifier model required!)
  if (hasBoundTools && agent.agenticRagEnabled) {
    if (supportsFunctionCalling) return { mode: 'agentic_rag' }
    return {
      mode: agent.ragEnabled ? 'standard_rag' : 'direct',
      degradedReason: '当前主语言模型不支持 Function Calling，已跳过工具调用并安全降级回答',
    }
  }
  if (hasExplicitScope) return { mode: 'standard_rag' }
  if (!agent.ragEnabled) return { mode: 'direct' }

  const looksLikeChitChat =
    query.length < 18 &&
    /^(你好|您好|hi|hello|早上好|下午好|晚上好|谢谢|感谢|你是谁|帮我写|翻译)/i.test(query.trim())
  if (looksLikeChitChat) return { mode: 'direct' }

  if (agent.agenticRagEnabled && supportsFunctionCalling && /(对比|差异|交叉|全面分析|核对|汇总多份|工单|工具)/i.test(query)) {
    return { mode: 'agentic_rag' }
  }
  return { mode: 'standard_rag' }
}

/**
 * Unified Agent Runtime (One Runtime, Multiple Agents; One Agent, One Primary LLM).
 * Handles Direct Chat, Standard RAG, and multi-turn ReAct / Agentic RAG with:
 * - Hard RBAC ∩ Agent ∩ ACL ∩ Tool ∩ DLP intersection
 * - External cloud model L3/L4 egress protection (caps maxAllowedSecurityLevel = 2)
 * - Exact token budget checks, Pinned Facts, Strict Prompt Cache Prefix ordering
 * - Persistent Human-in-the-Loop Approval (NO auto-timeout rejection!)
 */
export async function executeAgentTurn(params: {
  user: WaiUserRecord
  sessionId: string
  agentId?: string
  overrideModelId?: string
  requestedMode?: ExecutionMode
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  scope?: QueryScopeSelection
  attachmentIds?: string[]
  reasoningEffort?: ReasoningEffort
  contextSummary?: string
  temperature?: number
  stream?: boolean
  callbacks?: RuntimeStreamCallbacks
}): Promise<AgentRunOutcome> {
  const {
    user,
    sessionId,
    agentId,
    overrideModelId,
    requestedMode = 'auto',
    messages,
    scope,
    attachmentIds = [],
    reasoningEffort = 'auto',
    contextSummary = '',
    temperature = 0.4,
    stream = false,
    callbacks,
  } = params

  const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  const runStartedAt = Date.now()
  const controller = new AbortController()
  activeRunControllers.set(runId, controller)
  const globalTimeout = setTimeout(() => controller.abort(new Error('全局任务执行超时 (120s)')), 120_000)

  const agent = await resolveAccessibleAgent(agentId, user)
  const primary = await resolvePrimaryModel(overrideModelId || agent.primaryModelId)
  // User Decision #3: External Cloud Models are strictly barred from retrieving L3/L4 confidential slices!
  const maxAllowedSecurityLevel: ClearanceLevel = primary.isExternal ? 2 : 4

  const incoming = messages.filter((m) => m && typeof m.content === 'string')
  const lastUser = [...incoming].reverse().find((m) => m.role === 'user')
  const queryText = lastUser?.content?.trim() || ''

  // Load bound MCP tools that are enabled
  const allMcpTools = agent.mcpToolIds.length ? await repo.listMcpTools() : []
  const boundMcpTools = allMcpTools.filter((t) => agent.mcpToolIds.includes(t.id) && t.enabled)

  // Determine whether model supports Function Calling
  const supportsFc = Boolean(
    primary.endpoint &&
      (primary.model ? primary.model.capabilities.functionCalling || !primary.model.capabilities.verified : true),
  )

  const hasExplicitScope = Boolean(
    scope &&
      ((scope.kbIds && scope.kbIds.length > 0) ||
        (scope.folderPaths && scope.folderPaths.length > 0) ||
        (scope.docIds && scope.docIds.length > 0)),
  )

  const { mode, degradedReason: routerDegraded } = decideExecutionMode({
    requestedMode,
    agent,
    hasExplicitScope,
    hasBoundTools: boundMcpTools.length > 0,
    supportsFunctionCalling: supportsFc,
    query: queryText,
  })
  let degradedReason = routerDegraded

  const steps: AgentRunStep[] = []
  const emitStep = (step: AgentRunStep) => {
    steps.push(step)
    callbacks?.onStep?.(step)
  }

  // Load user-owned attachments (strict owner_user_id check!)
  const attachments = await repo.findAttachmentsForUser(attachmentIds, user.id)

  // On-demand Skill discovery & loading
  const skillDiscovery = await discoverAndLoadSkills({ skillIds: agent.skillIds, query: queryText })
  if (skillDiscovery.loaded.length) {
    emitStep({
      label: '按需加载 Skill',
      detail: `已加载 ${skillDiscovery.loaded.map((s) => `${s.name}(v${s.version})`).join('、')}`,
      status: 'ok',
    })
  }

  // Load Pinned Facts (non-evictable) & Read-time verified Long-Term Memories
  const [pinnedFacts, memoryPolicy] = await Promise.all([
    repo.listPinnedFacts(sessionId, user.id),
    repo.getMemoryPolicy(),
  ])
  let injectedMemories: Array<{ id: string; content: string; category: string }> = []
  if (agent.memoryEnabled && memoryPolicy.enabled) {
    const memEval = await evaluateUserMemories(user, maxAllowedSecurityLevel)
    injectedMemories = [...memEval.injectable]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, memoryPolicy.maxInjectItems)
      .map((m) => ({ id: m.id, content: m.content, category: m.category }))
  }

  // STRICT STATIC PROMPT CACHE PREFIX:
  // [Static System Prompt] -> [Pinned Facts] -> [Verified Long-Term Memories] -> [Compacted Context Checkpoint]
  const staticParts: string[] = [
    agent.systemPrompt?.trim() ||
      '你是 wAi 企业知识库智能助手。请严格基于用户提供的授权参考资料作答，在结论后使用 [1]、[2] 标注来源引用；如资料未涉及请诚实说明。',
  ]
  if (pinnedFacts.length > 0) {
    staticParts.push(
      '【会话固定事实 (Pinned Facts)】\n' + pinnedFacts.map((f, i) => `${i + 1}. ${f.content}`).join('\n'),
    )
  }
  if (injectedMemories.length > 0) {
    staticParts.push(
      '【已验证长期记忆快照】\n' +
        injectedMemories.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join('\n'),
    )
  }
  if (contextSummary.trim()) {
    staticParts.push(`【历史上下文压缩检查点】\n${contextSummary.trim()}`)
  }
  const staticSystemPrefix = staticParts.join('\n\n')
  const promptPrefixFingerprint = crypto.createHash('sha256').update(staticSystemPrefix).digest('hex').slice(0, 12)

  // Effective RAG scope intersection (Agent scope ∩ User @ selection)
  const effectiveKbIds = scope?.kbIds?.length
    ? scope.kbIds
    : agent.kbIds.length
      ? agent.kbIds
      : undefined
  const effectiveIncludeShared =
    scope?.includeSharedSpace !== undefined ? scope.includeSharedSpace : agent.includeSharedSpace

  let citations: SafeRetrievedChunk[] = []
  let retrievalEngine = 'disabled'
  let rerankEngine: string | undefined
  let dlpTriggeredCount = 0

  if (mode === 'standard_rag' && queryText) {
    const rag = await hybridSearchAuthorized({
      user,
      query: queryText,
      kbIds: effectiveKbIds,
      includeSharedSpace: effectiveIncludeShared,
      scope,
      maxAllowedSecurityLevel,
      topK: 5,
    })
    citations = rag.hits
    retrievalEngine = rag.retrievalEngine
    rerankEngine = rag.rerankEngine
    dlpTriggeredCount = rag.dlpTriggeredCount
    emitStep({
      label: '知识库检索',
      detail: `命中 ${rag.hits.length} 条已授权切片`,
      durationMs: rag.latencyMs,
      status: 'ok',
    })
  }

  // Build current turn dynamic user block (Attachments + On-Demand Skills + Dynamic RAG)
  const dynamicSections: string[] = []
  if (attachments.length > 0) {
    const attText = attachments
      .map((a) => `【附件：${a.filename}】\n${redactSensitiveText(a.parsedText).text.slice(0, 8000)}`)
      .join('\n\n')
    dynamicSections.push(attText)
  }
  if (skillDiscovery.loaded.length > 0) {
    dynamicSections.push(
      skillDiscovery.loaded.map((s) => `【按需加载 Skill：${s.name}】\n${s.instruction}`).join('\n\n'),
    )
  }
  if (citations.length > 0) {
    const ragBlock = citations
      .map(
        (h, idx) =>
          `[${idx + 1}] 《${h.docName}》(${h.page}, ${h.sourceLabel}${h.dlpNotice ? `, DLP:${h.dlpNotice}` : ''})\n${h.snippet}`,
      )
      .join('\n\n')
    dynamicSections.push(`【本轮授权知识库检索片段】\n${ragBlock}`)
  }

  const finalUserContent = dynamicSections.length
    ? `${dynamicSections.join('\n\n')}\n\n【用户问题】\n${queryText}`
    : queryText

  // Exact Token Budget Verification (trims oldest prior history if over per-slot limit)
  const policy = await repo.getContextPolicy()
  let priorHistory = incoming.slice(0, -1).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
  const budget = evaluateExactTokenBudget({
    contextWindow: primary.ctxSize,
    parallelSlots: primary.parallelSlots,
    outputReserveTokens: policy.outputReserveTokens,
    thinkingBudgetTokens: getThinkingBudgetTokens(reasoningEffort),
    systemText: staticSystemPrefix,
    pinnedFactsText: pinnedFacts.map((f) => f.content).join('\n'),
    memoryText: injectedMemories.map((m) => m.content).join('\n'),
    skillsAndToolsText: skillDiscovery.loaded.map((s) => s.instruction).join('\n'),
    attachmentsText: attachments.map((a) => a.parsedText).join('\n'),
    historyMessages: priorHistory,
    currentUserText: finalUserContent,
  })
  if (budget.overflowTokens > 0 && priorHistory.length > 2) {
    priorHistory = priorHistory.slice(-2)
  }

  const runRecord: AgentRunRecord = {
    id: runId,
    sessionId,
    ownerUserId: user.id,
    agentId: agent.id,
    primaryModelId: primary.model?.id || primary.modelName,
    mode,
    status: 'running',
    turns: 0,
    toolCalls: 0,
    degradedReason,
    createdAt: new Date(runStartedAt).toISOString(),
    updatedAt: new Date(runStartedAt).toISOString(),
  }
  await repo.upsertAgentRun(runRecord)

  const llmMessages: LlmMessage[] = [
    { role: 'system', content: staticSystemPrefix },
    ...priorHistory,
    { role: 'user', content: finalUserContent },
  ]

  try {
    // Offline / No LLM Endpoint Fallback
    if (!primary.endpoint) {
      degradedReason = '未检测到可用的主语言模型服务，已安全降级为授权知识片段直出'
      if (citations.length === 0 && agent.ragEnabled && queryText) {
        const rag = await hybridSearchAuthorized({
          user,
          query: queryText,
          kbIds: effectiveKbIds,
          includeSharedSpace: effectiveIncludeShared,
          scope,
          maxAllowedSecurityLevel,
          topK: 5,
        })
        citations = rag.hits
        retrievalEngine = rag.retrievalEngine
        dlpTriggeredCount = rag.dlpTriggeredCount
      }
      const fallbackReply = citations.length
        ? `当前未连接到运行中的主语言模型（可在「设置中心 → 模型管理 / llama.cpp 引擎」启动或配置接口）。\n\n以下为已通过权限校验的相关授权资料：\n\n` +
          citations.map((h, i) => `**[${i + 1}] 《${h.docName}》**（${h.page}）\n> ${h.snippet}`).join('\n\n')
        : attachments.length
          ? `已成功解析附件（${attachments.map((a) => a.filename).join('、')}），但当前未检测到可用的主语言模型。请启动本地模型或配置 API 后继续提问。`
          : '当前未检测到可用的主语言模型，且授权知识库中暂未匹配到相关资料。请先在「设置中心」配置模型或在「知识库」导入文档。'

      runRecord.status = 'completed'
      runRecord.totalMs = Date.now() - runStartedAt
      runRecord.degradedReason = degradedReason
      await repo.upsertAgentRun(runRecord)
      return {
        runId,
        sessionId,
        status: 'completed',
        mode,
        reply: fallbackReply,
        thinking: '',
        model: primary.modelName,
        steps,
        citations,
        retrievalEngine,
        rerankEngine,
        dlpTriggeredCount,
        injectedMemoryCount: injectedMemories.length,
        loadedSkills: skillDiscovery.loaded.map((s) => s.name),
        promptPrefixFingerprint,
        estimatedPromptTokens: budget.usedInputTokens,
        tokenScale: tokenManager.getScale(),
        degradedReason,
      }
    }

    // ==================== Branch A: Direct Chat or Standard RAG (Single Unified LLM Turn) ====================
    if (mode !== 'agentic_rag') {
      runRecord.turns = 1
      const llmRes = await invokeUnifiedLlm({
        endpoint: primary.endpoint,
        apiKey: primary.apiKey,
        modelName: primary.modelName,
        isLocalLlama: primary.isLocalLlama,
        serviceKey: `model:${primary.model?.id || primary.modelName}`,
        messages: llmMessages,
        reasoningEffort,
        temperature,
        stream,
        signal: controller.signal,
        onToken: callbacks?.onToken,
        onThinking: callbacks?.onThinking,
      })

      runRecord.status = 'completed'
      runRecord.ttftMs = llmRes.ttftMs
      runRecord.totalMs = Date.now() - runStartedAt
      runRecord.promptTokens = llmRes.promptTokens
      runRecord.cachedTokens = llmRes.cachedTokens
      runRecord.cacheHitRate = llmRes.cacheHitRate
      runRecord.cacheSource = llmRes.cacheSource
      await repo.upsertAgentRun(runRecord)

      return {
        runId,
        sessionId,
        status: 'completed',
        mode,
        reply: llmRes.content || '（模型返回为空）',
        thinking: llmRes.thinking,
        model: llmRes.modelLabel,
        steps,
        citations,
        retrievalEngine,
        rerankEngine,
        dlpTriggeredCount,
        injectedMemoryCount: injectedMemories.length,
        loadedSkills: skillDiscovery.loaded.map((s) => s.name),
        promptPrefixFingerprint,
        estimatedPromptTokens: budget.usedInputTokens,
        tokenScale: tokenManager.getScale(),
        ttftMs: llmRes.ttftMs,
        cacheHitRate: llmRes.cacheHitRate,
        cacheSource: llmRes.cacheSource,
        degradedReason,
      }
    }

    // ==================== Branch B: Multi-Turn ReAct / Agentic RAG Loop (Controlled by App!) ====================
    const toolDefs: LlmToolDefinition[] = []
    if (agent.ragEnabled) {
      toolDefs.push({
        type: 'function',
        function: {
          name: 'rag_search',
          description: '在当前用户有权访问的企业知识库与跨部门共享空间中检索相关文档切片',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: '检索关键词或问题' },
              topK: { type: 'number', description: '返回条数 (1-8)' },
            },
            required: ['query'],
          },
        },
      })
    }

    const mcpToolMap = new Map<string, McpToolRecord>()
    for (const mt of boundMcpTools) {
      const safeName = `mcp__${mt.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`
      mcpToolMap.set(safeName, mt)
      toolDefs.push({
        type: 'function',
        function: {
          name: safeName,
          description: `[MCP:${mt.serverName}] ${mt.description}`,
          parameters: mt.inputSchema || { type: 'object', properties: {} },
        },
      })
    }

    return await runReActLoop({
      runRecord,
      user,
      agent,
      primary,
      llmMessages,
      toolDefs,
      mcpToolMap,
      effectiveKbIds,
      effectiveIncludeShared,
      scope,
      maxAllowedSecurityLevel,
      reasoningEffort,
      temperature,
      stream,
      controller,
      steps,
      citations,
      retrievalEngine,
      rerankEngine,
      dlpTriggeredCount,
      injectedMemoryCount: injectedMemories.length,
      loadedSkills: skillDiscovery.loaded.map((s) => s.name),
      promptPrefixFingerprint,
      estimatedPromptTokens: budget.usedInputTokens,
      degradedReason,
      callbacks,
    })
  } catch (err: any) {
    const isCancelled = controller.signal.aborted
    runRecord.status = isCancelled ? (/超时/.test(String(err?.message)) ? 'timed_out' : 'cancelled') : 'failed'
    runRecord.error = String(err?.message || err)
    runRecord.totalMs = Date.now() - runStartedAt
    await repo.upsertAgentRun(runRecord)
    throw err
  } finally {
    clearTimeout(globalTimeout)
    activeRunControllers.delete(runId)
  }
}

async function runReActLoop(ctx: {
  runRecord: AgentRunRecord
  user: WaiUserRecord
  agent: AgentConfigRecord
  primary: Awaited<ReturnType<typeof resolvePrimaryModel>>
  llmMessages: LlmMessage[]
  toolDefs: LlmToolDefinition[]
  mcpToolMap: Map<string, McpToolRecord>
  effectiveKbIds?: string[]
  effectiveIncludeShared: boolean
  scope?: QueryScopeSelection
  maxAllowedSecurityLevel: ClearanceLevel
  reasoningEffort: ReasoningEffort
  temperature: number
  stream: boolean
  controller: AbortController
  steps: AgentRunStep[]
  citations: SafeRetrievedChunk[]
  retrievalEngine: string
  rerankEngine?: string
  dlpTriggeredCount: number
  injectedMemoryCount: number
  loadedSkills: string[]
  promptPrefixFingerprint: string
  estimatedPromptTokens: number
  degradedReason?: string
  callbacks?: RuntimeStreamCallbacks
}): Promise<AgentRunOutcome> {
  const maxTurns = Math.max(2, Math.min(12, ctx.agent.maxTurns || 6))
  const maxToolCalls = 12
  const seenCalls = new Map<string, number>()
  let noProgressRounds = 0
  let totalThinking = ''
  let lastTtftMs: number | undefined
  let lastCacheHitRate: number | null = null
  let lastCacheSource = 'engine_unreported'
  let finalReply = ''

  const emitStep = (step: AgentRunStep) => {
    ctx.steps.push(step)
    ctx.callbacks?.onStep?.(step)
  }

  for (let turn = 1; turn <= maxTurns; turn++) {
    if (ctx.controller.signal.aborted) {
      throw new Error(String(ctx.controller.signal.reason || '任务已取消'))
    }
    ctx.runRecord.turns = turn

    const isFinalForcedTurn = turn === maxTurns || ctx.runRecord.toolCalls >= maxToolCalls
    let llmRes
    try {
      llmRes = await invokeUnifiedLlm({
        endpoint: ctx.primary.endpoint!,
        apiKey: ctx.primary.apiKey,
        modelName: ctx.primary.modelName,
        isLocalLlama: ctx.primary.isLocalLlama,
        serviceKey: `model:${ctx.primary.model?.id || ctx.primary.modelName}`,
        messages: ctx.llmMessages,
        tools: isFinalForcedTurn ? undefined : ctx.toolDefs,
        reasoningEffort: ctx.reasoningEffort,
        temperature: ctx.temperature,
        stream: isFinalForcedTurn ? ctx.stream : false,
        signal: ctx.controller.signal,
        onToken: isFinalForcedTurn ? ctx.callbacks?.onToken : undefined,
        onThinking: ctx.callbacks?.onThinking,
      })
    } catch (err: any) {
      // Graceful downgrade if upstream model rejects `tools` parameter
      if (!isFinalForcedTurn && /tool|function/i.test(String(err?.message || ''))) {
        ctx.degradedReason = '主模型暂不支持 Function Calling，已安全降级为普通检索回答'
        llmRes = await invokeUnifiedLlm({
          endpoint: ctx.primary.endpoint!,
          apiKey: ctx.primary.apiKey,
          modelName: ctx.primary.modelName,
          isLocalLlama: ctx.primary.isLocalLlama,
          serviceKey: `model:${ctx.primary.model?.id || ctx.primary.modelName}`,
          messages: ctx.llmMessages,
          reasoningEffort: ctx.reasoningEffort,
          temperature: ctx.temperature,
          stream: ctx.stream,
          signal: ctx.controller.signal,
          onToken: ctx.callbacks?.onToken,
        })
      } else {
        throw err
      }
    }

    if (lastTtftMs === undefined) lastTtftMs = llmRes.ttftMs
    if (llmRes.cacheHitRate !== null) {
      lastCacheHitRate = llmRes.cacheHitRate
      lastCacheSource = llmRes.cacheSource
    }
    if (llmRes.thinking) totalThinking += (totalThinking ? '\n' : '') + llmRes.thinking

    // No tool calls -> model has produced its final answer!
    if (!llmRes.toolCalls.length) {
      finalReply = llmRes.content || '（模型返回为空）'
      if (ctx.stream && !isFinalForcedTurn && finalReply) {
        ctx.callbacks?.onToken?.(finalReply)
      }
      break
    }

    // Append assistant message with tool_calls
    ctx.llmMessages.push({
      role: 'assistant',
      content: llmRes.content || null,
      tool_calls: llmRes.toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.rawArguments },
      })),
    })

    let addedEvidenceThisTurn = 0

    for (const tc of llmRes.toolCalls) {
      if (ctx.runRecord.toolCalls >= maxToolCalls) {
        ctx.llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: '已达到单次任务最大工具调用次数上限，请基于已有资料直接给出最终回答。',
        })
        continue
      }

      const sigKey = `${tc.name}:${JSON.stringify(tc.arguments)}`
      const repeatCount = (seenCalls.get(sigKey) || 0) + 1
      seenCalls.set(sigKey, repeatCount)
      if (repeatCount >= 2) {
        ctx.llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: '检测到重复调用相同工具与参数，请勿重复查询并直接总结回答。',
        })
        continue
      }

      ctx.runRecord.toolCalls++

      // Built-in authorized RAG search tool
      if (tc.name === 'rag_search') {
        const q = String(tc.arguments?.query || '')
        const topK = Math.min(8, Math.max(1, Number(tc.arguments?.topK) || 5))
        const rag = await hybridSearchAuthorized({
          user: ctx.user,
          query: q,
          kbIds: ctx.effectiveKbIds,
          includeSharedSpace: ctx.effectiveIncludeShared,
          scope: ctx.scope,
          maxAllowedSecurityLevel: ctx.maxAllowedSecurityLevel,
          topK,
        })
        ctx.retrievalEngine = rag.retrievalEngine
        if (rag.rerankEngine) ctx.rerankEngine = rag.rerankEngine
        ctx.dlpTriggeredCount += rag.dlpTriggeredCount
        for (const h of rag.hits) {
          if (!ctx.citations.some((c) => c.chunkId === h.chunkId)) {
            ctx.citations.push(h)
            addedEvidenceThisTurn++
          }
        }
        emitStep({
          label: '知识库检索',
          detail: `检索「${q.slice(0, 30)}」，命中 ${rag.hits.length} 条授权切片`,
          toolName: 'rag_search',
          durationMs: rag.latencyMs,
          sanitizedArgs: sanitizeForLog(tc.arguments) as Record<string, unknown>,
          status: 'ok',
        })
        const toolOut = rag.hits.length
          ? rag.hits.map((h, i) => `[${i + 1}] 《${h.docName}》(${h.page}): ${h.snippet}`).join('\n\n')
          : '在当前权限范围内未检索到相关文档内容。'
        ctx.llmMessages.push({ role: 'tool', tool_call_id: tc.id, content: toolOut })
        continue
      }

      // Bound MCP Tool
      const mcpTool = ctx.mcpToolMap.get(tc.name)
      if (!mcpTool) {
        emitStep({
          label: '权限拦截',
          detail: `未授权工具 ${tc.name} 已被拦截`,
          toolName: tc.name,
          status: 'denied',
        })
        ctx.llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `工具 ${tc.name} 未在当前智能体授权列表中，调用已拒绝。`,
        })
        continue
      }

      // User Decision #5: Persistent Human-in-the-Loop Approval (NO auto-reject timeout!)
      if (mcpTool.requireApproval || mcpTool.riskLevel !== 'read') {
        const approvalId = `appr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
        const sanitizedArgs = sanitizeForLog(tc.arguments) as Record<string, unknown>
        const approvalRecord: ToolApprovalRecord = {
          id: approvalId,
          runId: ctx.runRecord.id,
          sessionId: ctx.runRecord.sessionId,
          ownerUserId: ctx.user.id,
          agentId: ctx.agent.id,
          toolId: mcpTool.id,
          toolName: mcpTool.name,
          serverName: mcpTool.serverName,
          riskLevel: mcpTool.riskLevel,
          sanitizedArgs,
          rawArgsEnc: encryptSecret(JSON.stringify(tc.arguments)),
          resumeStateJson: JSON.stringify({
            toolCallId: tc.id,
            llmMessages: ctx.llmMessages,
            steps: ctx.steps,
            citations: ctx.citations,
            reasoningEffort: ctx.reasoningEffort,
            temperature: ctx.temperature,
            promptPrefixFingerprint: ctx.promptPrefixFingerprint,
          }),
          status: 'waiting_approval',
          createdAt: new Date().toISOString(),
        }
        await repo.insertToolApproval(approvalRecord)

        ctx.runRecord.status = 'waiting_approval'
        ctx.runRecord.ttftMs = lastTtftMs
        ctx.runRecord.totalMs = Date.now() - Date.parse(ctx.runRecord.createdAt)
        await repo.upsertAgentRun(ctx.runRecord)

        const safeApproval = {
          id: approvalRecord.id,
          runId: approvalRecord.runId,
          sessionId: approvalRecord.sessionId,
          ownerUserId: approvalRecord.ownerUserId,
          agentId: approvalRecord.agentId,
          toolId: approvalRecord.toolId,
          toolName: approvalRecord.toolName,
          serverName: approvalRecord.serverName,
          riskLevel: approvalRecord.riskLevel,
          sanitizedArgs: approvalRecord.sanitizedArgs,
          status: approvalRecord.status,
          createdAt: approvalRecord.createdAt,
        }
        emitStep({
          label: '等待人工确认',
          detail: `操作 ${mcpTool.serverName}/${mcpTool.name} 需要您的确认后才会继续执行`,
          toolName: mcpTool.name,
          sanitizedArgs,
          status: 'waiting_approval',
        })
        ctx.callbacks?.onApprovalRequired?.(safeApproval)

        return {
          runId: ctx.runRecord.id,
          sessionId: ctx.runRecord.sessionId,
          status: 'waiting_approval',
          mode: ctx.runRecord.mode,
          reply: `操作「${mcpTool.serverName} / ${mcpTool.name}」涉及高风险或数据变更，已暂停等待您的确认。`,
          thinking: totalThinking,
          model: ctx.primary.modelName,
          steps: ctx.steps,
          citations: ctx.citations,
          retrievalEngine: ctx.retrievalEngine,
          rerankEngine: ctx.rerankEngine,
          dlpTriggeredCount: ctx.dlpTriggeredCount,
          injectedMemoryCount: ctx.injectedMemoryCount,
          loadedSkills: ctx.loadedSkills,
          promptPrefixFingerprint: ctx.promptPrefixFingerprint,
          estimatedPromptTokens: ctx.estimatedPromptTokens,
          tokenScale: tokenManager.getScale(),
          ttftMs: lastTtftMs,
          cacheHitRate: lastCacheHitRate,
          cacheSource: lastCacheSource,
          degradedReason: ctx.degradedReason,
          pendingApproval: safeApproval,
        }
      }

      // Execute authorized read-only MCP tool
      try {
        const res = await executeAuthorizedMcpTool({
          tool: mcpTool,
          args: tc.arguments,
          user: ctx.user,
          signal: ctx.controller.signal,
        })
        addedEvidenceThisTurn++
        emitStep({
          label: `调用工具 ${mcpTool.name}`,
          detail: `来自 ${mcpTool.serverName}，执行完成`,
          toolName: mcpTool.name,
          durationMs: res.durationMs,
          sanitizedArgs: sanitizeForLog(tc.arguments) as Record<string, unknown>,
          status: 'ok',
        })
        ctx.llmMessages.push({ role: 'tool', tool_call_id: tc.id, content: res.text })
      } catch (err: any) {
        emitStep({
          label: `工具调用失败 ${mcpTool.name}`,
          detail: String(err?.message || err),
          toolName: mcpTool.name,
          status: 'error',
        })
        ctx.llmMessages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: `工具执行失败：${err?.message || err}。请尝试其他方法或向用户说明情况。`,
        })
      }
    }

    if (addedEvidenceThisTurn === 0) {
      noProgressRounds++
      if (noProgressRounds >= 2) {
        ctx.llmMessages.push({
          role: 'user',
          content: '连续检索未获得新增有效信息，请基于已有内容直接总结回答。',
        })
      }
    } else {
      noProgressRounds = 0
    }
  }

  ctx.runRecord.status = 'completed'
  ctx.runRecord.ttftMs = lastTtftMs
  ctx.runRecord.totalMs = Date.now() - Date.parse(ctx.runRecord.createdAt)
  ctx.runRecord.cacheHitRate = lastCacheHitRate
  ctx.runRecord.cacheSource = lastCacheSource
  ctx.runRecord.degradedReason = ctx.degradedReason
  await repo.upsertAgentRun(ctx.runRecord)

  return {
    runId: ctx.runRecord.id,
    sessionId: ctx.runRecord.sessionId,
    status: 'completed',
    mode: ctx.runRecord.mode,
    reply: finalReply || '（已完成任务执行）',
    thinking: totalThinking,
    model: ctx.primary.modelName,
    steps: ctx.steps,
    citations: ctx.citations,
    retrievalEngine: ctx.retrievalEngine,
    rerankEngine: ctx.rerankEngine,
    dlpTriggeredCount: ctx.dlpTriggeredCount,
    injectedMemoryCount: ctx.injectedMemoryCount,
    loadedSkills: ctx.loadedSkills,
    promptPrefixFingerprint: ctx.promptPrefixFingerprint,
    estimatedPromptTokens: ctx.estimatedPromptTokens,
    tokenScale: tokenManager.getScale(),
    ttftMs: lastTtftMs,
    cacheHitRate: lastCacheHitRate,
    cacheSource: lastCacheSource,
    degradedReason: ctx.degradedReason,
  }
}

/**
 * Resumes a suspended `waiting_approval` Agent Run after the user explicitly clicks Approve or Reject.
 * Never auto-rejects on timeout!
 */
export async function resolveToolApprovalAndResume(params: {
  approvalId: string
  decision: 'approved' | 'rejected'
  user: WaiUserRecord
}): Promise<AgentRunOutcome> {
  const approval = await repo.findApprovalForUser(params.approvalId, params.user.id, params.user.role === 'super_admin')
  if (!approval) {
    const err: any = new Error('审批记录不存在或无权操作')
    err.status = 404
    throw err
  }
  if (approval.status !== 'waiting_approval') {
    const err: any = new Error(`该审批已处理 (${approval.status})`)
    err.status = 409
    throw err
  }

  await repo.resolveApprovalStatus(approval.id, params.decision, params.user.username)
  await repo.addAudit(
    params.user.id,
    params.user.displayName,
    `approval.${params.decision}`,
    `${approval.serverName}/${approval.toolName}`,
    `runId=${approval.runId} decision=${params.decision}`,
  )

  const resume = JSON.parse(approval.resumeStateJson || '{}')
  const llmMessages: LlmMessage[] = Array.isArray(resume.llmMessages) ? resume.llmMessages : []
  const steps: AgentRunStep[] = Array.isArray(resume.steps) ? resume.steps : []
  const citations: SafeRetrievedChunk[] = Array.isArray(resume.citations) ? resume.citations : []
  const agent = await resolveAccessibleAgent(approval.agentId, params.user)
  const primary = await resolvePrimaryModel(agent.primaryModelId)

  if (params.decision === 'rejected') {
    llmMessages.push({
      role: 'tool',
      tool_call_id: resume.toolCallId,
      content: `用户已拒绝执行高风险工具 ${approval.toolName}，操作已中止。请告知用户该操作未执行。`,
    })
    steps.push({
      label: `已拒绝 ${approval.toolName}`,
      detail: '用户手动拒绝执行高风险操作',
      toolName: approval.toolName,
      status: 'denied',
    })
  } else {
    const tool = await repo.findMcpTool(approval.toolId)
    const rawArgs = JSON.parse(decryptSecret(approval.rawArgsEnc) || '{}')
    if (!tool) {
      llmMessages.push({ role: 'tool', tool_call_id: resume.toolCallId, content: '工具已失效或被移除。' })
    } else {
      const execRes = await executeAuthorizedMcpTool({ tool, args: rawArgs, user: params.user })
      steps.push({
        label: `已批准并执行 ${tool.name}`,
        detail: `来自 ${tool.serverName}，执行完成`,
        toolName: tool.name,
        durationMs: execRes.durationMs,
        sanitizedArgs: approval.sanitizedArgs,
        status: 'ok',
      })
      llmMessages.push({ role: 'tool', tool_call_id: resume.toolCallId, content: execRes.text })
    }
  }

  let reply = params.decision === 'rejected' ? `已按您的要求取消执行「${approval.toolName}」。` : `已执行「${approval.toolName}」。`
  let thinking = ''
  if (primary.endpoint) {
    const llmRes = await invokeUnifiedLlm({
      endpoint: primary.endpoint,
      apiKey: primary.apiKey,
      modelName: primary.modelName,
      isLocalLlama: primary.isLocalLlama,
      serviceKey: `model:${primary.model?.id || primary.modelName}`,
      messages: llmMessages,
      reasoningEffort: resume.reasoningEffort || 'auto',
      temperature: resume.temperature ?? 0.4,
      stream: false,
    })
    reply = llmRes.content || reply
    thinking = llmRes.thinking
  }

  return {
    runId: approval.runId,
    sessionId: approval.sessionId,
    status: 'completed',
    mode: 'agentic_rag',
    reply,
    thinking,
    model: primary.modelName,
    steps,
    citations,
    retrievalEngine: 'Hybrid(MCP+RAG)',
    dlpTriggeredCount: 0,
    injectedMemoryCount: 0,
    loadedSkills: [],
    promptPrefixFingerprint: resume.promptPrefixFingerprint || '',
    estimatedPromptTokens: 0,
    tokenScale: tokenManager.getScale(),
  }
}
