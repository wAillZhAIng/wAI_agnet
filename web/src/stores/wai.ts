import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getStoredAuthToken,
  setAuthHeadersState,
  waiApi,
  type AgentConfigRecord,
  type ContextPolicyConfig,
  type Department,
  type GgufFileInfo,
  type KnowledgeDocument,
  type LlamaInstance,
  type LongTermMemoryPolicy,
  type LongTermMemoryState,
  type McpServerRecord,
  type McpToolRecord,
  type MemoryItem,
  type MessageArchiveRecord,
  type ModelConfigRecord,
  type PendingApproval,
  type PinnedFactRecord,
  type ReasoningEffort,
  type ScopeOptionsResponse,
  type SkillRecord,
  type StorageBackendRecord,
  type UploadedAttachment,
  type WaiGeneralConfig,
  type WaiSystemStatus,
  type WaiUser,
} from '@/api/wai'

export type MainView = 'chat' | 'kb' | 'agents' | 'settings'
export type SettingsTab =
  | 'rbac'
  | 'memory'
  | 'models'
  | 'llama'
  | 'ollama'
  | 'storage'
  | 'telemetry'

export interface ChatCitation {
  idx: number
  docId?: string
  title: string
  source: string
  page: string
  snippet: string
  isCrossDeptShare?: boolean
  dlpNotice?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'compaction'
  text: string
  thinking?: string
  steps?: Array<{ label: string; detail: string; toolName?: string; status?: string; sanitizedArgs?: Record<string, unknown> }>
  citations?: ChatCitation[]
  attachments?: UploadedAttachment[]
  degradedReason?: string
  pendingApproval?: PendingApproval
  compactionMeta?: {
    compactedCount: number
    tokensBefore: number
    tokensAfter: number
    savedTokens: number
    method: 'llm_summary' | 'micro_and_extractive'
    summary: string
  }
}

export interface ChatSession {
  id: string
  agentId: string
  title: string
  updatedAt: string
  compactedSummary: string
  lastPrefixFingerprint: string
  persisted: boolean
  messages: ChatMessage[]
  pinnedFacts: PinnedFactRecord[]
  archives: MessageArchiveRecord[]
}

export interface WaiKbItem {
  id: string
  name: string
  type: string
  desc: string
  ownerDeptId?: string
  createdBy?: string
  createdAt?: string
}

export const useWaiStore = defineStore('wai', () => {
  // Auth & Perspective State
  const authReady = ref(false)
  const authenticated = ref(false)
  const realUser = ref<WaiUser | null>(null)
  const effectiveUser = ref<WaiUser | null>(null)
  const isImpersonating = ref(false)
  const switchableUsers = ref<WaiUser[]>([])

  // RBAC, Knowledge, Shared Space & @ Scope Options
  const departments = ref<Department[]>([])
  const users = ref<WaiUser[]>([])
  const documents = ref<KnowledgeDocument[]>([])
  const sharedSpace = ref<{ sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }>({
    sharedWithMe: [],
    sharedByUs: [],
  })
  const scopeOptions = ref<ScopeOptionsResponse>({ sharedDocs: [], folders: [], files: [] })

  // Unified Agents, Skills, MCP & Approvals
  const agents = ref<AgentConfigRecord[]>([])
  const activeAgentId = ref<string>('agent-default')
  const skills = ref<SkillRecord[]>([])
  const mcpServers = ref<McpServerRecord[]>([])
  const mcpTools = ref<McpToolRecord[]>([])
  const pendingApprovals = ref<PendingApproval[]>([])

  // UI Navigation State (Unified 4-Module Workspace)
  const currentView = ref<MainView>('chat')
  const settingsTab = ref<SettingsTab>('rbac')
  const darkMode = ref<boolean>(localStorage.getItem('wai-theme') === 'dark')
  const toastMessage = ref<string>('')
  let toastTimer: number | undefined

  const systemStatus = ref<WaiSystemStatus>({
    ok: true,
    brandName: 'wAi',
    version: '2.1.0-unified',
    dbDialect: 'sqlite',
    dbLabel: 'SQLite (WAL)',
    llamaBin: { found: false, binary: 'llama-server' },
    runningLlamaCount: 0,
    totalLlamaCount: 0,
    tokenScale: 1,
  })

  const generalConfig = ref<WaiGeneralConfig>({
    brandName: 'wAi',
    llamaServerBin: 'llama-server',
    ggufDirs: ['./models/gguf'],
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    defaultChatModelId: 'm-local-chat',
    defaultEmbeddingModelId: 'm-local-embed',
    defaultRerankModelId: 'm-local-rerank',
    defaultVlmModelId: '',
  })

  const longTermMemory = ref<LongTermMemoryState>({
    enabled: true,
    autoExtract: true,
    maxInjectItems: 12,
    blockUntrackedSensitive: true,
    activeCount: 0,
    items: [],
  })

  const contextPolicy = ref<ContextPolicyConfig>({
    autoCompactEnabled: true,
    autoCompactThreshold: 0.8,
    keepRecentMessages: 4,
    outputReserveTokens: 2048,
  })

  const reasoningEffort = ref<ReasoningEffort>(
    (localStorage.getItem('wai-reasoning-effort') as ReasoningEffort) || 'medium',
  )

  const sessions = ref<ChatSession[]>([
    {
      id: 'local-new',
      agentId: 'agent-default',
      title: '新对话',
      updatedAt: '刚刚',
      compactedSummary: '',
      lastPrefixFingerprint: '',
      persisted: false,
      messages: [],
      pinnedFacts: [],
      archives: [],
    },
  ])
  const activeSessionId = ref<string>('local-new')
  const activeSession = computed(
    () => sessions.value.find((s) => s.id === activeSessionId.value) || sessions.value[0],
  )

  const activeAgent = computed(
    () =>
      agents.value.find((a) => a.id === activeAgentId.value) ||
      agents.value.find((a) => a.isDefault) ||
      agents.value[0],
  )

  const llamaInstances = ref<LlamaInstance[]>([])
  const ggufDirsStatus = ref<Array<{ path: string; exists: boolean; fileCount: number }>>([])
  const ggufFiles = ref<GgufFileInfo[]>([])
  const ollamaStatus = ref<{ connected: boolean; baseUrl: string; models: any[]; error?: string }>({
    connected: false,
    baseUrl: 'http://127.0.0.1:11434',
    models: [],
  })

  const models = ref<ModelConfigRecord[]>([])
  const storages = ref<StorageBackendRecord[]>([])

  const kbs = ref<WaiKbItem[]>([
    { id: 'kb-1', name: '核心业务与架构文档库', type: '文档库', desc: '支持普通 Chunk 与 ACL 权限切片双模式' },
    { id: 'kb-2', name: '研发技术 Wiki', type: 'Wiki', desc: '对接 GitHub、GitLab、语雀、Confluence 与内部技术文档' },
    { id: 'kb-3', name: '公开指南与 FAQ 库', type: 'FAQ', desc: '全员公开的员工手册与高频标准问答' },
  ])

  const isSuperAdmin = computed(() => realUser.value?.role === 'super_admin')
  const runningLlamaChat = computed(() =>
    llamaInstances.value.find((i) => i.role === 'chat' && i.runtime?.status === 'running'),
  )
  const deptMap = computed(() => new Map(departments.value.map((d) => [d.id, d])))

  function deptName(deptId: string): string {
    return deptMap.value.get(deptId)?.name || deptId
  }

  function roleLabel(role?: string): string {
    switch (role) {
      case 'super_admin': return '超级管理员'
      case 'dept_admin': return '部门管理员'
      case 'contributor': return '协作者'
      default: return '只读成员'
    }
  }

  function applyTheme() {
    document.documentElement.classList.toggle('dark', darkMode.value)
    localStorage.setItem('wai-theme', darkMode.value ? 'dark' : 'light')
  }

  function toggleTheme() {
    darkMode.value = !darkMode.value
    applyTheme()
  }

  function showToast(msg: string) {
    toastMessage.value = msg
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      toastMessage.value = ''
    }, 3200)
  }

  async function initAuthAndLoad() {
    applyTheme()
    const token = getStoredAuthToken()
    if (!token) {
      authenticated.value = false
      authReady.value = true
      return
    }
    try {
      const me = await waiApi.getMe()
      realUser.value = me.realUser
      effectiveUser.value = me.effectiveUser
      isImpersonating.value = me.isImpersonating
      switchableUsers.value = me.switchableUsers || []
      authenticated.value = true
      await refreshAll()
    } catch {
      setAuthHeadersState('', '')
      authenticated.value = false
    } finally {
      authReady.value = true
    }
  }

  async function login(username: string, password: string) {
    const res = await waiApi.login(username, password)
    setAuthHeadersState(res.token || '', '')
    realUser.value = res.realUser
    effectiveUser.value = res.effectiveUser
    isImpersonating.value = false
    switchableUsers.value = res.switchableUsers || []
    authenticated.value = true
    await refreshAll()
    showToast(`欢迎回来，${res.effectiveUser.displayName}`)
  }

  async function completeInviteRegistration(data: { token?: string; realUser: WaiUser; effectiveUser: WaiUser }) {
    setAuthHeadersState(data.token || '', '')
    realUser.value = data.realUser
    effectiveUser.value = data.effectiveUser
    isImpersonating.value = false
    switchableUsers.value = [data.effectiveUser]
    authenticated.value = true
    await refreshAll()
    showToast(`注册成功，已加入「${deptName(data.effectiveUser.primaryDeptId)}」`)
  }

  function logout() {
    setAuthHeadersState('', '')
    authenticated.value = false
    realUser.value = null
    effectiveUser.value = null
    isImpersonating.value = false
    switchableUsers.value = []
    documents.value = []
    sharedSpace.value = { sharedWithMe: [], sharedByUs: [] }
  }

  async function switchPerspective(targetUserId: string) {
    if (realUser.value?.role !== 'super_admin') return
    const actAs = targetUserId === realUser.value.id ? '' : targetUserId
    setAuthHeadersState(getStoredAuthToken(), actAs)
    const me = await waiApi.getMe()
    realUser.value = me.realUser
    effectiveUser.value = me.effectiveUser
    isImpersonating.value = me.isImpersonating
    switchableUsers.value = me.switchableUsers || []
    await refreshAuthorizedData()
    await refreshAgentsAndTools()
    await loadSessionsFromServer()
    showToast(
      isImpersonating.value
        ? `已切换至「${effectiveUser.value.displayName} · ${deptName(effectiveUser.value.primaryDeptId)} · L${effectiveUser.value.clearanceLevel}」视角`
        : '已返回超级管理员视角',
    )
  }

  async function refreshAuthorizedData() {
    const [deptRes, userRes, kbRes, docRes, sharedRes, scopeRes, memRes, apprRes] = await Promise.all([
      waiApi.listDepartments(),
      waiApi.listUsers(),
      waiApi.listKbs(),
      waiApi.listDocuments(),
      waiApi.getSharedSpace(),
      waiApi.getScopeOptions(),
      waiApi.getMemory(),
      waiApi.listApprovals(),
    ])
    departments.value = deptRes.departments
    users.value = userRes.users
    if (Array.isArray(kbRes.kbs) && kbRes.kbs.length) {
      kbs.value = kbRes.kbs
    }
    documents.value = docRes.documents
    sharedSpace.value = sharedRes
    scopeOptions.value = scopeRes
    longTermMemory.value = { ...memRes.policy, activeCount: memRes.activeCount, items: memRes.items }
    pendingApprovals.value = apprRes.approvals
  }

  async function refreshAgentsAndTools() {
    const [agRes, skRes, mcpRes, modRes] = await Promise.all([
      waiApi.listAgents(),
      waiApi.listSkills(),
      waiApi.listMcp(),
      waiApi.listModels(),
    ])
    agents.value = agRes.agents
    skills.value = skRes.skills
    mcpServers.value = mcpRes.servers
    mcpTools.value = mcpRes.tools
    models.value = modRes.models
    if (agents.value.length && !agents.value.some((a) => a.id === activeAgentId.value)) {
      activeAgentId.value = (agents.value.find((a) => a.isDefault) || agents.value[0]).id
    }
  }

  async function loadSessionsFromServer() {
    try {
      const res = await waiApi.listSessions()
      const loaded: ChatSession[] = res.sessions.map((s) => ({
        id: s.id,
        agentId: s.agentId || activeAgentId.value,
        title: s.title,
        updatedAt: s.updatedAt,
        compactedSummary: s.compactedSummary || '',
        lastPrefixFingerprint: s.lastPrefixFingerprint || '',
        persisted: true,
        messages: [],
        pinnedFacts: [],
        archives: [],
      }))
      // Always start on a clean blank session if desired, keeping persisted sessions below
      sessions.value = [
        {
          id: `local-${Date.now()}`,
          agentId: activeAgentId.value,
          title: '新对话',
          updatedAt: '刚刚',
          compactedSummary: '',
          lastPrefixFingerprint: '',
          persisted: false,
          messages: [],
          pinnedFacts: [],
          archives: [],
        },
        ...loaded,
      ]
      activeSessionId.value = sessions.value[0].id
    } catch {}
  }

  async function selectSession(id: string) {
    activeSessionId.value = id
    currentView.value = 'chat'
    const target = sessions.value.find((s) => s.id === id)
    if (target && target.persisted && target.messages.length === 0) {
      try {
        const detail = await waiApi.getSessionDetail(id)
        target.agentId = detail.session.agentId || target.agentId
        if (agents.value.some((a) => a.id === target.agentId)) {
          activeAgentId.value = target.agentId
        }
        target.compactedSummary = detail.session.compactedSummary || ''
        target.pinnedFacts = detail.pinnedFacts || []
        target.archives = detail.archives || []
        target.messages = (detail.messages || []).map((m: any) => ({
          id: m.id,
          role: m.role,
          text: m.content,
          thinking: m.thinking,
          steps: m.steps,
          attachments: m.attachments,
          degradedReason: m.meta?.degradedReason,
          pendingApproval: m.meta?.pendingApproval,
          citations: (m.citations || []).map((c: any, idx: number) => ({
            idx: idx + 1,
            docId: c.docId,
            title: c.docName || c.title,
            source: c.sourceLabel || c.source || '',
            page: c.page || '',
            snippet: c.snippet || '',
            isCrossDeptShare: c.isCrossDeptShare,
            dlpNotice: c.dlpNotice,
          })),
        }))
      } catch {}
    } else if (target && agents.value.some((a) => a.id === target.agentId)) {
      activeAgentId.value = target.agentId
    }
  }

  function createSession(agentId?: string) {
    const id = `local-${Date.now()}`
    const targetAgent = agentId || activeAgentId.value
    if (agentId) activeAgentId.value = agentId
    sessions.value.unshift({
      id,
      agentId: targetAgent,
      title: '新对话',
      updatedAt: '刚刚',
      compactedSummary: '',
      lastPrefixFingerprint: '',
      persisted: false,
      messages: [],
      pinnedFacts: [],
      archives: [],
    })
    activeSessionId.value = id
    currentView.value = 'chat'
  }

  async function renameSession(id: string, newTitle: string) {
    const clean = newTitle.trim().slice(0, 60)
    if (!clean) return
    const target = sessions.value.find((s) => s.id === id)
    if (!target) return
    if (target.persisted) {
      await waiApi.renameSession(id, clean)
    }
    target.title = clean
    showToast('对话已重命名')
  }

  async function deleteSession(id: string) {
    const target = sessions.value.find((s) => s.id === id)
    if (!target) return
    if (target.persisted) {
      await waiApi.deleteSession(id)
    }
    sessions.value = sessions.value.filter((s) => s.id !== id)
    if (!sessions.value.length) {
      createSession()
    } else if (activeSessionId.value === id) {
      await selectSession(sessions.value[0].id)
    }
    showToast('已删除对话记录')
  }

  async function refreshAll() {
    applyTheme()
    if (!authenticated.value) return
    try {
      const [statusRes, ctxRes, storagesRes] = await Promise.all([
        waiApi.getStatus(),
        waiApi.getContextPolicy(),
        waiApi.listStorages(),
      ])
      systemStatus.value = statusRes
      contextPolicy.value = ctxRes.policy
      storages.value = storagesRes.storages
      generalConfig.value.brandName = statusRes.brandName || 'wAi'
      document.title = `${generalConfig.value.brandName} — 知识库工作台`

      await Promise.all([refreshAuthorizedData(), refreshAgentsAndTools()])
      await loadSessionsFromServer()

      if (isSuperAdmin.value) {
        const [cfgRes, llamaRes, ggufRes] = await Promise.all([
          waiApi.getConfig(),
          waiApi.listLlamaInstances(),
          waiApi.scanGguf(),
        ])
        generalConfig.value = cfgRes.general
        llamaInstances.value = llamaRes.instances
        ggufDirsStatus.value = ggufRes.dirs
        ggufFiles.value = ggufRes.files
        document.title = `${generalConfig.value.brandName} — 知识库工作台`
      }
    } catch {}
  }

  async function saveGeneralConfig(patch: Partial<WaiGeneralConfig>) {
    const res = await waiApi.updateConfig(patch)
    generalConfig.value = res.general
    document.title = `${generalConfig.value.brandName} — 知识库工作台`
    if (isSuperAdmin.value) await refreshLlamaAndStatus()
    showToast('配置已持久化保存')
  }

  async function saveLongTermMemory(patch: Partial<LongTermMemoryPolicy>) {
    const res = await waiApi.updateMemory(patch)
    longTermMemory.value = { ...longTermMemory.value, ...res.policy }
    showToast('长期记忆策略已保存')
  }

  async function addMemoryItem(payload: {
    content: string
    category?: MemoryItem['category']
    sourceSession?: string
    sourceDocIds?: string[]
    sourceConfidence?: 'verified' | 'untracked'
    sensitivity?: 'normal' | 'sensitive'
  }) {
    await waiApi.addMemoryItem(payload)
    const memRes = await waiApi.getMemory()
    longTermMemory.value = { ...memRes.policy, activeCount: memRes.activeCount, items: memRes.items }
    showToast('已沉淀至个人长期记忆')
  }

  async function deleteMemoryItem(id: string) {
    await waiApi.deleteMemoryItem(id)
    const memRes = await waiApi.getMemory()
    longTermMemory.value = { ...memRes.policy, activeCount: memRes.activeCount, items: memRes.items }
    showToast('已删除该条记忆')
  }

  async function saveContextPolicy(patch: Partial<ContextPolicyConfig>) {
    const res = await waiApi.updateContextPolicy(patch)
    contextPolicy.value = res.policy
    showToast('上下文策略已更新')
  }

  function setReasoningEffort(val: ReasoningEffort) {
    reasoningEffort.value = val
    localStorage.setItem('wai-reasoning-effort', val)
  }

  async function refreshLlamaAndStatus() {
    systemStatus.value = await waiApi.getStatus()
    if (isSuperAdmin.value) {
      const [llamaRes, ggufRes, modelsRes] = await Promise.all([
        waiApi.listLlamaInstances(),
        waiApi.scanGguf(),
        waiApi.listModels(),
      ])
      llamaInstances.value = llamaRes.instances
      ggufDirsStatus.value = ggufRes.dirs
      ggufFiles.value = ggufRes.files
      models.value = modelsRes.models
    }
  }

  async function refreshOllama() {
    if (!isSuperAdmin.value) return
    ollamaStatus.value = await waiApi.getOllamaStatus()
  }

  return {
    authReady,
    authenticated,
    realUser,
    effectiveUser,
    isSuperAdmin,
    isImpersonating,
    switchableUsers,
    departments,
    users,
    documents,
    sharedSpace,
    scopeOptions,
    agents,
    activeAgentId,
    activeAgent,
    skills,
    mcpServers,
    mcpTools,
    pendingApprovals,
    currentView,
    settingsTab,
    darkMode,
    toastMessage,
    systemStatus,
    generalConfig,
    longTermMemory,
    contextPolicy,
    reasoningEffort,
    sessions,
    activeSessionId,
    activeSession,
    llamaInstances,
    ggufDirsStatus,
    ggufFiles,
    ollamaStatus,
    kbs,
    models,
    storages,
    runningLlamaChat,
    deptName,
    roleLabel,
    toggleTheme,
    showToast,
    initAuthAndLoad,
    login,
    completeInviteRegistration,
    logout,
    switchPerspective,
    refreshAuthorizedData,
    refreshAgentsAndTools,
    loadSessionsFromServer,
    refreshAll,
    refreshLlamaAndStatus,
    refreshOllama,
    saveGeneralConfig,
    saveLongTermMemory,
    addMemoryItem,
    deleteMemoryItem,
    saveContextPolicy,
    setReasoningEffort,
    createSession,
    selectSession,
    renameSession,
    deleteSession,
  }
})
