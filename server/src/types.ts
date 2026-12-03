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
  embeddingProvider?: string
  embeddingDim?: number
  embeddingNormalized?: boolean
  embeddingCreatedAt?: string
}

export interface KnowledgeDocRecord {
  id: string
  kbId: string
  folderPath: string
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

// ==================== Unified Model Registry ====================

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
  apiKeyEnc?: string
  apiKeyMasked?: string
  isExternal: boolean
  ctxSize: number
  capabilities: ModelCapabilities
  isDefault: boolean
  createdAt: string
  updatedAt?: string
}

// ==================== Unified Agents, Skills & MCP ====================

export type AgentVisibility = 'private' | 'department'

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

export interface SkillReferenceDoc {
  name: string
  content: string
}

export interface SkillRecord {
  id: string
  name: string
  version: string
  description: string
  triggerHints: string[]
  markdownBody: string
  requiredTools: string[]
  references?: SkillReferenceDoc[]
  hasScripts: boolean
  scriptFiles: string[]
  scriptApproved: boolean
  scriptApprovedBy?: string
  enabled: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

export type McpTransportType = 'stdio' | 'streamable_http' | 'sse'
export type ToolRiskLevel = 'read' | 'write' | 'egress' | 'high_risk'

export interface McpServerRecord {
  id: string
  name: string
  transport: McpTransportType
  command?: string
  args?: string[]
  endpoint?: string
  envEnc?: string
  envKeys?: string[]
  authEnc?: string
  authMasked?: string
  allowedDeptIds?: string[]
  status: 'online' | 'offline' | 'error'
  lastError?: string
  lastConnectedAt?: string
  enabled: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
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

// ==================== Persistent Sessions, Attachments, Pinned Facts & Runs ====================

export interface SessionRecord {
  id: string
  ownerUserId: string
  agentId: string
  title: string
  compactedSummary: string
  compactedSourceDocIds?: string[]
  lastPrefixFingerprint: string
  createdAt: string
  updatedAt: string
}

export interface MessageRecord {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'compaction'
  content: string
  thinking?: string
  steps?: Array<{ label: string; detail: string; toolName?: string; status?: string; durationMs?: number; sanitizedArgs?: Record<string, unknown> }>
  citations?: Array<Record<string, unknown>>
  attachments?: Array<{ id: string; filename: string; mimeType: string; sizeBytes: number }>
  meta?: Record<string, unknown>
  archived: boolean
  createdAt: string
}

export interface MessageArchiveRecord {
  id: string
  sessionId: string
  ownerUserId: string
  batchLabel: string
  messageCount: number
  summaryText: string
  rawMessages: Array<{ role: string; content: string; createdAt: string }>
  contentSha256?: string
  createdAt: string
}

export interface PinnedFactRecord {
  id: string
  sessionId: string
  ownerUserId: string
  factType?: 'constraint' | 'decision' | 'reference' | 'user_note'
  content: string
  source?: string
  sourceDocIds: string[]
  securityLevel?: ClearanceLevel
  verificationStatus?: 'user_confirmed' | 'doc_verified' | 'unverified'
  createdAt: string
  updatedAt?: string
}

export interface AttachmentRecord {
  id: string
  sessionId?: string
  ownerUserId: string
  ownerDeptId: string
  filename: string
  mimeType: string
  sizeBytes: number
  storagePath: string
  parsedText: string
  tokenCount: number
  securityLevel?: ClearanceLevel
  sha256: string
  createdAt: string
}

export type AgentRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'partial_completed'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'execution_unknown'

export interface GoalVerificationResult {
  outcome: 'achieved' | 'partial' | 'insufficient_evidence' | 'failed' | 'waiting_approval' | 'cancelled' | 'timed_out' | 'execution_unknown'
  reason: string
  checkedToolReceipts: number
  citationCount: number
  missingRequirements: string[]
}

export interface ExecutionTraceSpan {
  spanId: string
  parentSpanId?: string
  runId: string
  sessionId: string
  userId: string
  agentId: string
  kind: 'run' | 'router' | 'rag' | 'skill' | 'llm' | 'tool_proposed' | 'tool_exec' | 'approval' | 'dlp' | 'verify'
  name: string
  toolCallId?: string
  status: 'ok' | 'error' | 'denied' | 'waiting_approval' | 'degraded'
  startedAt: string
  endedAt: string
  durationMs: number
  attributes?: Record<string, unknown>
}

export interface AgentRunRecord {
  id: string
  sessionId: string
  ownerUserId: string
  agentId: string
  primaryModelId: string
  mode: ExecutionMode
  status: AgentRunStatus
  turns: number
  toolCalls: number
  ttftMs?: number | null
  totalMs?: number
  promptTokens?: number
  completionTokens?: number
  cachedTokens?: number
  cacheHitRate?: number | null
  cacheSource?: string
  degradedReason?: string
  goalVerification?: GoalVerificationResult
  error?: string
  createdAt: string
  updatedAt: string
}

export interface ToolApprovalRecord {
  id: string
  runId: string
  sessionId: string
  ownerUserId: string
  agentId: string
  toolId: string
  toolName: string
  serverName: string
  riskLevel: ToolRiskLevel
  sanitizedArgs: Record<string, unknown>
  rawArgsEnc: string
  resumeStateJson: string
  idempotencyKey?: string
  status: 'waiting_approval' | 'claiming' | 'approved' | 'rejected' | 'revoked'
  resolvedBy?: string
  resolvedAt?: string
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

export interface KnowledgeBaseRecord {
  id: string
  name: string
  type: string
  desc: string
  ownerDeptId?: string
  createdBy?: string
  createdAt?: string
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
  tokenEnc?: string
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
  type: 'doc.ingest' | 'cloud.sync' | 'doc.reacl' | 'doc.reembed'
  idempotencyKey: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'dead'
  payload: Record<string, unknown>
  result?: Record<string, unknown>
  error?: string
  attempts: number
  maxAttempts: number
  progress: number
  createdBy: string
  ownerUserId: string
  ownerDeptId: string
  workerId?: string
  leaseExpiresAt?: string
  leaseVersion: number
  nextRunAt?: string
  contentSha256?: string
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

export interface QueryScopeSelection {
  includeSharedSpace?: boolean
  kbIds?: string[]
  folderPaths?: string[]
  docIds?: string[]
}
