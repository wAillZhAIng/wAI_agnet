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

export interface WaiUserRecord {
  id: string
  username: string
  displayName: string
  passwordHash: string
  role: UserRoleCode
  clearanceLevel: ClearanceLevel
  primaryDeptId: string
  extraDeptIds: string[]
  status: 'active' | 'pending' | 'disabled'
  invitedByCode?: string
  createdAt: string
}

export interface WaiUserPublic {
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

export interface KnowledgeChunkRecord {
  id: string
  docId: string
  kbId: string
  chunkIndex: number
  page: string
  content: string
  chunkMode: ChunkMode
  acl: DocumentAcl
  embedding?: number[]
  embeddingModel?: string
}

export interface KnowledgeDocRecord {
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
}

export interface LlamaInstanceConfig {
  id: string
  name: string
  mode: LlamaInstanceMode
  role: LlamaRole
  host: string
  port: number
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
  createdAt: string
  updatedAt: string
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
}

export interface LongTermMemoryPolicy {
  enabled: boolean
  autoExtract: boolean
  maxInjectItems: number
  blockUntrackedSensitive: boolean
}

export interface ContextPolicyConfig {
  autoCompactEnabled: boolean
  autoCompactThreshold: number
  keepRecentMessages: number
  outputReserveTokens: number
}

export interface CloudConnectorConfig {
  id: string
  type: 'feishu' | 'notion' | 'yuque' | 'dingtalk' | 'confluence' | 'github' | 'gitlab' | 'web_url'
  name: string
  description: string
  enabled: boolean
  status: 'connected' | 'idle' | 'error'
  authType: 'oauth' | 'token' | 'pat' | 'public'
  endpoint?: string
  targetRef?: string
  token?: string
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

export interface AuditLogEntry {
  id: string
  actorId: string
  actorName: string
  action: string
  target: string
  detail: string
  createdAt: string
}
