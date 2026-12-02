export type LlamaRole = 'chat' | 'embedding' | 'rerank' | 'vlm'
export type LlamaInstanceMode = 'managed' | 'remote'
export type KvQuantType = 'f16' | 'q8_0' | 'q4_0'
export type AgentAccessLevel = 'read_only' | 'confirm' | 'auto_write'
export type ReasoningEffort = 'none' | 'auto' | 'minimal' | 'low' | 'medium' | 'high' | 'max'

export type UserRoleCode = 'super_admin' | 'dept_admin' | 'contributor' | 'viewer'
export type ClearanceLevel = 1 | 2 | 3 | 4
export type ChunkMode = 'standard' | 'acl'
export type DocVisibility = 'private' | 'department' | 'shared' | 'public'
export type SharedPermissionLevel = 'ai_cite_only' | 'read_only' | 'read_download'

export interface Department {
  id: string
  name: string
  code: string
  description: string
  createdAt: string
}

export interface WaiUser {
  id: string
  username: string
  displayName: string
  role: UserRoleCode
  clearanceLevel: ClearanceLevel
  primaryDeptId: string
  extraDeptIds: string[]
  status: 'active' | 'pending' | 'disabled'
  invitedByCode?: string
  createdAt: string
}

export interface DeptInviteLink {
  code: string
  deptId: string
  role: UserRoleCode
  clearanceLevel: ClearanceLevel
  createdById: string
  createdByName: string
  maxUses: number
  usedCount: number
  expiresAt?: string | null
  active: boolean
  createdAt: string
}

export interface VerifiedInviteInfo {
  code: string
  deptId: string
  deptName: string
  role: UserRoleCode
  clearanceLevel: ClearanceLevel
  expiresAt?: string | null
}

export interface DlpPolicy {
  maxQuoteCharsPerTurn: number
  maxCumulativeRevealChars: number
  redactSensitiveFields: boolean
  shareableSummaryOnly: boolean
  shareableSummary?: string
}

export interface DocumentAcl {
  visibility: DocVisibility
  securityLevel: ClearanceLevel
  allowDepts: string[]
  sharedDepts: string[]
  sharedPermission: SharedPermissionLevel
  allowUsers: string[]
  denyUsers: string[]
  shareExpiresAt?: string | null
  dlp: DlpPolicy
}

export interface KnowledgeDocument {
  id: string
  kbId: string
  name: string
  origin: 'local' | 'cloud'
  platform: string
  parser: string
  chunkMode: ChunkMode
  ownerId: string
  ownerName: string
  ownerDeptId: string
  status: 'ready' | 'syncing'
  chunkCount: number
  acl: DocumentAcl
  updatedAt: string
  accessSource?: string
  effectivePermission?: SharedPermissionLevel
  isCrossDeptShare?: boolean
  canManageAcl?: boolean
}

export interface RagHit {
  chunkId: string
  docId: string
  docName: string
  page: string
  sourceLabel: string
  snippet: string
  score: number
  isCrossDeptShare: boolean
  dlpNotice?: string
}

export interface MemoryItem {
  id: string
  ownerUserId: string
  content: string
  category: 'preference' | 'fact' | 'project' | 'decision'
  sourceSession?: string
  sourceDocIds: string[]
  sourceConfidence: 'verified' | 'untracked'
  sensitivity: 'normal' | 'sensitive'
  expiresAt?: string | null
  createdAt: string
  effectiveStatus: 'active' | 'revoked' | 'blocked_untracked' | 'expired'
  statusReason: string
}

export interface LongTermMemoryConfig {
  enabled: boolean
  autoExtract: boolean
  maxInjectItems: number
  blockUntrackedSensitive: boolean
  activeCount?: number
  items: MemoryItem[]
}

export interface ContextPolicyConfig {
  autoCompactEnabled: boolean
  autoCompactThreshold: number
  keepRecentMessages: number
  outputReserveTokens: number
}

export interface CompactionResponse {
  summary: string
  keptMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>
  compactedCount: number
  tokensBefore: number
  tokensAfter: number
  savedTokens: number
  method: 'llm_summary' | 'micro_and_extractive'
}

export interface LlamaRuntimeState {
  status: 'stopped' | 'starting' | 'running' | 'error'
  pid?: number
  startedAt?: string
  lastError?: string
  latencyMs?: number
  loadedModel?: string
  totalSlots?: number
  commandPreview?: string
}

export interface LlamaInstance {
  id: string
  name: string
  mode: LlamaInstanceMode
  role: LlamaRole
  host: string
  port: number
  baseUrl?: string
  remoteUrl?: string
  ggufPath?: string
  mmprojPath?: string
  gpuLayers: number
  ctxSize: number
  parallelSlots: number
  flashAttn: boolean
  kvQuant: KvQuantType
  apiKey?: string
  extraArgs?: string
  autoStart?: boolean
  registeredWeKnoraModelId?: string
  runtime: LlamaRuntimeState
}

export interface GgufFileInfo {
  name: string
  path: string
  dir: string
  sizeBytes: number
  sizeGB: number
  quantization: string
  isMmproj: boolean
  validGguf: boolean
  ggufVersion?: number
  modifiedAt: string
}

export interface AgentPermissionConfig {
  accessLevel: AgentAccessLevel
  workspaceCeiling: AgentAccessLevel
  copilotName: string
  entry: 'sidebar' | 'floating' | 'palette'
  layout: 'docked' | 'floating'
  objectPermissions: {
    manageAgents: boolean
    editKnowledge: boolean
    syncCloudDocs: boolean
    modifyModels: boolean
  }
}

export interface CloudConnector {
  id: string
  type: string
  name: string
  description: string
  enabled: boolean
  status: 'connected' | 'idle' | 'error'
  authType: 'oauth' | 'token' | 'pat'
  endpoint?: string
  tokenMasked?: string
  defaultDeptId?: string
  defaultSecurityLevel?: ClearanceLevel
  syncIntervalMinutes: number
  parseAttachments: boolean
  syncedDocs: number
  lastSyncAt?: string
}

export interface WaiGeneralConfig {
  brandName: string
  weknoraApiUrl: string
  weknoraApiKey: string
  llamaServerBin: string
  ggufDirs: string[]
  ollamaBaseUrl: string
  defaultChatModel: string
  defaultEmbeddingModel: string
  defaultRerankModel: string
  defaultVlmModel: string
}

export interface WaiSystemStatus {
  brandName: string
  version: string
  weknora: { connected: boolean; url: string; latencyMs?: number; error?: string }
  llamaBin: { found: boolean; binary: string; version?: string; error?: string }
  runningLlamaCount: number
  totalLlamaCount: number
}

export interface AuthSessionData {
  token?: string
  realUser: WaiUser
  effectiveUser: WaiUser
  isImpersonating: boolean
  switchableUsers: WaiUser[]
}

let currentAuthToken = localStorage.getItem('wai-auth-token') || ''
let currentActAsUserId = localStorage.getItem('wai-act-as') || ''

export function setAuthHeadersState(token: string, actAsUserId = '') {
  currentAuthToken = token
  currentActAsUserId = actAsUserId
  if (token) localStorage.setItem('wai-auth-token', token)
  else localStorage.removeItem('wai-auth-token')
  if (actAsUserId) localStorage.setItem('wai-act-as', actAsUserId)
  else localStorage.removeItem('wai-act-as')
}

export function getStoredAuthToken(): string {
  return currentAuthToken
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  }
  if (currentAuthToken) headers['Authorization'] = `Bearer ${currentAuthToken}`
  if (currentActAsUserId) headers['X-Wai-Act-As'] = currentActAsUserId

  const res = await fetch(url, { ...init, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `HTTP ${res.status}`)
  }
  return data as T
}

export const waiApi = {
  // Auth, Self-Registration & Invite Links
  getPublicInfo: () =>
    requestJson<{
      success: boolean
      data: { brandName: string; departments: Array<{ id: string; name: string; code: string }> }
    }>('/api/wai/auth/public-info'),
  verifyInvite: (code: string) =>
    requestJson<{ success: boolean; data: VerifiedInviteInfo }>(`/api/wai/invites/verify/${encodeURIComponent(code)}`),
  register: (payload: {
    username: string
    password: string
    displayName: string
    inviteCode?: string
    primaryDeptId?: string
  }) =>
    requestJson<{
      success: boolean
      data: AuthSessionData & { pendingApproval?: boolean }
      message?: string
    }>('/api/wai/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (username: string, password: string) =>
    requestJson<{ success: boolean; data: AuthSessionData }>('/api/wai/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getMe: () => requestJson<{ success: boolean; data: AuthSessionData }>('/api/wai/auth/me'),
  getNetworkInfo: () =>
    requestJson<{ success: boolean; data: { port: number; lanIps: string[]; recommendedOrigin: string } }>(
      '/api/wai/network-info',
    ),

  listInvites: () => requestJson<{ success: boolean; data: DeptInviteLink[] }>('/api/wai/invites'),
  createInvite: (payload: {
    deptId: string
    role: UserRoleCode
    clearanceLevel: ClearanceLevel
    maxUses?: number
    expireDays?: number
  }) =>
    requestJson<{ success: boolean; data: DeptInviteLink }>('/api/wai/invites', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteInvite: (code: string) =>
    requestJson<{ success: boolean }>(`/api/wai/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  approveUser: (id: string, payload: { role: UserRoleCode; clearanceLevel: ClearanceLevel; primaryDeptId: string }) =>
    requestJson<{ success: boolean; data: WaiUser }>(`/api/wai/users/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Departments & Users
  listDepartments: () => requestJson<{ success: boolean; data: Department[] }>('/api/wai/departments'),
  createDepartment: (payload: { name: string; code?: string; description?: string }) =>
    requestJson<{ success: boolean; data: Department }>('/api/wai/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteDepartment: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/departments/${id}`, { method: 'DELETE' }),

  listUsers: () => requestJson<{ success: boolean; data: WaiUser[] }>('/api/wai/users'),
  createUser: (payload: {
    username: string
    password: string
    displayName: string
    role: UserRoleCode
    clearanceLevel: ClearanceLevel
    primaryDeptId: string
    extraDeptIds?: string[]
  }) =>
    requestJson<{ success: boolean; data: WaiUser }>('/api/wai/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; data: WaiUser }>(`/api/wai/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/users/${id}`, { method: 'DELETE' }),

  // Documents, Chunk Modes, ACL & Shared Space
  listDocuments: (kbId?: string) =>
    requestJson<{ success: boolean; data: KnowledgeDocument[] }>(
      kbId ? `/api/wai/documents?kbId=${encodeURIComponent(kbId)}` : '/api/wai/documents',
    ),
  getSharedSpace: () =>
    requestJson<{
      success: boolean
      data: { sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }
    }>('/api/wai/shared-space'),
  importDocument: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; data: KnowledgeDocument }>('/api/wai/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDocumentAcl: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; data: KnowledgeDocument }>(`/api/wai/documents/${id}/acl`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  revokeDocumentShare: (id: string, deptId?: string) =>
    requestJson<{ success: boolean; data: KnowledgeDocument; message: string }>(
      `/api/wai/documents/${id}/revoke-share`,
      { method: 'POST', body: JSON.stringify({ deptId: deptId || '' }) },
    ),

  // Pre-Filtered + DLP RAG Search (Zero Existence Disclosure)
  ragSearch: (payload: { query: string; kbIds?: string[]; includeSharedSpace?: boolean; topK?: number }) =>
    requestJson<{
      success: boolean
      data: { hits: RagHit[]; authorizedCount: number; dlpTriggeredCount: number }
    }>('/api/wai/rag/search', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Core status & config
  getStatus: () => requestJson<{ success: boolean; data: WaiSystemStatus }>('/api/wai/status'),
  getConfig: () => requestJson<{ success: boolean; data: WaiGeneralConfig }>('/api/wai/config'),
  updateConfig: (payload: Partial<WaiGeneralConfig>) =>
    requestJson<{ success: boolean; data: WaiGeneralConfig }>('/api/wai/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getAgentPermissions: () =>
    requestJson<{ success: boolean; data: AgentPermissionConfig }>('/api/wai/agent-permissions'),
  updateAgentPermissions: (payload: Partial<AgentPermissionConfig>) =>
    requestJson<{ success: boolean; data: AgentPermissionConfig; weknoraSynced?: boolean }>(
      '/api/wai/agent-permissions',
      { method: 'PUT', body: JSON.stringify(payload) },
    ),

  // llama.cpp Engine Platform
  checkLlamaBinary: () =>
    requestJson<{ success: boolean; data: WaiSystemStatus['llamaBin'] }>('/api/wai/llama/binary'),
  scanGguf: (dir?: string) =>
    requestJson<{
      success: boolean
      data: { dirs: Array<{ path: string; exists: boolean; fileCount: number }>; files: GgufFileInfo[] }
    }>(dir ? `/api/wai/llama/gguf?dir=${encodeURIComponent(dir)}` : '/api/wai/llama/gguf'),
  listLlamaInstances: () =>
    requestJson<{ success: boolean; data: LlamaInstance[] }>('/api/wai/llama/instances'),
  createLlamaInstance: (payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; data: LlamaInstance }>('/api/wai/llama/instances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateLlamaInstance: (id: string, payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; data: LlamaInstance }>(`/api/wai/llama/instances/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteLlamaInstance: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/llama/instances/${id}`, { method: 'DELETE' }),
  startLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; data: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/start`, {
      method: 'POST',
    }),
  stopLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; data: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/stop`, {
      method: 'POST',
    }),
  restartLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; data: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/restart`, {
      method: 'POST',
    }),
  probeLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; data: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/probe`, {
      method: 'POST',
    }),
  getLlamaLogs: (id: string) =>
    requestJson<{ success: boolean; data: string[] }>(`/api/wai/llama/instances/${id}/logs`),
  registerLlamaToWeKnora: (id: string) =>
    requestJson<{ success: boolean; modelId?: string; message: string }>(
      `/api/wai/llama/instances/${id}/register-weknora`,
      { method: 'POST' },
    ),
  directLlamaChat: (payload: {
    instanceId?: string
    systemPrompt?: string
    reasoningEffort?: ReasoningEffort
    compactedSummary?: string
    kbIds?: string[]
    includeSharedSpace?: boolean
    messages: Array<{ role: string; content: string }>
  }) =>
    requestJson<{
      success: boolean
      data: {
        reply: string
        thinking?: string
        instance: string
        memoryInjectedCount?: number
        citations?: RagHit[]
        dlpTriggeredCount?: number
      }
    }>('/api/wai/llama/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Long-term memory & context compaction
  getMemory: () => requestJson<{ success: boolean; data: LongTermMemoryConfig }>('/api/wai/memory'),
  updateMemory: (
    payload: Partial<Pick<LongTermMemoryConfig, 'enabled' | 'autoExtract' | 'maxInjectItems' | 'blockUntrackedSensitive'>>,
  ) =>
    requestJson<{ success: boolean; data: LongTermMemoryConfig }>('/api/wai/memory', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  addMemoryItem: (payload: {
    content: string
    category?: MemoryItem['category']
    sourceSession?: string
    sourceDocIds?: string[]
    sourceConfidence?: 'verified' | 'untracked'
    sensitivity?: 'normal' | 'sensitive'
  }) =>
    requestJson<{ success: boolean; data: LongTermMemoryConfig; item: MemoryItem }>('/api/wai/memory/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMemoryItem: (id: string) =>
    requestJson<{ success: boolean; data: LongTermMemoryConfig }>(`/api/wai/memory/items/${id}`, {
      method: 'DELETE',
    }),

  getContextPolicy: () => requestJson<{ success: boolean; data: ContextPolicyConfig }>('/api/wai/context-policy'),
  updateContextPolicy: (payload: Partial<ContextPolicyConfig>) =>
    requestJson<{ success: boolean; data: ContextPolicyConfig }>('/api/wai/context-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  compactContext: (payload: {
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string; thinking?: string }>
    previousSummary?: string
    keepRecent?: number
  }) =>
    requestJson<{ success: boolean; data: CompactionResponse }>('/api/wai/context/compact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Ollama & Cloud Connectors
  getOllamaStatus: () =>
    requestJson<{ success: boolean; data: { available: boolean; baseUrl: string; models: any[] } }>(
      '/api/wai/ollama/status',
    ),
  listCloudConnectors: () =>
    requestJson<{ success: boolean; data: CloudConnector[] }>('/api/wai/cloud-connectors'),
  updateCloudConnector: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; data: CloudConnector }>(`/api/wai/cloud-connectors/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  syncCloudConnector: (id: string) =>
    requestJson<{ success: boolean; data: CloudConnector; message: string }>(
      `/api/wai/cloud-connectors/${id}/sync`,
      { method: 'POST' },
    ),

  weknora: {
    listModels: () => requestJson<any>('/api/v1/models'),
    listKnowledgeBases: () => requestJson<any>('/api/v1/knowledge-bases'),
    listAgents: () => requestJson<any>('/api/v1/agents'),
    listStorageBackends: () => requestJson<any>('/api/v1/storage-backends'),
    listParserEngines: () => requestJson<any>('/api/v1/system/parser-engines'),
  },
}
