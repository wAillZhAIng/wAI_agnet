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
  maxUses: number // 0 = unlimited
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
  /** Redundant ACL metadata pushed down to chunk level for pre-filtering */
  acl: DocumentAcl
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
  status: 'ready' | 'syncing'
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
  registeredWeKnoraModelId?: string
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

export interface MemoryItem {
  id: string
  ownerUserId: string
  content: string
  category: 'preference' | 'fact' | 'project' | 'decision'
  sourceSession?: string
  /** Document IDs this memory was derived from for read-time ACL re-verification */
  sourceDocIds: string[]
  /** Whether source lineage is reliably tracked; untracked sensitive items fail closed */
  sourceConfidence: 'verified' | 'untracked'
  sensitivity: 'normal' | 'sensitive'
  expiresAt?: string | null
  createdAt: string
}

export interface LongTermMemoryConfig {
  enabled: boolean
  autoExtract: boolean
  maxInjectItems: number
  /** Conservative invalidation for sensitive memories without reliable source tracking */
  blockUntrackedSensitive: boolean
  items: MemoryItem[]
}

export interface ContextPolicyConfig {
  autoCompactEnabled: boolean
  autoCompactThreshold: number
  keepRecentMessages: number
  outputReserveTokens: number
}

export interface CloudConnectorConfig {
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

export interface AuditLogEntry {
  id: string
  actorId: string
  actorName: string
  action: string
  target: string
  detail: string
  createdAt: string
}

export interface WaiPersistentState {
  general: WaiGeneralConfig
  agentPermissions: AgentPermissionConfig
  longTermMemory: LongTermMemoryConfig
  contextPolicy: ContextPolicyConfig
  departments: Department[]
  users: WaiUserRecord[]
  invites: DeptInviteLink[]
  documents: KnowledgeDocRecord[]
  chunks: KnowledgeChunkRecord[]
  auditLogs: AuditLogEntry[]
  llamaInstances: LlamaInstanceConfig[]
  cloudConnectors: CloudConnectorConfig[]
}
