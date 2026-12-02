import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  getStoredAuthToken,
  setAuthHeadersState,
  waiApi,
  type AgentAccessLevel,
  type AgentPermissionConfig,
  type CloudConnector,
  type ContextPolicyConfig,
  type Department,
  type GgufFileInfo,
  type KnowledgeDocument,
  type LlamaInstance,
  type LongTermMemoryConfig,
  type MemoryItem,
  type ReasoningEffort,
  type WaiGeneralConfig,
  type WaiSystemStatus,
  type WaiUser,
} from '@/api/wai'

export type MainView = 'chat' | 'kb' | 'agents' | 'settings'
export type SettingsTab =
  | 'agent-perm'
  | 'rbac'
  | 'memory'
  | 'general'
  | 'models'
  | 'llama'
  | 'ollama'
  | 'parser'
  | 'storage'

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
  steps?: Array<{ label: string; detail: string }>
  citations?: ChatCitation[]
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
  messages: ChatMessage[]
}

export interface WaiAgentItem {
  id: string
  name: string
  badge: string
  desc: string
  model: string
  rerank: string
  kbs: string[]
  strictCitation: boolean
  allowKbWrite: boolean
  allowWebSearch: boolean
  topK: number
  hybridWeight: number
  prompt: string
}

export interface WaiKbItem {
  id: string
  name: string
  type: '文档库' | 'Wiki' | 'FAQ'
  desc: string
}

export interface WaiModelItem {
  id: string
  name: string
  type: 'Chat' | 'Embedding' | 'Rerank' | 'VLM'
  source: 'llama.cpp' | 'Ollama' | 'OpenAI 兼容'
  endpoint: string
  isDefault: boolean
}

export interface WaiStorageItem {
  id: string
  name: string
  provider: 'LOCAL' | 'MINIO' | 'S3' | 'OSS' | 'COS'
  meta: string
  isDefault: boolean
}

export interface WaiParserItem {
  id: string
  name: string
  badge: string
  status: 'online' | 'offline'
  types: string[]
  desc: string
  endpoint: string
}

export interface CopilotMessage {
  id: string
  role: 'user' | 'bot'
  text: string
  approval?: {
    action: string
    danger?: boolean
    status: 'pending' | 'approved' | 'rejected'
    onApprove?: () => void
  }
}

export const useWaiStore = defineStore('wai', () => {
  // Auth & Perspective State
  const authReady = ref(false)
  const authenticated = ref(false)
  const realUser = ref<WaiUser | null>(null)
  const effectiveUser = ref<WaiUser | null>(null)
  const isImpersonating = ref(false)
  const switchableUsers = ref<WaiUser[]>([])

  // RBAC & Shared Space State
  const departments = ref<Department[]>([])
  const users = ref<WaiUser[]>([])
  const documents = ref<KnowledgeDocument[]>([])
  const sharedSpace = ref<{ sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }>({
    sharedWithMe: [],
    sharedByUs: [],
  })

  // UI Navigation State
  const currentView = ref<MainView>('chat')
  const settingsTab = ref<SettingsTab>('rbac')
  const darkMode = ref<boolean>(localStorage.getItem('wai-theme') === 'dark')
  const copilotOpen = ref<boolean>(false)
  const toastMessage = ref<string>('')
  let toastTimer: number | undefined

  const systemStatus = ref<WaiSystemStatus>({
    brandName: 'wAi',
    version: '1.1.0-wai',
    weknora: { connected: false, url: 'http://127.0.0.1:8080' },
    llamaBin: { found: false, binary: 'llama-server' },
    runningLlamaCount: 0,
    totalLlamaCount: 0,
  })

  const generalConfig = ref<WaiGeneralConfig>({
    brandName: 'wAi',
    weknoraApiUrl: 'http://127.0.0.1:8080',
    weknoraApiKey: '',
    llamaServerBin: 'llama-server',
    ggufDirs: ['./models/gguf'],
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    defaultChatModel: '',
    defaultEmbeddingModel: '',
    defaultRerankModel: '',
    defaultVlmModel: '',
  })

  const agentPermissions = ref<AgentPermissionConfig>({
    accessLevel: 'confirm',
    workspaceCeiling: 'auto_write',
    copilotName: 'wAi 控制台助手',
    entry: 'sidebar',
    layout: 'docked',
    objectPermissions: {
      manageAgents: true,
      editKnowledge: true,
      syncCloudDocs: true,
      modifyModels: false,
    },
  })

  const longTermMemory = ref<LongTermMemoryConfig>({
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

  // Unified Thinking Effort ('none' = disabled, others = enabled with specific model effort)
  const reasoningEffort = ref<ReasoningEffort>(
    (localStorage.getItem('wai-reasoning-effort') as ReasoningEffort) || 'medium',
  )

  const sessions = ref<ChatSession[]>([
    {
      id: 'sess-1',
      title: 'wAi 知识库与 ACL 权限检索测试',
      updatedAt: '今天',
      compactedSummary: '',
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
  const ollamaStatus = ref<{ available: boolean; baseUrl: string; models: any[] }>({
    available: false,
    baseUrl: 'http://127.0.0.1:11434',
    models: [],
  })
  const cloudConnectors = ref<CloudConnector[]>([])

  const kbs = ref<WaiKbItem[]>([
    {
      id: 'kb-1',
      name: '核心业务与架构文档库',
      type: '文档库',
      desc: '支持普通 Chunk 与 ACL 权限切片双模式，按部门与密级自动硬过滤',
    },
    {
      id: 'kb-2',
      name: '研发技术 Wiki',
      type: 'Wiki',
      desc: '对接语雀、Confluence 与研发内部加密架构文档',
    },
    {
      id: 'kb-3',
      name: '公开指南与 FAQ 库',
      type: 'FAQ',
      desc: '全员公开的员工手册与高频标准问答',
    },
  ])

  const agents = ref<WaiAgentItem[]>([
    {
      id: 'ag-1',
      name: '企业知识库问答专家',
      badge: '默认',
      desc: '强制执行切片级 ACL Pre-Filter 与跨部门 DLP 防泄漏护栏，严格溯源作答',
      model: '主推理节点 (llama.cpp)',
      rerank: '向量与重排节点 (llama.cpp)',
      kbs: ['核心业务与架构文档库', '研发技术 Wiki', '公开指南与 FAQ 库'],
      strictCitation: true,
      allowKbWrite: false,
      allowWebSearch: false,
      topK: 5,
      hybridWeight: 0.7,
      prompt:
        '你是 wAi 知识库助手。仅基于已通过 ACL 权限校验的授权切片与有效长期记忆作答，严格标注来源引用，绝不编造或泄露未授权信息。',
    },
    {
      id: 'ag-2',
      name: '知识库整理与摘要员',
      badge: '可写入',
      desc: '提炼文档要点、生成可共享脱敏摘要与标准 FAQ',
      model: '主推理节点 (llama.cpp)',
      rerank: '向量与重排节点 (llama.cpp)',
      kbs: ['核心业务与架构文档库'],
      strictCitation: true,
      allowKbWrite: true,
      allowWebSearch: false,
      topK: 8,
      hybridWeight: 0.6,
      prompt: '负责将原始文档提炼为结构化要点与可供跨部门安全流转的脱敏摘要。',
    },
  ])

  const models = ref<WaiModelItem[]>([
    { id: 'm-1', name: 'Qwen3-32B-Q4_K_M', type: 'Chat', source: 'llama.cpp', endpoint: '127.0.0.1:8081/v1', isDefault: true },
    { id: 'm-2', name: 'bge-m3-Q8_0', type: 'Embedding', source: 'llama.cpp', endpoint: '127.0.0.1:8082/v1', isDefault: true },
    { id: 'm-3', name: 'bge-reranker-v2-m3', type: 'Rerank', source: 'llama.cpp', endpoint: '127.0.0.1:8082/v1', isDefault: true },
    { id: 'm-4', name: 'DeepSeek-V3', type: 'Chat', source: 'OpenAI 兼容', endpoint: 'https://api.deepseek.com/v1', isDefault: false },
  ])

  const localParsers = ref<WaiParserItem[]>([
    {
      id: 'p-builtin',
      name: 'DocReader (内置本地解析)',
      badge: '默认',
      status: 'online',
      types: ['PDF', 'DOCX', 'MD', 'TXT', 'XLSX', 'PPTX', 'HTML'],
      desc: '零外部云依赖的本地文档解析服务，秒级提取办公文档正文与表格。',
      endpoint: 'gRPC / HTTP · DocReader',
    },
    {
      id: 'p-mineru',
      name: 'MinerU 自建深度解析',
      badge: '高精度',
      status: 'online',
      types: ['复杂 PDF', '论文公式', '双栏排版', '跨页表格'],
      desc: '面向复杂版面 PDF、财报与学术论文，精准还原 Markdown 与 LaTeX 公式。',
      endpoint: 'http://127.0.0.1:8000',
    },
    {
      id: 'p-paddle',
      name: 'PaddleOCR-VL',
      badge: '视觉 OCR',
      status: 'online',
      types: ['扫描件 PDF', 'PNG/JPG', '合同与发票图片'],
      desc: '多语言视觉版面识别，专治扫描版 PDF 与图片文档文字提取。',
      endpoint: 'http://127.0.0.1:8090',
    },
  ])

  const storages = ref<WaiStorageItem[]>([
    { id: 'st-1', name: '本地高速存储', provider: 'LOCAL', meta: './data/storage', isDefault: true },
    { id: 'st-2', name: '内网 MinIO', provider: 'MINIO', meta: '127.0.0.1:9000 · bucket: wai-docs', isDefault: false },
    { id: 'st-3', name: '阿里云 OSS', provider: 'OSS', meta: 'oss-cn-hangzhou · bucket: wai-archive', isDefault: false },
  ])

  const copilotMessages = ref<CopilotMessage[]>([
    {
      id: 'cp-0',
      role: 'bot',
      text: '你好！我是 wAi 控制台助手。我严格继承你当前登录账号的部门标签与权限等级（L1–L4），绝不越权读取未授权文档。\n\n所有修改操作均受「Agent 权限」三级审批策略约束。',
    },
  ])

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
    }, 3000)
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
      realUser.value = me.data.realUser
      effectiveUser.value = me.data.effectiveUser
      isImpersonating.value = me.data.isImpersonating
      switchableUsers.value = me.data.switchableUsers || []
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
    setAuthHeadersState(res.data.token || '', '')
    realUser.value = res.data.realUser
    effectiveUser.value = res.data.effectiveUser
    isImpersonating.value = false
    switchableUsers.value = res.data.switchableUsers || []
    authenticated.value = true
    await refreshAll()
    showToast(`欢迎回来，${res.data.effectiveUser.displayName} (L${res.data.effectiveUser.clearanceLevel})`)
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
    switchableUsers.value = []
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
    realUser.value = me.data.realUser
    effectiveUser.value = me.data.effectiveUser
    isImpersonating.value = me.data.isImpersonating
    switchableUsers.value = me.data.switchableUsers || []
    await refreshAuthorizedData()
    // Reset active chat view to fresh session for clean ACL testing
    sessions.value = [
      {
        id: `sess-${Date.now()}`,
        title: `${effectiveUser.value.displayName} 的对话`,
        updatedAt: '刚刚',
        compactedSummary: '',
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
    departments.value = deptRes.data
    users.value = userRes.data
    documents.value = docRes.data
    sharedSpace.value = sharedRes.data
    longTermMemory.value = memRes.data
  }

  async function refreshAll() {
    applyTheme()
    try {
      const [statusRes, cfgRes, permRes, llamaRes, ggufRes, ccRes, ctxRes] = await Promise.all([
        waiApi.getStatus(),
        waiApi.getConfig(),
        waiApi.getAgentPermissions(),
        waiApi.listLlamaInstances(),
        waiApi.scanGguf(),
        waiApi.listCloudConnectors(),
        waiApi.getContextPolicy(),
      ])
      systemStatus.value = statusRes.data
      generalConfig.value = cfgRes.data
      agentPermissions.value = permRes.data
      llamaInstances.value = llamaRes.data
      ggufDirsStatus.value = ggufRes.data.dirs
      ggufFiles.value = ggufRes.data.files
      cloudConnectors.value = ccRes.data
      contextPolicy.value = ctxRes.data
      document.title = `${generalConfig.value.brandName} — 知识库工作台`

      if (authenticated.value) {
        await refreshAuthorizedData()
      }
    } catch {
      // ignore transient network errors
    }
  }

  async function saveGeneralConfig(patch: Partial<WaiGeneralConfig>) {
    const res = await waiApi.updateConfig(patch)
    generalConfig.value = res.data
    document.title = `${generalConfig.value.brandName} — 知识库工作台`
    await refreshLlamaAndStatus()
    showToast('配置已保存')
  }

  async function saveAgentPermissions(patch: Partial<AgentPermissionConfig>) {
    const res = await waiApi.updateAgentPermissions(patch)
    agentPermissions.value = res.data
    showToast(res.weknoraSynced ? 'Agent 权限已保存并同步至核心引擎' : 'Agent 权限已保存')
  }

  async function saveLongTermMemory(
    patch: Partial<Pick<LongTermMemoryConfig, 'enabled' | 'autoExtract' | 'maxInjectItems' | 'blockUntrackedSensitive'>>,
  ) {
    const res = await waiApi.updateMemory(patch)
    longTermMemory.value = res.data
    if (typeof patch.enabled === 'boolean') {
      showToast(patch.enabled ? '长期记忆已开启：共享当前账号已校验记忆' : '长期记忆已关闭：各会话历史信息互不干扰')
    } else {
      showToast('长期记忆安全策略已保存')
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
    const res = await waiApi.addMemoryItem(payload)
    longTermMemory.value = res.data
    showToast('已沉淀至个人长期记忆（已记录来源追踪）')
  }

  async function deleteMemoryItem(id: string) {
    const res = await waiApi.deleteMemoryItem(id)
    longTermMemory.value = res.data
    showToast('已删除该条记忆')
  }

  async function saveContextPolicy(patch: Partial<ContextPolicyConfig>) {
    const res = await waiApi.updateContextPolicy(patch)
    contextPolicy.value = res.data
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
      messages: [],
    })
    activeSessionId.value = id
    currentView.value = 'chat'
    showToast(
      longTermMemory.value.enabled
        ? '已新建对话（读取已通过来源权限校验的长期记忆）'
        : '已新建独立对话（历史信息完全隔离）',
    )
  }

  function selectSession(id: string) {
    activeSessionId.value = id
    currentView.value = 'chat'
  }

  async function refreshLlamaAndStatus() {
    const [statusRes, llamaRes, ggufRes] = await Promise.all([
      waiApi.getStatus(),
      waiApi.listLlamaInstances(),
      waiApi.scanGguf(),
    ])
    systemStatus.value = statusRes.data
    llamaInstances.value = llamaRes.data
    ggufDirsStatus.value = ggufRes.data.dirs
    ggufFiles.value = ggufRes.data.files
  }

  async function refreshOllama() {
    const res = await waiApi.getOllamaStatus()
    ollamaStatus.value = res.data
  }

  function setAccessLevel(level: AgentAccessLevel) {
    const order = { read_only: 0, confirm: 1, auto_write: 2 }
    if (order[level] > order[agentPermissions.value.workspaceCeiling]) {
      showToast('已受空间管理员设置的最高权限上限限制')
      return
    }
    void saveAgentPermissions({ accessLevel: level })
  }

  return {
    authReady,
    authenticated,
    realUser,
    effectiveUser,
    isImpersonating,
    switchableUsers,
    departments,
    users,
    documents,
    sharedSpace,
    currentView,
    settingsTab,
    darkMode,
    copilotOpen,
    toastMessage,
    systemStatus,
    generalConfig,
    agentPermissions,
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
    agents,
    models,
    localParsers,
    storages,
    copilotMessages,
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
    refreshAll,
    refreshLlamaAndStatus,
    refreshOllama,
    saveGeneralConfig,
    saveAgentPermissions,
    saveLongTermMemory,
    addMemoryItem,
    deleteMemoryItem,
    saveContextPolicy,
    setReasoningEffort,
    createSession,
    selectSession,
    setAccessLevel,
  }
})
