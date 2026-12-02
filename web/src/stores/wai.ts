import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getStoredAuthToken,
  setAuthHeadersState,
  waiApi,
  type BreakerSnapshot,
  type CloudConnector,
  type ContextPolicyConfig,
  type Department,
  type GgufFileInfo,
  type JobRecord,
  type KnowledgeDocument,
  type LlamaInstance,
  type LongTermMemoryPolicy,
  type LongTermMemoryState,
  type MemoryItem,
  type ModelConfigRecord,
  type ParserEngineRecord,
  type ReasoningEffort,
  type StorageBackendRecord,
  type WaiGeneralConfig,
  type WaiSystemStatus,
  type WaiUser,
} from '@/api/wai'

export type MainView = 'chat' | 'kb' | 'settings'
export type SettingsTab =
  | 'rbac'
  | 'memory'
  | 'general'
  | 'models'
  | 'llama'
  | 'ollama'
  | 'parser'
  | 'storage'
  | 'jobs'

export interface ChatCitation {
  idx: number
  docId?: string
  title: string
  source: string
  page: string
  snippet: string
  vectorScore?: number
  bm25Score?: number
  rerankScore?: number
  isCrossDeptShare?: boolean
  dlpNotice?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'compaction'
  text: string
  thinking?: string
  steps?: Array<{ label: string; detail: string }>
  citations?: ChatCitation[]
  meta?: {
    model?: string
    retrievalEngine?: string
    rerankEngine?: string
    promptPrefixFingerprint?: string
    tokenScale?: number
  }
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
  title: string
  updatedAt: string
  compactedSummary: string
  lastPrefixFingerprint: string
  messages: ChatMessage[]
}

export interface WaiKbItem {
  id: string
  name: string
  type: '文档库' | 'Wiki' | 'FAQ'
  desc: string
}

export const useWaiStore = defineStore('wai', () => {
  // Auth & Perspective State
  const authReady = ref(false)
  const authenticated = ref(false)
  const realUser = ref<WaiUser | null>(null)
  const effectiveUser = ref<WaiUser | null>(null)
  const isImpersonating = ref(false)
  const switchableUsers = ref<WaiUser[]>([])

  // RBAC, Knowledge & Shared Space State
  const departments = ref<Department[]>([])
  const users = ref<WaiUser[]>([])
  const documents = ref<KnowledgeDocument[]>([])
  const sharedSpace = ref<{ sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }>({
    sharedWithMe: [],
    sharedByUs: [],
  })

  // UI Navigation State (Pure 3-Module Knowledge Workspace)
  const currentView = ref<MainView>('chat')
  const settingsTab = ref<SettingsTab>('rbac')
  const darkMode = ref<boolean>(localStorage.getItem('wai-theme') === 'dark')
  const toastMessage = ref<string>('')
  let toastTimer: number | undefined

  const systemStatus = ref<WaiSystemStatus>({
    ok: true,
    brandName: 'wAi',
    version: '2.0.0-standalone',
    dbDialect: 'sqlite',
    dbLabel: 'SQLite (WAL)',
    llamaBin: { found: false, binary: 'llama-server' },
    runningLlamaCount: 0,
    totalLlamaCount: 0,
    tokenScale: 1,
    breakers: [],
    jobSummary: { queued: 0, running: 0, completed: 0, dead: 0 },
  })

  const generalConfig = ref<WaiGeneralConfig>({
    brandName: 'wAi',
    llamaServerBin: 'llama-server',
    ggufDirs: ['./models/gguf'],
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    defaultChatModelId: '',
    defaultEmbeddingModelId: '',
    defaultRerankModelId: '',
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
      id: 'sess-1',
      title: 'wAi 混合检索与 ACL 问答',
      updatedAt: '今天',
      compactedSummary: '',
      lastPrefixFingerprint: '',
      messages: [],
    },
  ])
  const activeSessionId = ref<string>('sess-1')
  const activeSession = computed(
    () => sessions.value.find((s) => s.id === activeSessionId.value) || sessions.value[0],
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
  const localParsers = ref<ParserEngineRecord[]>([])
  const storages = ref<StorageBackendRecord[]>([])
  const cloudConnectors = ref<CloudConnector[]>([])
  const jobs = ref<JobRecord[]>([])
  const breakers = ref<BreakerSnapshot[]>([])

  const kbs = ref<WaiKbItem[]>([
    {
      id: 'kb-1',
      name: '核心业务与架构文档库',
      type: '文档库',
      desc: '支持普通 Chunk 与 ACL 权限切片双模式，按部门与密级硬过滤 + 向量混合检索',
    },
    {
      id: 'kb-2',
      name: '研发技术 Wiki',
      type: 'Wiki',
      desc: '对接 GitHub、GitLab、语雀、Confluence 与内部技术文档',
    },
    {
      id: 'kb-3',
      name: '公开指南与 FAQ 库',
      type: 'FAQ',
      desc: '全员公开的员工手册与高频标准问答',
    },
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
    showToast(`欢迎回来，${res.effectiveUser.displayName} (L${res.effectiveUser.clearanceLevel})`)
  }

  async function completeInviteRegistration(data: {
    token?: string
    realUser: WaiUser
    effectiveUser: WaiUser
  }) {
    setAuthHeadersState(data.token || '', '')
    realUser.value = data.realUser
    effectiveUser.value = data.effectiveUser
    isImpersonating.value = false
    switchableUsers.value = [data.effectiveUser]
    authenticated.value = true
    await refreshAll()
    showToast(`注册成功！已自动加入「${deptName(data.effectiveUser.primaryDeptId)}」 (L${data.effectiveUser.clearanceLevel})`)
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
    sessions.value = [
      {
        id: `sess-${Date.now()}`,
        title: `${effectiveUser.value.displayName} 的对话`,
        updatedAt: '刚刚',
        compactedSummary: '',
        lastPrefixFingerprint: '',
        messages: [],
      },
    ]
    activeSessionId.value = sessions.value[0].id
    showToast(
      isImpersonating.value
        ? `已切换至「${effectiveUser.value.displayName} · ${deptName(effectiveUser.value.primaryDeptId)} · L${effectiveUser.value.clearanceLevel}」视角`
        : '已返回超级管理员视角',
    )
  }

  async function refreshAuthorizedData() {
    const [deptRes, userRes, docRes, sharedRes, memRes] = await Promise.all([
      waiApi.listDepartments(),
      waiApi.listUsers(),
      waiApi.listDocuments(),
      waiApi.getSharedSpace(),
      waiApi.getMemory(),
    ])
    departments.value = deptRes.departments
    users.value = userRes.users
    documents.value = docRes.documents
    sharedSpace.value = sharedRes
    longTermMemory.value = {
      ...memRes.policy,
      activeCount: memRes.activeCount,
      items: memRes.items,
    }
  }

  async function refreshJobsAndHealth() {
    const [statusRes, jobsRes] = await Promise.all([waiApi.getStatus(), waiApi.listJobs(50)])
    systemStatus.value = statusRes
    jobs.value = jobsRes.jobs
    breakers.value = jobsRes.breakers
  }

  async function refreshAll() {
    applyTheme()
    if (!authenticated.value) return
    try {
      const [statusRes, ctxRes, modelsRes, parsersRes, storagesRes, ccRes, jobsRes] = await Promise.all([
        waiApi.getStatus(),
        waiApi.getContextPolicy(),
        waiApi.listModels(),
        waiApi.listParsers(),
        waiApi.listStorages(),
        waiApi.listCloudConnectors(),
        waiApi.listJobs(40),
      ])
      systemStatus.value = statusRes
      contextPolicy.value = ctxRes.policy
      models.value = modelsRes.models
      localParsers.value = parsersRes.parsers
      storages.value = storagesRes.storages
      cloudConnectors.value = ccRes.connectors
      jobs.value = jobsRes.jobs
      breakers.value = jobsRes.breakers
      generalConfig.value.brandName = statusRes.brandName || 'wAi'
      document.title = `${generalConfig.value.brandName} — 知识库工作台`

      await refreshAuthorizedData()

      // Super-Admin protected infrastructure endpoints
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
    } catch {
      // ignore transient startup errors
    }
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
    if (typeof patch.enabled === 'boolean') {
      showToast(patch.enabled ? '长期记忆已开启：仅注入已校验来源记忆' : '长期记忆已关闭：各会话严格隔离')
    } else {
      showToast('长期记忆策略已保存')
    }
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
    showToast('已沉淀至个人长期记忆（已记录来源追踪）')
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
    showToast('上下文压缩策略已更新')
  }

  function setReasoningEffort(val: ReasoningEffort) {
    reasoningEffort.value = val
    localStorage.setItem('wai-reasoning-effort', val)
  }

  function createSession() {
    const id = `sess-${Date.now()}`
    sessions.value.unshift({
      id,
      title: '新对话',
      updatedAt: '刚刚',
      compactedSummary: '',
      lastPrefixFingerprint: '',
      messages: [],
    })
    activeSessionId.value = id
    currentView.value = 'chat'
  }

  function selectSession(id: string) {
    activeSessionId.value = id
    currentView.value = 'chat'
  }

  async function refreshLlamaAndStatus() {
    const statusRes = await waiApi.getStatus()
    systemStatus.value = statusRes
    breakers.value = statusRes.breakers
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
    cloudConnectors,
    kbs,
    models,
    localParsers,
    storages,
    jobs,
    breakers,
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
    refreshJobsAndHealth,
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
  }
})
