export type LlamaRole = 'chat' | 'embedding' | 'rerank' | 'vlm'
export type LlamaInstanceMode = 'managed' | 'remote'
export type KvQuantType = 'f16' | 'q8_0' | 'q4_0'
export type ReasoningEffort = 'none' | 'auto' | 'minimal' | 'low' | 'medium' | 'high' | 'max'

export type UserRoleCode = 'super_admin' | 'dept_admin' | 'contributor' | 'viewer'
export type ClearanceLevel = 1 | 2 | 3 | 4
export type ChunkMode = 'standard' | 'acl'
export type DocVisibility = 'private' | 'department' | 'shared' | 'public'
export type SharedPermissionLevel = 'ai_cite_only' | 'read_only' | 'read_download'
export type ExecutionMode = 'auto' | 'direct' | 'standard_rag' | 'agentic_rag'
export type AgentVisibility = 'private' | 'department'
export type ToolRiskLevel = 'read' | 'write' | 'egress' | 'high_risk'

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

export interface KnowledgeBaseRecord {
  id: string
  name: string
  type: string
  desc: string
  ownerDeptId?: string
  createdBy?: string
  createdAt?: string
}

export interface KnowledgeDocument {
  id: string
  kbId: string
  folderPath?: string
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
  folderPath?: string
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

export interface ModelCapabilities {
  chat: boolean
  functionCalling: boolean
  structuredOutput: boolean
  thinking: boolean
  vision: boolean
  contextWindow: number
  verified: boolean
  online: boolean
  probedAt?: string
  ttftMs?: number
  error?: string
}

export interface ModelConfigRecord {
  id: string
  name: string
  type: 'Chat' | 'Embedding' | 'Rerank' | 'VLM'
  source: 'llama.cpp' | 'Ollama' | 'OpenAI 兼容'
  endpoint: string
  modelId: string
  apiKey?: string
  apiKeyMasked?: string
  isExternal: boolean
  ctxSize: number
  capabilities: ModelCapabilities
  isDefault: boolean
  createdAt: string
}

export interface AgentConfigRecord {
  id: string
  name: string
  icon: string
  description: string
  systemPrompt: string
  primaryModelId: string
  visibility: AgentVisibility
  ownerId: string
  ownerName: string
  ownerDeptId: string
  ragEnabled: boolean
  agenticRagEnabled: boolean
  kbIds: string[]
  includeSharedSpace: boolean
  memoryEnabled: boolean
  skillIds: string[]
  mcpToolIds: string[]
  maxTurns: number
  isDefault: boolean
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface SkillRecord {
  id: string
  name: string
  version: string
  description: string
  triggerHints: string[]
  markdownBody: string
  requiredTools: string[]
  references?: Array<{ name: string; content: string }>
  hasScripts: boolean
  scriptFiles: string[]
  scriptApproved: boolean
  scriptApprovedBy?: string
  enabled: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

export interface McpServerRecord {
  id: string
  name: string
  transport: 'stdio' | 'streamable_http' | 'sse'
  command?: string
  args?: string[]
  endpoint?: string
  envKeys?: string[]
  authMasked?: string
  status: 'online' | 'offline' | 'error'
  lastError?: string
  lastConnectedAt?: string
  enabled: boolean
  createdBy: string
  createdAt: string
}

export interface McpToolRecord {
  id: string
  serverId: string
  serverName: string
  name: string
  description: string
  inputSchema: Record<string, unknown>
  riskLevel: ToolRiskLevel
  requireApproval: boolean
  enabled: boolean
}

export interface UploadedAttachment {
  id: string
  filename: string
  mimeType: string
  sizeBytes: number
  tokenCount?: number
  preview?: string
}

export interface QueryScopeSelection {
  includeSharedSpace?: boolean
  kbIds?: string[]
  folderPaths?: string[]
  docIds?: string[]
}

export interface ScopeOptionsResponse {
  sharedDocs: Array<{ id: string; name: string; ownerDeptId: string; permission: string }>
  folders: Array<{ path: string; count: number }>
  files: Array<{ id: string; kbId: string; folderPath: string; name: string; isCrossDeptShare: boolean }>
}

export interface PendingApproval {
  id: string
  runId: string
  sessionId: string
  agentId: string
  toolId: string
  toolName: string
  serverName: string
  riskLevel: ToolRiskLevel
  sanitizedArgs: Record<string, unknown>
  status: 'waiting_approval' | 'approved' | 'rejected'
  createdAt: string
}

export interface SessionRecord {
  id: string
  ownerUserId: string
  agentId: string
  title: string
  compactedSummary: string
  lastPrefixFingerprint: string
  createdAt: string
  updatedAt: string
}

export interface PinnedFactRecord {
  id: string
  sessionId: string
  content: string
  sourceDocIds: string[]
  createdAt: string
}

export interface MessageArchiveRecord {
  id: string
  sessionId: string
  batchLabel: string
  messageCount: number
  summaryText: string
  createdAt: string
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
  archivedCount: number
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
  hasPgVector?: boolean
  hasSqliteFts5?: boolean
  llamaBin: { found: boolean; binary: string; version?: string; error?: string }
  runningLlamaCount: number
  totalLlamaCount: number
  tokenScale: number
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

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) }
  if (currentAuthToken) headers['Authorization'] = `Bearer ${currentAuthToken}`
  if (currentActAsUserId) headers['X-Wai-Act-As'] = currentActAsUserId
  return headers
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = buildAuthHeaders({
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  })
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
    requestJson<{ brandName: string; dbLabel: string; departments: Array<{ id: string; name: string; code: string }> }>(
      '/api/wai/auth/public-info',
    ),
  verifyInvite: (code: string) =>
    requestJson<{ valid: boolean; invite: VerifiedInviteInfo }>(`/api/wai/invites/verify/${encodeURIComponent(code)}`),
  register: (payload: {
    username: string
    password: string
    displayName: string
    inviteCode?: string
    primaryDeptId?: string
  }) => requestJson<AuthSessionResponse>('/api/wai/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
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

  // Status & Config
  getStatus: () => requestJson<WaiSystemStatus>('/api/wai/status'),
  getConfig: () =>
    requestJson<{ general: WaiGeneralConfig; contextPolicy: ContextPolicyConfig; memoryPolicy: LongTermMemoryPolicy; dbDialect: string; dbLabel: string }>(
      '/api/wai/config',
    ),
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
  deleteDepartment: (id: string) => requestJson<{ success: boolean }>(`/api/wai/departments/${id}`, { method: 'DELETE' }),
  listUsers: () => requestJson<{ users: WaiUser[] }>('/api/wai/users'),
  createUser: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; user: WaiUser }>('/api/wai/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; user: WaiUser }>(`/api/wai/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  approveUser: (id: string, payload: { role: UserRoleCode; clearanceLevel: ClearanceLevel; primaryDeptId: string }) =>
    requestJson<{ success: boolean; user: WaiUser }>(`/api/wai/users/${id}/approve`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteUser: (id: string) => requestJson<{ success: boolean }>(`/api/wai/users/${id}`, { method: 'DELETE' }),
  listInvites: () => requestJson<{ invites: DeptInviteLink[] }>('/api/wai/invites'),
  createInvite: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; invite: DeptInviteLink }>('/api/wai/invites', { method: 'POST', body: JSON.stringify(payload) }),
  deleteInvite: (code: string) => requestJson<{ success: boolean }>(`/api/wai/invites/${encodeURIComponent(code)}`, { method: 'DELETE' }),

  // Knowledge Bases (L3/L4 Create, L4 Delete)
  listKbs: () => requestJson<{ kbs: KnowledgeBaseRecord[] }>('/api/wai/kbs'),
  createKb: (payload: { name: string; type?: string; desc?: string; ownerDeptId?: string }) =>
    requestJson<{ success: boolean; kb: KnowledgeBaseRecord }>('/api/wai/kbs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteKb: (id: string, deleteDocs = false) =>
    requestJson<{ success: boolean; deletedDocs: number }>(
      `/api/wai/kbs/${id}${deleteDocs ? '?deleteDocs=true' : ''}`,
      { method: 'DELETE' },
    ),

  // Documents, Shared Space & @ Scope Options
  listDocuments: () => requestJson<{ documents: KnowledgeDocument[] }>('/api/wai/documents'),
  getSharedSpace: () => requestJson<{ sharedWithMe: KnowledgeDocument[]; sharedByUs: KnowledgeDocument[] }>('/api/wai/shared-space'),
  getScopeOptions: () => requestJson<ScopeOptionsResponse>('/api/wai/scope-options'),
  importDocument: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; deduplicated: boolean; document: KnowledgeDocument; job: { id: string; status: string } }>(
      '/api/wai/documents',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  async uploadDocumentsBatch(params: {
    files: Array<{ file: File; relativePath?: string }>
    kbId: string
    chunkMode: ChunkMode
    ownerDeptId: string
    securityLevel: ClearanceLevel
    visibility: DocVisibility
  }): Promise<{
    success: boolean
    summary: { total: number; queued: number; deduplicated: number; skipped: number; failed: number }
    results: Array<{
      filename: string
      folderPath: string
      status: 'queued' | 'deduplicated' | 'skipped' | 'error'
      docId?: string
      jobId?: string
      reason?: string
    }>
  }> {
    const fd = new FormData()
    const relativePaths: string[] = []
    for (const item of params.files) {
      fd.append('files', item.file)
      relativePaths.push(item.relativePath || '')
    }
    fd.append('relativePaths', JSON.stringify(relativePaths))
    fd.append('kbId', params.kbId)
    fd.append('chunkMode', params.chunkMode)
    fd.append('ownerDeptId', params.ownerDeptId)
    fd.append('securityLevel', String(params.securityLevel))
    fd.append('visibility', params.visibility)

    const res = await fetch('/api/wai/documents/upload-batch', {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: fd,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.message || `批量上传失败 (HTTP ${res.status})`)
    return data
  },
  importDocumentUrls: (payload: {
    urls: string[]
    kbId: string
    chunkMode: ChunkMode
    ownerDeptId: string
    securityLevel: ClearanceLevel
    visibility: DocVisibility
  }) =>
    requestJson<{
      success: boolean
      summary: { total: number; queued: number; deduplicated: number; failed: number }
      results: Array<{
        url: string
        title?: string
        folderPath?: string
        status: 'queued' | 'deduplicated' | 'error'
        docId?: string
        jobId?: string
        reason?: string
      }>
    }>('/api/wai/documents/import-urls', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDocumentAcl: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; document: KnowledgeDocument }>(`/api/wai/documents/${id}/acl`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  revokeDocumentShare: (id: string, deptId?: string) =>
    requestJson<{ success: boolean; document: KnowledgeDocument; message: string }>(`/api/wai/documents/${id}/revoke-share`, {
      method: 'POST',
      body: JSON.stringify({ deptId: deptId || '' }),
    }),
  deleteDocument: (id: string) => requestJson<{ success: boolean }>(`/api/wai/documents/${id}`, { method: 'DELETE' }),

  // Unified Models
  listModels: () => requestJson<{ models: ModelConfigRecord[] }>('/api/wai/models'),
  discoverRemoteModels: (endpoint: string, apiKey?: string) =>
    requestJson<{ success: boolean; modelIds: string[] }>('/api/wai/models/discover', {
      method: 'POST',
      body: JSON.stringify({ endpoint, apiKey }),
    }),
  addModel: (payload: Partial<ModelConfigRecord> & { autoProbe?: boolean }) =>
    requestJson<{ success: boolean; model: ModelConfigRecord }>('/api/wai/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  probeModel: (id: string) =>
    requestJson<{ success: boolean; capabilities: ModelCapabilities; model: ModelConfigRecord }>(`/api/wai/models/${id}/probe`, {
      method: 'POST',
    }),
  setDefaultModel: (id: string) => requestJson<{ success: boolean }>(`/api/wai/models/${id}/default`, { method: 'PUT' }),
  deleteModel: (id: string) => requestJson<{ success: boolean }>(`/api/wai/models/${id}`, { method: 'DELETE' }),

  // Unified Agents
  listAgents: () => requestJson<{ agents: AgentConfigRecord[] }>('/api/wai/agents'),
  createAgent: (payload: Partial<AgentConfigRecord>) =>
    requestJson<{ success: boolean; agent: AgentConfigRecord }>('/api/wai/agents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAgent: (id: string, payload: Partial<AgentConfigRecord>) =>
    requestJson<{ success: boolean; agent: AgentConfigRecord }>(`/api/wai/agents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  duplicateAgent: (id: string) =>
    requestJson<{ success: boolean; agent: AgentConfigRecord }>(`/api/wai/agents/${id}/duplicate`, { method: 'POST' }),
  deleteAgent: (id: string) => requestJson<{ success: boolean }>(`/api/wai/agents/${id}`, { method: 'DELETE' }),

  // Skills
  listSkills: () => requestJson<{ skills: SkillRecord[] }>('/api/wai/skills'),
  createSkill: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; skill: SkillRecord }>('/api/wai/skills', { method: 'POST', body: JSON.stringify(payload) }),
  async importSkillZip(file: File): Promise<{ success: boolean; skill: SkillRecord }> {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch('/api/wai/skills/import-zip', {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: fd,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.message || `导入 Skill ZIP 失败 (HTTP ${res.status})`)
    return data
  },
  updateSkill: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; skill: SkillRecord }>(`/api/wai/skills/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  approveSkillScripts: (id: string, approved: boolean) =>
    requestJson<{ success: boolean; skill: SkillRecord }>(`/api/wai/skills/${id}/approve-scripts`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    }),
  deleteSkill: (id: string) => requestJson<{ success: boolean }>(`/api/wai/skills/${id}`, { method: 'DELETE' }),

  // MCP Servers & Tool-Level Permissions
  listMcp: () => requestJson<{ servers: McpServerRecord[]; tools: McpToolRecord[] }>('/api/wai/mcp/servers'),
  createMcpServer: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; server: McpServerRecord; tools: McpToolRecord[]; error?: string }>(
      '/api/wai/mcp/servers',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateMcpServer: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; server: McpServerRecord; tools: McpToolRecord[]; error?: string }>(
      `/api/wai/mcp/servers/${id}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    ),
  discoverMcpServer: (id: string) =>
    requestJson<{ success: boolean; server: McpServerRecord; tools: McpToolRecord[]; error?: string }>(
      `/api/wai/mcp/servers/${id}/discover`,
      { method: 'POST' },
    ),
  deleteMcpServer: (id: string) => requestJson<{ success: boolean }>(`/api/wai/mcp/servers/${id}`, { method: 'DELETE' }),
  updateMcpTool: (id: string, payload: { riskLevel?: ToolRiskLevel; requireApproval?: boolean; enabled?: boolean }) =>
    requestJson<{ success: boolean; tool: McpToolRecord }>(`/api/wai/mcp/tools/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Persistent Sessions, Pinned Facts, Archives & Attachments
  listSessions: () => requestJson<{ sessions: SessionRecord[] }>('/api/wai/sessions'),
  createSession: (payload: { agentId?: string; title?: string }) =>
    requestJson<{ success: boolean; session: SessionRecord }>('/api/wai/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSessionDetail: (id: string) =>
    requestJson<{ session: SessionRecord; messages: any[]; pinnedFacts: PinnedFactRecord[]; archives: MessageArchiveRecord[] }>(
      `/api/wai/sessions/${id}`,
    ),
  renameSession: (id: string, title: string) =>
    requestJson<{ success: boolean; session: SessionRecord }>(`/api/wai/sessions/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ title }),
    }),
  deleteSession: (id: string) => requestJson<{ success: boolean }>(`/api/wai/sessions/${id}`, { method: 'DELETE' }),
  addPinnedFact: (sessionId: string, content: string) =>
    requestJson<{ success: boolean; fact: PinnedFactRecord }>(`/api/wai/sessions/${sessionId}/pinned-facts`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  deletePinnedFact: (sessionId: string, factId: string) =>
    requestJson<{ success: boolean }>(`/api/wai/sessions/${sessionId}/pinned-facts/${factId}`, { method: 'DELETE' }),

  async uploadAttachment(file: File, sessionId?: string): Promise<UploadedAttachment> {
    const fd = new FormData()
    fd.append('file', file)
    if (sessionId) fd.append('sessionId', sessionId)
    const res = await fetch('/api/wai/attachments', {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: fd,
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.message || `上传失败 (HTTP ${res.status})`)
    return data.attachment as UploadedAttachment
  },

  // Unified Agent Chat (JSON + SSE Stream), Cancel & Approvals
  chat: (payload: Record<string, unknown>) =>
    requestJson<any>('/api/wai/chat', { method: 'POST', body: JSON.stringify(payload) }),

  async chatStream(
    payload: Record<string, unknown>,
    handlers: {
      onRun?: (info: { runId: string; sessionId: string; mode: string }) => void
      onStep?: (step: any) => void
      onToken?: (delta: string) => void
      onThinking?: (delta: string) => void
      onApproval?: (approval: PendingApproval) => void
      onDone?: (outcome: any) => void
      onError?: (msg: string) => void
    },
    signal?: AbortSignal,
  ) {
    const res = await fetch('/api/wai/chat/stream', {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.message || `HTTP ${res.status}`)
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let currentEvent = 'message'

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() || ''
      for (const line of lines) {
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          const raw = line.slice(5).trim()
          if (!raw) continue
          try {
            const parsed = JSON.parse(raw)
            if (currentEvent === 'run') handlers.onRun?.(parsed)
            else if (currentEvent === 'step') handlers.onStep?.(parsed)
            else if (currentEvent === 'token') handlers.onToken?.(parsed.delta || '')
            else if (currentEvent === 'thinking') handlers.onThinking?.(parsed.delta || '')
            else if (currentEvent === 'approval') handlers.onApproval?.(parsed)
            else if (currentEvent === 'done') handlers.onDone?.(parsed)
            else if (currentEvent === 'error') handlers.onError?.(parsed.message || '执行异常')
          } catch {}
        }
      }
    }
  },

  cancelRun: (runId: string) => requestJson<{ success: boolean }>(`/api/wai/runs/${runId}/cancel`, { method: 'POST' }),
  listApprovals: () => requestJson<{ approvals: PendingApproval[] }>('/api/wai/approvals'),
  resolveApproval: (id: string, decision: 'approved' | 'rejected') =>
    requestJson<any>(`/api/wai/approvals/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),

  // Memory & Context
  getMemory: () => requestJson<{ policy: LongTermMemoryPolicy; items: MemoryItem[]; activeCount: number }>('/api/wai/memory'),
  updateMemory: (payload: Partial<LongTermMemoryPolicy>) =>
    requestJson<{ success: boolean; policy: LongTermMemoryPolicy }>('/api/wai/memory', { method: 'PUT', body: JSON.stringify(payload) }),
  addMemoryItem: (payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; item: MemoryItem }>('/api/wai/memory/items', { method: 'POST', body: JSON.stringify(payload) }),
  deleteMemoryItem: (id: string) => requestJson<{ success: boolean }>(`/api/wai/memory/items/${id}`, { method: 'DELETE' }),
  getContextPolicy: () => requestJson<{ policy: ContextPolicyConfig; tokenScale: number }>('/api/wai/context-policy'),
  updateContextPolicy: (payload: Partial<ContextPolicyConfig>) =>
    requestJson<{ success: boolean; policy: ContextPolicyConfig }>('/api/wai/context-policy', { method: 'PUT', body: JSON.stringify(payload) }),
  countContextTokens: (payload: { text?: string; messages?: Array<{ role: string; content: string }> }) =>
    requestJson<{ success: boolean; tokens: number; method: string; scale: number }>('/api/wai/context/count', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  compactContext: (payload: Record<string, unknown>) =>
    requestJson<CompactionResponse>('/api/wai/context/compact', { method: 'POST', body: JSON.stringify(payload) }),

  // Parsers, Storage, Cloud Connectors, Engines & Admin Telemetry
  listParsers: () => requestJson<{ parsers: ParserEngineRecord[] }>('/api/wai/parsers'),
  updateParser: (id: string, payload: Partial<ParserEngineRecord>) =>
    requestJson<{ success: boolean; parser: ParserEngineRecord }>(`/api/wai/parsers/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  listStorages: () => requestJson<{ storages: StorageBackendRecord[] }>('/api/wai/storages'),
  addStorage: (payload: Partial<StorageBackendRecord>) =>
    requestJson<{ success: boolean; storage: StorageBackendRecord }>('/api/wai/storages', { method: 'POST', body: JSON.stringify(payload) }),
  updateStorage: (id: string, payload: Partial<StorageBackendRecord>) =>
    requestJson<{ success: boolean; storage: StorageBackendRecord }>(`/api/wai/storages/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  setDefaultStorage: (id: string) => requestJson<{ success: boolean }>(`/api/wai/storages/${id}/default`, { method: 'PUT' }),
  deleteStorage: (id: string) => requestJson<{ success: boolean }>(`/api/wai/storages/${id}`, { method: 'DELETE' }),
  listCloudConnectors: () => requestJson<{ connectors: CloudConnector[] }>('/api/wai/cloud-connectors'),
  updateCloudConnector: (id: string, payload: Record<string, unknown>) =>
    requestJson<{ success: boolean; connector: CloudConnector }>(`/api/wai/cloud-connectors/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  syncCloudConnector: (id: string) =>
    requestJson<{ success: boolean; deduplicated: boolean; message: string }>(`/api/wai/cloud-connectors/${id}/sync`, { method: 'POST' }),

  scanGguf: (dirs?: string[]) =>
    requestJson<{ dirs: Array<{ path: string; exists: boolean; fileCount: number }>; files: GgufFileInfo[] }>(
      '/api/wai/llama/scan-gguf',
      { method: 'POST', body: JSON.stringify(dirs ? { dirs } : {}) },
    ),
  listLlamaInstances: () => requestJson<{ instances: LlamaInstance[] }>('/api/wai/llama/instances'),
  createLlamaInstance: (payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; instance: LlamaInstance }>('/api/wai/llama/instances', { method: 'POST', body: JSON.stringify(payload) }),
  updateLlamaInstance: (id: string, payload: Partial<LlamaInstance>) =>
    requestJson<{ success: boolean; instance: LlamaInstance }>(`/api/wai/llama/instances/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteLlamaInstance: (id: string) => requestJson<{ success: boolean }>(`/api/wai/llama/instances/${id}`, { method: 'DELETE' }),
  startLlamaInstance: (id: string) => requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/start`, { method: 'POST' }),
  stopLlamaInstance: (id: string) => requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/stop`, { method: 'POST' }),
  probeLlamaInstance: (id: string) => requestJson<{ success: boolean; runtime: LlamaRuntimeState }>(`/api/wai/llama/instances/${id}/probe`, { method: 'POST' }),
  getLlamaLogs: (id: string) => requestJson<{ logs: string[] }>(`/api/wai/llama/instances/${id}/logs`),
  registerLlamaModel: (id: string) =>
    requestJson<{ success: boolean; modelId: string; message: string }>(`/api/wai/llama/instances/${id}/register-model`, { method: 'POST' }),
  getOllamaStatus: () => requestJson<{ connected: boolean; baseUrl: string; models: any[]; error?: string }>('/api/wai/ollama/status'),

  // Admin Telemetry & Eval
  getAdminTelemetry: () => requestJson<any>('/api/wai/admin/telemetry'),
  runRetrievalEval: (samples: Array<{ query: string; expectedDocIds: string[] }>, topK = 5) =>
    requestJson<any>('/api/wai/admin/eval/retrieval', { method: 'POST', body: JSON.stringify({ samples, topK }) }),
  runLoadBenchmark: (queries: string[], concurrency = 8, iterations = 32) =>
    requestJson<any>('/api/wai/admin/eval/benchmark', { method: 'POST', body: JSON.stringify({ queries, concurrency, iterations }) }),
}
