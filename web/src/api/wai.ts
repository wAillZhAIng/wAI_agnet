export type LlamaRole = 'chat' | 'embedding' | 'rerank' | 'vlm'
export type LlamaInstanceMode = 'managed' | 'remote'
export type KvQuantType = 'f16' | 'q8_0' | 'q4_0'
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
  createdByName?: string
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
  status: 'ready' | 'processing' | 'failed'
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
  vectorScore: number
  bm25Score: number
  rerankScore?: number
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

export interface LongTermMemoryPolicy {
  enabled: boolean
  autoExtract: boolean
  maxInjectItems: number
  blockUntrackedSensitive: boolean
}

export interface LongTermMemoryState extends LongTermMemoryPolicy {
  activeCount: number
  items: MemoryItem[]
}

export interface ContextPolicyConfig {
  autoCompactEnabled: boolean
  autoCompactThreshold: number
  keepRecentMessages: number
  outputReserveTokens: number
}

export interface CompactionResponse {
  success: boolean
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
  registeredModelId?: string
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

export interface ModelConfigRecord {
  id: string
  name: string
  type: 'Chat' | 'Embedding' | 'Rerank' | 'VLM'
  source: 'llama.cpp' | 'Ollama' | 'OpenAI 兼容'
  endpoint: string
  apiKey?: string
  ctxSize?: number
  isDefault: boolean
  createdAt: string
}

export interface ParserEngineRecord {
  id: string
  name: string
  badge: string
  status: 'online' | 'offline'
  types: string[]
  desc: string
  endpoint: string
}

export interface StorageBackendRecord {
  id: string
  name: string
  provider: 'LOCAL' | 'MINIO' | 'S3' | 'OSS' | 'COS'
  meta: string
  isDefault: boolean
}

export interface CloudConnector {
  id: string
  type: string
  name: string
  description: string
  enabled: boolean
  status: 'connected' | 'idle' | 'error'
  authType: 'oauth' | 'token' | 'pat' | 'public'
  endpoint?: string
  targetRef?: string
  tokenMasked?: string
  defaultDeptId: string
  defaultSecurityLevel: ClearanceLevel
  defaultChunkMode: ChunkMode
  syncIntervalMinutes: number
  parseAttachments: boolean
  syncedDocs: number
  lastSyncAt?: string
  lastError?: string
}

export interface JobRecord {
  id: string
  type: 'doc.ingest' | 'cloud.sync' | 'doc.reacl'
  idempotencyKey: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'dead'
  payload: Record<string, unknown>
  result?: Record<string, unknown>
  error?: string
  attempts: number
  maxAttempts: number
  progress: number
  createdBy: string
  createdAt: string
  startedAt?: string
  finishedAt?: string
  updatedAt: string
}

export interface BreakerSnapshot {
  service: string
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN'
  failures: number
  failureThreshold: number
  lastFailureAt?: string
  openedUntil?: string
  totalCalls: number
  totalRejected: number
}

export interface WaiGeneralConfig {
  brandName: string
  llamaServerBin: string
  ggufDirs: string[]
  ollamaBaseUrl: string
  defaultChatModelId: string
  defaultEmbeddingModelId: string
  defaultRerankModelId: string
  defaultVlmModelId: string
}

export interface WaiSystemStatus {
  ok: boolean
  brandName: string
  version: string
  dbDialect: 'sqlite' | 'postgres'
  dbLabel: string
  llamaBin: { found: boolean; binary: string; version?: string; error?: string }
  runningLlamaCount: number
  totalLlamaCount: number
  tokenScale: number
  breakers: BreakerSnapshot[]
  jobSummary: { queued: number; running: number; completed: number; dead: number }
}

export interface AuthSessionResponse {
  success?: boolean
  token?: string
  pendingApproval?: boolean
  message?: string
  realUser: WaiUser
  effectiveUser: WaiUser
  isImpersonating: boolean
  departments?: Department[]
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
  // Public Auth & Invites
  getPublicInfo: () =>
    requestJson<{
      brandName: string
      dbLabel: string
      departments: Array<{ id: string; name: string; code: string }>
    }>('/api/wai/auth/public-info'),

  verifyInvite: (code: string) =>
    requestJson<{ valid: boolean; invite: VerifiedInviteInfo }>(
      `/api/wai/invites/verify/${encodeURIComponent(code)}`,
    ),

  register: (payload: {
    username: string
    password: string
    displayName: string
    inviteCode?: string
    primaryDeptId?: string
  }) =>
    requestJson<AuthSessionResponse>('/api/wai/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (username: string, password: string) =>
    requestJson<AuthSessionResponse>('/api/wai/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  getMe: () => requestJson<AuthSessionResponse>('/api/wai/auth/me'),

  getNetworkInfo: () =>
    requestJson<{ host: string; port: number; lanIps: string[]; lanUrls: string[]; recommendedOrigin: string }>(
      '/api/wai/network-info',
    ),

  // System Status & General Config
  getStatus: () => requestJson<WaiSystemStatus>('/api/wai/status'),
  getConfig: () =>
    requestJson<{
      general: WaiGeneralConfig
      contextPolicy: ContextPolicyConfig
      memoryPolicy: LongTermMemoryPolicy
      dbDialect: string
      dbLabel: string
    }>('/api/wai/config'),
  updateConfig: (payload: Partial<WaiGeneralConfig>) =>
    requestJson<{ success: boolean; general: WaiGeneralConfig }>('/api/wai/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Departments, Users & Invites
  listDepartments: () => requestJson<{ departments: Department[] }>('/api/wai/departments'),
  createDepartment: (payload: { name: string; code?: string; description?: string }) =>
    requestJson<{ success: boolean; department: Department }>('/api/wai/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteDepartment: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/departments/${id}`, { method: 'DELETE' }),

  listUsers: () => requestJson<{ users: WaiUser[] }>('/api/wai/users'),
  createUser: (payload: {
    username: string
    password: string
    displayName: string
    role: UserRoleCode
    clearanceLevel: ClearanceLevel
    primaryDeptId: string
    extraDeptIds?: string[]
  }) =>
    requestJson<{ success: boolean; user: WaiUser }>('/api/wai/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; user: WaiUser }>(`/api/wai/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  approveUser: (id: string, payload: { role: UserRoleCode; clearanceLevel: ClearanceLevel; primaryDeptId: string }) =>
    requestJson<{ success: boolean; user: WaiUser }>(`/api/wai/users/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/users/${id}`, { method: 'DELETE' }),

  listInvites: () => requestJson<{ invites: DeptInviteLink[] }>('/api/wai/invites'),
  createInvite: (payload: {
    deptId: string
    role: UserRoleCode
    clearanceLevel: ClearanceLevel
    maxUses?: number
    expireDays?: number
  }) =>
    requestJson<{ success: boolean; invite: DeptInviteLink }>('/api/wai/invites', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteInvite: (code: string) =>
    requestJson<{ success: boolean }>(`/api/wai/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  // Knowledge Documents, Async Ingest, ACL & Shared Space
  listDocuments: () => requestJson<{ documents: KnowledgeDocument[] }>('/api/wai/documents'),
  getSharedSpace: () =>
    requestJson<{ sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }>('/api/wai/shared-space'),
  importDocument: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; deduplicated: boolean; document: KnowledgeDocument; job: JobRecord }>(
      '/api/wai/documents',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateDocumentAcl: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; document: KnowledgeDocument }>(`/api/wai/documents/${id}/acl`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  revokeDocumentShare: (id: string, deptId?: string) =>
    requestJson<{ success: boolean; document: KnowledgeDocument; message: string }>(
      `/api/wai/documents/${id}/revoke-share`,
      { method: 'POST', body: JSON.stringify({ deptId: deptId || '' }) },
    ),
  deleteDocument: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/documents/${id}`, { method: 'DELETE' }),

  // Hybrid RAG Search & Chat
  ragSearch: (payload: { query: string; kbIds?: string[]; includeSharedSpace?: boolean; topK?: number }) =>
    requestJson<{
      success: boolean
      hits: RagHit[]
      authorizedCount: number
      retrievalEngine: string
      rerankEngine?: string
      dlpTriggeredCount: number
    }>('/api/wai/rag/search', { method: 'POST', body: JSON.stringify(payload) }),

  chat: (payload: {
    instanceId?: string
    systemPrompt?: string
    reasoningEffort?: ReasoningEffort
    contextSummary?: string
    kbIds?: string[]
    includeSharedSpace?: boolean
    useRag?: boolean
    useMemory?: boolean
    messages: Array<{ role: string; content: string }>
  }) =>
    requestJson<{
      success: boolean
      reply: string
      thinking?: string
      model: string
      citations: RagHit[]
      retrievalEngine: string
      rerankEngine?: string
      dlpTriggeredCount: number
      injectedMemoryCount: number
      promptPrefixFingerprint: string
      estimatedPromptTokens: number
      tokenScale: number
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
    }>('/api/wai/chat', { method: 'POST', body: JSON.stringify(payload) }),

  // Long-Term Memory
  getMemory: () =>
    requestJson<{ policy: LongTermMemoryPolicy; items: MemoryItem[]; activeCount: number }>('/api/wai/memory'),
  updateMemory: (payload: Partial<LongTermMemoryPolicy>) =>
    requestJson<{ success: boolean; policy: LongTermMemoryPolicy }>('/api/wai/memory', {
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
    requestJson<{ success: boolean; item: MemoryItem }>('/api/wai/memory/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMemoryItem: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/memory/items/${id}`, { method: 'DELETE' }),

  // Real Tokenizer Counting & Context Compaction
  getContextPolicy: () =>
    requestJson<{ policy: ContextPolicyConfig; tokenScale: number }>('/api/wai/context-policy'),
  updateContextPolicy: (payload: Partial<ContextPolicyConfig>) =>
    requestJson<{ success: boolean; policy: ContextPolicyConfig }>('/api/wai/context-policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  countContextTokens: (payload: { text?: string; messages?: Array<{ role: string; content: string }> }) =>
    requestJson<{ success: boolean; tokens: number; method: 'llama_tokenize' | 'bpe_calibrated'; scale: number }>(
      '/api/wai/context/count',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  compactContext: (payload: {
    messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string; thinking?: string }>
    previousSummary?: string
    keepRecent?: number
  }) =>
    requestJson<CompactionResponse>('/api/wai/context/compact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Async Jobs & Circuit Breakers
  listJobs: (limit = 40) =>
    requestJson<{ jobs: JobRecord[]; breakers: BreakerSnapshot[] }>(`/api/wai/jobs?limit=${limit}`),
  getJob: (id: string) => requestJson<{ job: JobRecord }>(`/api/wai/jobs/${id}`),

  // Models, Parsers, Storage & Cloud Connectors
  listModels: () => requestJson<{ models: ModelConfigRecord[] }>('/api/wai/models'),
  addModel: (payload: Partial<ModelConfigRecord>) =>
    requestJson<{ success: boolean; model: ModelConfigRecord }>('/api/wai/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setDefaultModel: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/models/${id}/default`, { method: 'PUT' }),
  deleteModel: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/models/${id}`, { method: 'DELETE' }),

  listParsers: () => requestJson<{ parsers: ParserEngineRecord[] }>('/api/wai/parsers'),
  updateParser: (id: string, payload: Partial<ParserEngineRecord>) =>
    requestJson<{ success: boolean; parser: ParserEngineRecord }>(`/api/wai/parsers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  listStorages: () => requestJson<{ storages: StorageBackendRecord[] }>('/api/wai/storages'),
  addStorage: (payload: Partial<StorageBackendRecord>) =>
    requestJson<{ success: boolean; storage: StorageBackendRecord }>('/api/wai/storages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  setDefaultStorage: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/storages/${id}/default`, { method: 'PUT' }),

  listCloudConnectors: () => requestJson<{ connectors: CloudConnector[] }>('/api/wai/cloud-connectors'),
  updateCloudConnector: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; connector: CloudConnector }>(`/api/wai/cloud-connectors/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  syncCloudConnector: (id: string) =>
    requestJson<{ success: boolean; deduplicated: boolean; job: JobRecord; message: string }>(
      `/api/wai/cloud-connectors/${id}/sync`,
      { method: 'POST' },
    ),

  // llama.cpp & Ollama Engines
  scanGguf: (dirs?: string[]) =>
    requestJson<{ dirs: Array<{ path: string; exists: boolean; fileCount: number }>; files: GgufFileInfo[] }>(
      '/api/wai/llama/scan-gguf',
      { method: 'POST', body: JSON.stringify(dirs ? { dirs } : {}) },
    ),
  listLlamaInstances: () => requestJson<{ instances: LlamaInstance[] }>('/api/wai/llama/instances'),
  createLlamaInstance: (payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; instance: LlamaInstance }>('/api/wai/llama/instances', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateLlamaInstance: (id: string, payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; instance: LlamaInstance }>(`/api/wai/llama/instances/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteLlamaInstance: (id: string) =>
    requestJson<{ success: boolean }>(`/api/wai/llama/instances/${id}`, { method: 'DELETE' }),
  startLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/start`, {
      method: 'POST',
    }),
  stopLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/stop`, {
      method: 'POST',
    }),
  probeLlamaInstance: (id: string) =>
    requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/probe`, {
      method: 'POST',
    }),
  getLlamaLogs: (id: string) => requestJson<{ logs: string[] }>(`/api/wai/llama/instances/${id}/logs`),
  registerLlamaModel: (id: string) =>
    requestJson<{ success: boolean; modelId: string; message: string }>(
      `/api/wai/llama/instances/${id}/register-model`,
      { method: 'POST' },
    ),

  getOllamaStatus: () =>
    requestJson<{ connected: boolean; baseUrl: string; models: any[]; error?: string }>('/api/wai/ollama/status'),
}
