import crypto from 'node:crypto'
import { db } from './db.js'
import { decryptSecret, encryptSecret, maskSecret, sanitizeForLog } from './security/crypto.js'
import type {
  AgentConfigRecord,
  AgentRunRecord,
  AttachmentRecord,
  AuditLogEntry,
  CloudConnectorConfig,
  ContextPolicyConfig,
  Department,
  DeptInviteLink,
  DocumentAcl,
  ExecutionTraceSpan,
  KnowledgeBaseRecord,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  LlamaInstanceConfig,
  LongTermMemoryPolicy,
  McpServerRecord,
  McpToolRecord,
  MemoryItem,
  MessageArchiveRecord,
  MessageRecord,
  ModelCapabilities,
  ModelConfigRecord,
  ParserEngineRecord,
  PinnedFactRecord,
  SessionRecord,
  SkillRecord,
  StorageBackendRecord,
  ToolApprovalRecord,
  WaiGeneralConfig,
  WaiUserRecord,
} from './types.js'

function hashInitialPassword(password: string): string {
  const salt = crypto.randomBytes(12).toString('hex')
  const derived = crypto.scryptSync(password, salt, 32).toString('hex')
  return `${salt}:${derived}`
}

function defaultGeneral(): WaiGeneralConfig {
  const envDirs = (process.env.GGUF_MODELS_DIR || './models/gguf')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
  return {
    brandName: 'wAi',
    llamaServerBin: process.env.LLAMA_SERVER_BIN || 'llama-server',
    ggufDirs: envDirs,
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    defaultChatModelId: 'm-local-chat',
    defaultEmbeddingModelId: 'm-local-embed',
    defaultRerankModelId: 'm-local-rerank',
    defaultVlmModelId: '',
  }
}

function defaultMemoryPolicy(): LongTermMemoryPolicy {
  return {
    enabled: true,
    autoExtract: true,
    maxInjectItems: 12,
    blockUntrackedSensitive: true,
  }
}

function defaultContextPolicy(): ContextPolicyConfig {
  return {
    autoCompactEnabled: true,
    autoCompactThreshold: 0.8,
    keepRecentMessages: 4,
    outputReserveTokens: 2048,
  }
}

function defaultCapabilities(ctxSize = 32768, type: ModelConfigRecord['type'] = 'Chat'): ModelCapabilities {
  return {
    chat: type === 'Chat' || type === 'VLM',
    functionCalling: false,
    structuredOutput: false,
    thinking: false,
    vision: type === 'VLM',
    contextWindow: ctxSize,
    verified: false,
    online: false,
  }
}

function defaultLlamaInstances(now: string): LlamaInstanceConfig[] {
  return [
    {
      id: 'llama-chat-default',
      name: '主推理节点 (Chat)',
      mode: 'managed',
      role: 'chat',
      host: '127.0.0.1',
      port: 8081,
      ggufPath: '',
      mmprojPath: '',
      gpuLayers: 99,
      ctxSize: 32768,
      parallelSlots: 4,
      flashAttn: true,
      kvQuant: 'q8_0',
      apiKey: '',
      extraArgs: '',
      autoStart: false,
      registeredModelId: 'm-local-chat',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'llama-embed-default',
      name: '向量化节点 (Embedding)',
      mode: 'managed',
      role: 'embedding',
      host: '127.0.0.1',
      port: 8082,
      ggufPath: '',
      gpuLayers: 99,
      ctxSize: 8192,
      parallelSlots: 8,
      flashAttn: true,
      kvQuant: 'f16',
      apiKey: '',
      extraArgs: '',
      autoStart: false,
      registeredModelId: 'm-local-embed',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'llama-rerank-default',
      name: '重排节点 (Rerank)',
      mode: 'managed',
      role: 'rerank',
      host: '127.0.0.1',
      port: 8083,
      ggufPath: '',
      gpuLayers: 99,
      ctxSize: 8192,
      parallelSlots: 8,
      flashAttn: true,
      kvQuant: 'f16',
      apiKey: '',
      extraArgs: '',
      autoStart: false,
      registeredModelId: 'm-local-rerank',
      createdAt: now,
      updatedAt: now,
    },
  ]
}

function defaultParsers(): ParserEngineRecord[] {
  return [
    {
      id: 'p-builtin',
      name: '内置文档解析器',
      badge: '默认',
      status: 'online',
      types: ['PDF', 'DOCX', 'XLSX', 'PPTX', 'MD', 'TXT', 'CSV', 'JSON', 'PNG/JPG'],
      desc: '零外部依赖本地多格式文档、表格、演示文稿与结构化分块解析。',
      endpoint: 'builtin://local-parser',
    },
    {
      id: 'p-mineru',
      name: 'MinerU 本地深度解析',
      badge: '高精度',
      status: 'online',
      types: ['复杂 PDF', '论文公式', '双栏排版', '跨页表格'],
      desc: '面向复杂版面 PDF、财报与学术论文，精准还原 Markdown 与公式。',
      endpoint: 'http://127.0.0.1:8000',
    },
    {
      id: 'p-paddle',
      name: 'PaddleOCR-VL',
      badge: '视觉 OCR',
      status: 'online',
      types: ['扫描件 PDF', 'PNG/JPG', '合同图片'],
      desc: '多语言视觉版面识别，专治扫描版 PDF 与图片文档文字提取。',
      endpoint: 'http://127.0.0.1:8090',
    },
  ]
}

function defaultStorages(): StorageBackendRecord[] {
  return [
    { id: 'st-local', name: '本地高速存储', provider: 'LOCAL', meta: './data/storage', isDefault: true },
    { id: 'st-minio', name: '内网 MinIO', provider: 'MINIO', meta: '127.0.0.1:9000 · bucket: wai-docs', isDefault: false },
    { id: 'st-oss', name: '阿里云 OSS', provider: 'OSS', meta: 'oss-cn-hangzhou · bucket: wai-archive', isDefault: false },
  ]
}

function defaultKnowledgeBases(): KnowledgeBaseRecord[] {
  return [
    { id: 'kb-1', name: '核心业务与架构文档库', type: '文档库', desc: '支持普通 Chunk 与 ACL 权限切片双模式' },
    { id: 'kb-2', name: '研发技术 Wiki', type: 'Wiki', desc: '对接 GitHub、GitLab、语雀、Confluence 与内部技术文档' },
    { id: 'kb-3', name: '公开指南与 FAQ 库', type: 'FAQ', desc: '全员公开的员工手册与高频标准问答' },
  ]
}

function defaultCloudConnectors(): CloudConnectorConfig[] {
  return [
    {
      id: 'cc-github',
      type: 'github',
      name: 'GitHub 仓库文档',
      description: '通过 GitHub REST API 真实拉取仓库 README 与 docs/*.md 文档并向量化入库',
      enabled: true,
      status: 'idle',
      authType: 'pat',
      endpoint: 'https://api.github.com',
      targetRef: 'owner/repo',
      defaultDeptId: 'dept-rd',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 60,
      parseAttachments: false,
      syncedDocs: 0,
    },
    {
      id: 'cc-gitlab',
      type: 'gitlab',
      name: 'GitLab 仓库文档',
      description: '通过 GitLab API v4 拉取私有/自建仓库文档树与 Markdown 文件',
      enabled: false,
      status: 'idle',
      authType: 'pat',
      endpoint: 'https://gitlab.com/api/v4',
      targetRef: '',
      defaultDeptId: 'dept-rd',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 60,
      parseAttachments: false,
      syncedDocs: 0,
    },
    {
      id: 'cc-notion',
      type: 'notion',
      name: 'Notion Workspace',
      description: '调用 Notion Search & Blocks API 真实拉取授权页面并转为结构化文本入库',
      enabled: true,
      status: 'idle',
      authType: 'token',
      endpoint: 'https://api.notion.com/v1',
      targetRef: '',
      defaultDeptId: 'dept-product',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 60,
      parseAttachments: true,
      syncedDocs: 0,
    },
    {
      id: 'cc-confluence',
      type: 'confluence',
      name: 'Confluence',
      description: '调用 Confluence REST API 拉取指定 Space 页面正文并解析入库',
      enabled: false,
      status: 'idle',
      authType: 'pat',
      endpoint: '',
      targetRef: 'ARCH',
      defaultDeptId: 'dept-rd',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 120,
      parseAttachments: true,
      syncedDocs: 0,
    },
    {
      id: 'cc-feishu',
      type: 'feishu',
      name: '飞书云文档 / 知识库',
      description: '调用飞书 OpenAPI 拉取指定文档/知识库纯文本内容并自动绑定部门 ACL',
      enabled: false,
      status: 'idle',
      authType: 'oauth',
      endpoint: 'https://open.feishu.cn/open-apis',
      targetRef: '',
      defaultDeptId: 'dept-product',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 30,
      parseAttachments: true,
      syncedDocs: 0,
    },
    {
      id: 'cc-yuque',
      type: 'yuque',
      name: '语雀知识库',
      description: '调用语雀 OpenAPI v2 拉取团队知识库文档列表与 Markdown 正文',
      enabled: false,
      status: 'idle',
      authType: 'token',
      endpoint: 'https://www.yuque.com/api/v2',
      targetRef: 'group/book',
      defaultDeptId: 'dept-rd',
      defaultSecurityLevel: 2,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 60,
      parseAttachments: true,
      syncedDocs: 0,
    },
    {
      id: 'cc-web',
      type: 'web_url',
      name: '网页 / 在线文档 URL 抓取',
      description: '直接抓取公开或内网网页 / Markdown / RSS 链接，提取正文并异步切分向量化',
      enabled: true,
      status: 'idle',
      authType: 'public',
      endpoint: '',
      targetRef: '',
      defaultDeptId: 'dept-rd',
      defaultSecurityLevel: 1,
      defaultChunkMode: 'acl',
      syncIntervalMinutes: 120,
      parseAttachments: false,
      syncedDocs: 0,
    },
  ]
}

class Repository {
  async init() {
    await db.init()
    const now = new Date().toISOString()

    await this.ensureKv('general', defaultGeneral())
    await this.ensureKv('memory_policy', defaultMemoryPolicy())
    await this.ensureKv('context_policy', defaultContextPolicy())
    await this.ensureKv('llama_instances', defaultLlamaInstances(now))
    await this.ensureKv('parsers', defaultParsers())
    await this.ensureKv('storages', defaultStorages())
    await this.ensureKv('knowledge_bases', defaultKnowledgeBases())
    await this.ensureKv('cloud_connectors', defaultCloudConnectors())

    // Seed departments if empty
    const deptCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_departments`)
    if (!deptCount || Number(deptCount.c) === 0) {
      const seedDepts = [
        { id: 'dept-rd', name: '研发中心', code: 'RD', description: '架构研发、AI 引擎与平台工程' },
        { id: 'dept-product', name: '产品部', code: 'PROD', description: '产品规划、需求设计与交付' },
        { id: 'dept-finance', name: '财务部', code: 'FIN', description: '预算审批、采购报价与薪酬管理' },
        { id: 'dept-marketing', name: '市场部', code: 'MKT', description: '品牌传播、客户案例与市场推广' },
        { id: 'dept-legal', name: '法务部', code: 'LEGAL', description: '合同合规与知识产权审计' },
      ]
      for (const d of seedDepts) {
        await db.run(
          `INSERT INTO wai_departments (id, name, code, description, created_at) VALUES (?, ?, ?, ?, ?)`,
          [d.id, d.name, d.code, d.description, now],
        )
      }
    }

    // Seed super_admin if empty (in production require WAI_INITIAL_ADMIN_PASSWORD or one-time bootstrap!)
    const userCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_users`)
    if (!userCount || Number(userCount.c) === 0) {
      const envPass = (process.env.WAI_INITIAL_ADMIN_PASSWORD || '').trim()
      if (process.env.NODE_ENV === 'production' && (!envPass || envPass === 'admin123' || envPass.length < 10)) {
        console.warn(
          '[wAi Security] 生产环境未配置强口令 WAI_INITIAL_ADMIN_PASSWORD（>=10字符），已跳过默认弱密码初始化，请通过 POST /api/wai/auth/bootstrap 完成一次性管理员初始化。',
        )
      } else {
        const initPass = envPass || 'admin123'
        await db.run(
          `INSERT INTO wai_users (id, username, display_name, password_hash, role, clearance_level, primary_dept_id, extra_dept_ids_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
          ['u-admin', 'admin', '系统管理员', hashInitialPassword(initPass), 'super_admin', 4, 'dept-rd', '[]', now],
        )
        await this.addAudit('u-admin', '系统管理员', 'system.init', db.label, '初始化数据库与超级管理员账号')
      }
    }

    // Seed unified wai_models table if empty
    const modelCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_models`)
    if (!modelCount || Number(modelCount.c) === 0) {
      const seedModels: ModelConfigRecord[] = [
        {
          id: 'm-local-chat',
          name: 'local-gguf-chat',
          type: 'Chat',
          source: 'llama.cpp',
          endpoint: 'http://127.0.0.1:8081/v1',
          modelId: 'local-gguf-chat',
          isExternal: false,
          ctxSize: 32768,
          capabilities: defaultCapabilities(32768, 'Chat'),
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'm-local-embed',
          name: 'bge-m3-gguf',
          type: 'Embedding',
          source: 'llama.cpp',
          endpoint: 'http://127.0.0.1:8082/v1',
          modelId: 'bge-m3-gguf',
          isExternal: false,
          ctxSize: 8192,
          capabilities: defaultCapabilities(8192, 'Embedding'),
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'm-local-rerank',
          name: 'bge-reranker-v2-m3',
          type: 'Rerank',
          source: 'llama.cpp',
          endpoint: 'http://127.0.0.1:8083/v1',
          modelId: 'bge-reranker-v2-m3',
          isExternal: false,
          ctxSize: 8192,
          capabilities: defaultCapabilities(8192, 'Rerank'),
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        },
      ]
      for (const m of seedModels) await this.upsertModel(m)
    }

    // Seed 1 default general Agent if empty
    const agentCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_agents`)
    if (!agentCount || Number(agentCount.c) === 0) {
      await this.upsertAgent({
        id: 'agent-default',
        name: '通用知识助手',
        icon: '✦',
        description: '',
        systemPrompt:
          '你是 wAi 企业知识库智能助手。请严格基于用户提供的授权参考资料、附件或工具结果作答，在结论后使用 [1]、[2] 标注来源引用；如资料未涉及请诚实说明，禁止编造。',
        primaryModelId: 'm-local-chat',
        visibility: 'department',
        ownerId: 'u-admin',
        ownerName: '系统管理员',
        ownerDeptId: 'dept-rd',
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
        createdAt: now,
        updatedAt: now,
      })
    }
  }

  private async ensureKv<T>(key: string, fallback: T): Promise<T> {
    const row = await db.get<{ v: string }>(`SELECT v FROM wai_kv WHERE k = ?`, [key])
    if (row) return JSON.parse(row.v) as T
    const now = new Date().toISOString()
    await db.run(`INSERT INTO wai_kv (k, v, updated_at) VALUES (?, ?, ?)`, [key, JSON.stringify(fallback), now])
    return fallback
  }

  async getKv<T>(key: string, fallback: T): Promise<T> {
    const row = await db.get<{ v: string }>(`SELECT v FROM wai_kv WHERE k = ?`, [key])
    if (!row) return fallback
    try {
      return JSON.parse(row.v) as T
    } catch {
      return fallback
    }
  }

  async setKv<T>(key: string, value: T): Promise<T> {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_kv (k, v, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), now],
    )
    return value
  }

  // ---- Configs ----
  getGeneral = () => this.getKv<WaiGeneralConfig>('general', defaultGeneral())
  setGeneral = (v: WaiGeneralConfig) => this.setKv('general', v)

  getMemoryPolicy = () => this.getKv<LongTermMemoryPolicy>('memory_policy', defaultMemoryPolicy())
  setMemoryPolicy = (v: LongTermMemoryPolicy) => this.setKv('memory_policy', v)

  getContextPolicy = () => this.getKv<ContextPolicyConfig>('context_policy', defaultContextPolicy())
  setContextPolicy = (v: ContextPolicyConfig) => this.setKv('context_policy', v)

  getLlamaInstances = () => this.getKv<LlamaInstanceConfig[]>('llama_instances', [])
  setLlamaInstances = (v: LlamaInstanceConfig[]) => this.setKv('llama_instances', v)

  getParsers = () => this.getKv<ParserEngineRecord[]>('parsers', defaultParsers())
  setParsers = (v: ParserEngineRecord[]) => this.setKv('parsers', v)

  getStorages = () => this.getKv<StorageBackendRecord[]>('storages', defaultStorages())
  setStorages = (v: StorageBackendRecord[]) => this.setKv('storages', v)

  getKnowledgeBases = () => this.getKv<KnowledgeBaseRecord[]>('knowledge_bases', defaultKnowledgeBases())
  setKnowledgeBases = (v: KnowledgeBaseRecord[]) => this.setKv('knowledge_bases', v)

  getCloudConnectors = () => this.getKv<CloudConnectorConfig[]>('cloud_connectors', defaultCloudConnectors())
  setCloudConnectors = (v: CloudConnectorConfig[]) => this.setKv('cloud_connectors', v)

  // ---- Unified Model Registry (Single Source of Truth) ----
  private rowToModel(r: any, includePlainKey = false): ModelConfigRecord {
    const plain = decryptSecret(r.api_key_enc || '')
    const caps: ModelCapabilities = {
      ...defaultCapabilities(Number(r.ctx_size || 32768), r.type),
      ...(r.capabilities_json ? JSON.parse(r.capabilities_json) : {}),
    }
    return {
      id: r.id,
      name: r.name,
      type: r.type,
      source: r.source,
      endpoint: r.endpoint,
      modelId: r.model_id || r.name,
      apiKey: includePlainKey ? plain : undefined,
      apiKeyMasked: maskSecret(plain),
      isExternal: Boolean(r.is_external),
      ctxSize: Number(r.ctx_size || 32768),
      capabilities: caps,
      isDefault: Boolean(r.is_default),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async listModels(includePlainKey = false): Promise<ModelConfigRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_models ORDER BY is_default DESC, created_at DESC`)
    return rows.map((r) => this.rowToModel(r, includePlainKey))
  }

  async findModel(id: string, includePlainKey = false): Promise<ModelConfigRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_models WHERE id = ?`, [id])
    return row ? this.rowToModel(row, includePlainKey) : undefined
  }

  async upsertModel(m: ModelConfigRecord) {
    const now = new Date().toISOString()
    const existing = await db.get<{ api_key_enc: string }>(`SELECT api_key_enc FROM wai_models WHERE id = ?`, [m.id])
    const keyEnc =
      m.apiKey !== undefined && m.apiKey !== '' && !m.apiKey.startsWith('••••')
        ? encryptSecret(m.apiKey)
        : m.apiKeyEnc || existing?.api_key_enc || ''
    await db.transaction(async (tx) => {
      if (m.isDefault) {
        await tx.run(`UPDATE wai_models SET is_default = 0 WHERE type = ?`, [m.type])
      }
      await tx.run(
        `INSERT INTO wai_models (id, name, type, source, endpoint, model_id, api_key_enc, is_external, ctx_size, capabilities_json, is_default, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name,
           type = excluded.type,
           source = excluded.source,
           endpoint = excluded.endpoint,
           model_id = excluded.model_id,
           api_key_enc = excluded.api_key_enc,
           is_external = excluded.is_external,
           ctx_size = excluded.ctx_size,
           capabilities_json = excluded.capabilities_json,
           is_default = excluded.is_default,
           updated_at = excluded.updated_at`,
        [
          m.id,
          m.name,
          m.type,
          m.source,
          m.endpoint,
          m.modelId || m.name,
          keyEnc,
          m.isExternal ? 1 : 0,
          m.ctxSize || 32768,
          JSON.stringify(m.capabilities || defaultCapabilities(m.ctxSize, m.type)),
          m.isDefault ? 1 : 0,
          m.createdAt || now,
          now,
        ],
      )
    })
  }

  async setDefaultModel(id: string) {
    const target = await this.findModel(id)
    if (!target) return false
    await db.transaction(async (tx) => {
      await tx.run(`UPDATE wai_models SET is_default = 0 WHERE type = ?`, [target.type])
      await tx.run(`UPDATE wai_models SET is_default = 1, updated_at = ? WHERE id = ?`, [new Date().toISOString(), id])
    })
    return true
  }

  async deleteModel(id: string) {
    await db.run(`DELETE FROM wai_models WHERE id = ?`, [id])
  }

  // Legacy compat wrapper used by llamaManager
  getModels = () => this.listModels(true)

  // ---- Unified Agents ----
  private rowToAgent(r: any): AgentConfigRecord {
    return {
      id: r.id,
      name: r.name,
      icon: r.icon || '✦',
      description: r.description || '',
      systemPrompt: r.system_prompt || '',
      primaryModelId: r.primary_model_id || '',
      visibility: r.visibility === 'department' ? 'department' : 'private',
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      ownerDeptId: r.owner_dept_id,
      ragEnabled: Boolean(r.rag_enabled),
      agenticRagEnabled: Boolean(r.agentic_rag_enabled),
      kbIds: JSON.parse(r.kb_ids_json || '[]'),
      includeSharedSpace: Boolean(r.include_shared_space),
      memoryEnabled: Boolean(r.memory_enabled),
      skillIds: JSON.parse(r.skill_ids_json || '[]'),
      mcpToolIds: JSON.parse(r.mcp_tool_ids_json || '[]'),
      maxTurns: Number(r.max_turns || 6),
      isDefault: Boolean(r.is_default),
      enabled: Boolean(r.enabled),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async listAgentsForUser(user: WaiUserRecord): Promise<AgentConfigRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_agents ORDER BY is_default DESC, updated_at DESC`)
    const depts = new Set([user.primaryDeptId, ...(user.extraDeptIds || [])])
    return rows
      .map((r) => this.rowToAgent(r))
      .filter((a) => {
        if (user.role === 'super_admin') return true
        if (a.ownerId === user.id) return true
        if (a.isDefault && a.enabled) return true
        if (a.visibility === 'department' && depts.has(a.ownerDeptId) && a.enabled) return true
        return false
      })
  }

  async findAgent(id: string): Promise<AgentConfigRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_agents WHERE id = ?`, [id])
    return row ? this.rowToAgent(row) : undefined
  }

  async upsertAgent(a: AgentConfigRecord) {
    const now = new Date().toISOString()
    await db.transaction(async (tx) => {
      if (a.isDefault) {
        await tx.run(`UPDATE wai_agents SET is_default = 0`)
      }
      await tx.run(
        `INSERT INTO wai_agents (id, name, icon, description, system_prompt, primary_model_id, visibility, owner_id, owner_name, owner_dept_id, rag_enabled, agentic_rag_enabled, kb_ids_json, include_shared_space, memory_enabled, skill_ids_json, mcp_tool_ids_json, max_turns, is_default, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           name = excluded.name,
           icon = excluded.icon,
           description = excluded.description,
           system_prompt = excluded.system_prompt,
           primary_model_id = excluded.primary_model_id,
           visibility = excluded.visibility,
           rag_enabled = excluded.rag_enabled,
           agentic_rag_enabled = excluded.agentic_rag_enabled,
           kb_ids_json = excluded.kb_ids_json,
           include_shared_space = excluded.include_shared_space,
           memory_enabled = excluded.memory_enabled,
           skill_ids_json = excluded.skill_ids_json,
           mcp_tool_ids_json = excluded.mcp_tool_ids_json,
           max_turns = excluded.max_turns,
           is_default = excluded.is_default,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`,
        [
          a.id,
          a.name,
          a.icon || '✦',
          a.description || '',
          a.systemPrompt || '',
          a.primaryModelId || '',
          a.visibility || 'private',
          a.ownerId,
          a.ownerName,
          a.ownerDeptId,
          a.ragEnabled ? 1 : 0,
          a.agenticRagEnabled ? 1 : 0,
          JSON.stringify(a.kbIds || []),
          a.includeSharedSpace ? 1 : 0,
          a.memoryEnabled ? 1 : 0,
          JSON.stringify(a.skillIds || []),
          JSON.stringify(a.mcpToolIds || []),
          Math.max(1, Math.min(12, a.maxTurns || 6)),
          a.isDefault ? 1 : 0,
          a.enabled ? 1 : 0,
          a.createdAt || now,
          now,
        ],
      )
    })
  }

  async deleteAgent(id: string) {
    await db.run(`DELETE FROM wai_agents WHERE id = ?`, [id])
  }

  // ---- Skills ----
  private rowToSkill(r: any): SkillRecord {
    return {
      id: r.id,
      name: r.name,
      version: r.version || '1.0',
      description: r.description || '',
      triggerHints: JSON.parse(r.trigger_hints_json || '[]'),
      markdownBody: r.markdown_body || '',
      requiredTools: JSON.parse(r.required_tools_json || '[]'),
      references: JSON.parse(r.references_json || '[]'),
      hasScripts: Boolean(r.has_scripts),
      scriptFiles: JSON.parse(r.script_files_json || '[]'),
      scriptApproved: Boolean(r.script_approved),
      scriptApprovedBy: r.script_approved_by || undefined,
      enabled: Boolean(r.enabled),
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async listSkills(): Promise<SkillRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_skills ORDER BY updated_at DESC`)
    return rows.map((r) => this.rowToSkill(r))
  }

  async findSkill(id: string): Promise<SkillRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_skills WHERE id = ?`, [id])
    return row ? this.rowToSkill(row) : undefined
  }

  async upsertSkill(s: SkillRecord) {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_skills (id, name, version, description, trigger_hints_json, markdown_body, required_tools_json, references_json, has_scripts, script_files_json, script_approved, script_approved_by, enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         version = excluded.version,
         description = excluded.description,
         trigger_hints_json = excluded.trigger_hints_json,
         markdown_body = excluded.markdown_body,
         required_tools_json = excluded.required_tools_json,
         references_json = excluded.references_json,
         has_scripts = excluded.has_scripts,
         script_files_json = excluded.script_files_json,
         script_approved = excluded.script_approved,
         script_approved_by = excluded.script_approved_by,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      [
        s.id,
        s.name,
        s.version || '1.0',
        s.description || '',
        JSON.stringify(s.triggerHints || []),
        s.markdownBody || '',
        JSON.stringify(s.requiredTools || []),
        JSON.stringify(s.references || []),
        s.hasScripts ? 1 : 0,
        JSON.stringify(s.scriptFiles || []),
        s.scriptApproved ? 1 : 0,
        s.scriptApprovedBy || null,
        s.enabled ? 1 : 0,
        s.createdBy,
        s.createdAt || now,
        now,
      ],
    )
  }

  async deleteSkill(id: string) {
    await db.run(`DELETE FROM wai_skills WHERE id = ?`, [id])
  }

  // ---- MCP Servers & Tools ----
  private rowToMcpServer(r: any): McpServerRecord {
    const authPlain = decryptSecret(r.auth_enc || '')
    return {
      id: r.id,
      name: r.name,
      transport: r.transport,
      command: r.command || undefined,
      args: JSON.parse(r.args_json || '[]'),
      endpoint: r.endpoint || undefined,
      envEnc: r.env_enc || '',
      envKeys: JSON.parse(r.env_keys_json || '[]'),
      authEnc: r.auth_enc || '',
      authMasked: maskSecret(authPlain),
      allowedDeptIds: JSON.parse(r.allowed_dept_ids_json || '[]'),
      status: r.status || 'offline',
      lastError: r.last_error || undefined,
      lastConnectedAt: r.last_connected_at || undefined,
      enabled: Boolean(r.enabled),
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  private rowToMcpTool(r: any): McpToolRecord {
    return {
      id: r.id,
      serverId: r.server_id,
      serverName: r.server_name,
      name: r.name,
      description: r.description || '',
      inputSchema: JSON.parse(r.input_schema_json || '{}'),
      riskLevel: r.risk_level || 'read',
      requireApproval: Boolean(r.require_approval),
      enabled: Boolean(r.enabled),
    }
  }

  async listMcpServers(): Promise<McpServerRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_mcp_servers ORDER BY created_at DESC`)
    return rows.map((r) => this.rowToMcpServer(r))
  }

  async findMcpServer(id: string): Promise<McpServerRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_mcp_servers WHERE id = ?`, [id])
    return row ? this.rowToMcpServer(row) : undefined
  }

  async upsertMcpServer(s: McpServerRecord) {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_mcp_servers (id, name, transport, command, args_json, endpoint, env_enc, env_keys_json, auth_enc, allowed_dept_ids_json, status, last_error, last_connected_at, enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         transport = excluded.transport,
         command = excluded.command,
         args_json = excluded.args_json,
         endpoint = excluded.endpoint,
         env_enc = excluded.env_enc,
         env_keys_json = excluded.env_keys_json,
         auth_enc = excluded.auth_enc,
         allowed_dept_ids_json = excluded.allowed_dept_ids_json,
         status = excluded.status,
         last_error = excluded.last_error,
         last_connected_at = excluded.last_connected_at,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      [
        s.id,
        s.name,
        s.transport,
        s.command || null,
        JSON.stringify(s.args || []),
        s.endpoint || null,
        s.envEnc || '',
        JSON.stringify(s.envKeys || []),
        s.authEnc || '',
        JSON.stringify(s.allowedDeptIds || []),
        s.status,
        s.lastError || null,
        s.lastConnectedAt || null,
        s.enabled ? 1 : 0,
        s.createdBy,
        s.createdAt || now,
        now,
      ],
    )
  }

  async deleteMcpServer(id: string) {
    await db.transaction(async (tx) => {
      await tx.run(`DELETE FROM wai_mcp_tools WHERE server_id = ?`, [id])
      await tx.run(`DELETE FROM wai_mcp_servers WHERE id = ?`, [id])
    })
  }

  async listMcpTools(serverId?: string): Promise<McpToolRecord[]> {
    const rows = serverId
      ? await db.query(`SELECT * FROM wai_mcp_tools WHERE server_id = ? ORDER BY name ASC`, [serverId])
      : await db.query(`SELECT * FROM wai_mcp_tools ORDER BY server_name, name ASC`)
    return rows.map((r) => this.rowToMcpTool(r))
  }

  async findMcpTool(id: string): Promise<McpToolRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_mcp_tools WHERE id = ?`, [id])
    return row ? this.rowToMcpTool(row) : undefined
  }

  async upsertMcpTools(serverId: string, tools: McpToolRecord[]) {
    await db.transaction(async (tx) => {
      for (const t of tools) {
        const existing = await tx.get<{ risk_level: string; require_approval: number; enabled: number }>(
          `SELECT risk_level, require_approval, enabled FROM wai_mcp_tools WHERE id = ?`,
          [t.id],
        )
        await tx.run(
          `INSERT INTO wai_mcp_tools (id, server_id, server_name, name, description, input_schema_json, risk_level, require_approval, enabled)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET
             server_name = excluded.server_name,
             description = excluded.description,
             input_schema_json = excluded.input_schema_json`,
          [
            t.id,
            serverId,
            t.serverName,
            t.name,
            t.description,
            JSON.stringify(t.inputSchema || {}),
            existing?.risk_level || t.riskLevel,
            existing ? existing.require_approval : t.requireApproval ? 1 : 0,
            existing ? existing.enabled : t.enabled ? 1 : 0,
          ],
        )
      }
    })
  }

  async updateMcpToolPolicy(id: string, patch: { riskLevel?: McpToolRecord['riskLevel']; requireApproval?: boolean; enabled?: boolean }) {
    const cur = await this.findMcpTool(id)
    if (!cur) return undefined
    const nextRisk = patch.riskLevel || cur.riskLevel
    // Enforce safety invariant: high_risk & egress tools default to requiring approval
    const nextApproval =
      patch.requireApproval !== undefined ? patch.requireApproval : nextRisk !== 'read' ? true : cur.requireApproval
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : cur.enabled
    await db.run(
      `UPDATE wai_mcp_tools SET risk_level = ?, require_approval = ?, enabled = ? WHERE id = ?`,
      [nextRisk, nextApproval ? 1 : 0, nextEnabled ? 1 : 0, id],
    )
    return this.findMcpTool(id)
  }

  // ---- Persistent Sessions, Messages, Archives & Pinned Facts ----
  async listSessions(ownerUserId: string): Promise<SessionRecord[]> {
    const rows = await db.query(
      `SELECT * FROM wai_sessions WHERE owner_user_id = ? ORDER BY updated_at DESC LIMIT 60`,
      [ownerUserId],
    )
    return rows.map((r) => ({
      id: r.id,
      ownerUserId: r.owner_user_id,
      agentId: r.agent_id || 'agent-default',
      title: r.title,
      compactedSummary: r.compacted_summary || '',
      compactedSourceDocIds: JSON.parse(r.compacted_source_doc_ids_json || '[]'),
      lastPrefixFingerprint: r.last_prefix_fingerprint || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }))
  }

  async findSessionForUser(id: string, ownerUserId: string): Promise<SessionRecord | undefined> {
    const r = await db.get(`SELECT * FROM wai_sessions WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
    if (!r) return undefined
    return {
      id: r.id,
      ownerUserId: r.owner_user_id,
      agentId: r.agent_id || 'agent-default',
      title: r.title,
      compactedSummary: r.compacted_summary || '',
      compactedSourceDocIds: JSON.parse(r.compacted_source_doc_ids_json || '[]'),
      lastPrefixFingerprint: r.last_prefix_fingerprint || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async upsertSession(s: SessionRecord) {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_sessions (id, owner_user_id, agent_id, title, compacted_summary, compacted_source_doc_ids_json, last_prefix_fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         agent_id = excluded.agent_id,
         title = excluded.title,
         compacted_summary = excluded.compacted_summary,
         compacted_source_doc_ids_json = excluded.compacted_source_doc_ids_json,
         last_prefix_fingerprint = excluded.last_prefix_fingerprint,
         updated_at = excluded.updated_at`,
      [
        s.id,
        s.ownerUserId,
        s.agentId || 'agent-default',
        s.title,
        s.compactedSummary || '',
        JSON.stringify(s.compactedSourceDocIds || []),
        s.lastPrefixFingerprint || '',
        s.createdAt || now,
        now,
      ],
    )
  }

  async deleteSessionForUser(id: string, ownerUserId: string): Promise<boolean> {
    const existing = await this.findSessionForUser(id, ownerUserId)
    if (!existing) return false
    await db.transaction(async (tx) => {
      await tx.run(`DELETE FROM wai_messages WHERE session_id = ?`, [id])
      await tx.run(`DELETE FROM wai_message_archives WHERE session_id = ? AND owner_user_id = ?`, [id, ownerUserId])
      await tx.run(`DELETE FROM wai_pinned_facts WHERE session_id = ? AND owner_user_id = ?`, [id, ownerUserId])
      await tx.run(`DELETE FROM wai_sessions WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
    })
    return true
  }

  async listSessionMessages(sessionId: string, includeArchived = false): Promise<MessageRecord[]> {
    const rows = includeArchived
      ? await db.query(`SELECT * FROM wai_messages WHERE session_id = ? ORDER BY created_at ASC`, [sessionId])
      : await db.query(
          `SELECT * FROM wai_messages WHERE session_id = ? AND archived = 0 ORDER BY created_at ASC`,
          [sessionId],
        )
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      role: r.role,
      content: r.content,
      thinking: r.thinking || undefined,
      steps: r.steps_json ? JSON.parse(r.steps_json) : undefined,
      citations: r.citations_json ? JSON.parse(r.citations_json) : undefined,
      attachments: r.attachments_json ? JSON.parse(r.attachments_json) : undefined,
      meta: r.meta_json ? JSON.parse(r.meta_json) : undefined,
      archived: Boolean(r.archived),
      createdAt: r.created_at,
    }))
  }

  async insertMessage(m: MessageRecord) {
    await db.run(
      `INSERT INTO wai_messages (id, session_id, role, content, thinking, steps_json, citations_json, attachments_json, meta_json, archived, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        m.sessionId,
        m.role,
        m.content,
        m.thinking || null,
        m.steps ? JSON.stringify(m.steps) : null,
        m.citations ? JSON.stringify(m.citations) : null,
        m.attachments ? JSON.stringify(m.attachments) : null,
        m.meta ? JSON.stringify(m.meta) : null,
        m.archived ? 1 : 0,
        m.createdAt,
      ],
    )
  }

  async archiveMessagesBatch(archive: MessageArchiveRecord, messageIdsToArchive: string[]) {
    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO wai_message_archives (id, session_id, owner_user_id, batch_label, message_count, summary_text, raw_messages_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          archive.id,
          archive.sessionId,
          archive.ownerUserId,
          archive.batchLabel,
          archive.messageCount,
          archive.summaryText,
          JSON.stringify(archive.rawMessages),
          archive.createdAt,
        ],
      )
      for (const mid of messageIdsToArchive) {
        await tx.run(`UPDATE wai_messages SET archived = 1 WHERE id = ? AND session_id = ?`, [mid, archive.sessionId])
      }
    })
  }

  async listArchivesForUser(sessionId: string, ownerUserId: string): Promise<MessageArchiveRecord[]> {
    const rows = await db.query(
      `SELECT * FROM wai_message_archives WHERE session_id = ? AND owner_user_id = ? ORDER BY created_at DESC`,
      [sessionId, ownerUserId],
    )
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      batchLabel: r.batch_label,
      messageCount: Number(r.message_count || 0),
      summaryText: r.summary_text,
      rawMessages: JSON.parse(r.raw_messages_json || '[]'),
      createdAt: r.created_at,
    }))
  }

  async listPinnedFacts(sessionId: string, ownerUserId: string): Promise<PinnedFactRecord[]> {
    const rows = await db.query(
      `SELECT * FROM wai_pinned_facts WHERE session_id = ? AND owner_user_id = ? ORDER BY created_at ASC`,
      [sessionId, ownerUserId],
    )
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      factType: r.fact_type || 'user_note',
      content: r.content,
      source: r.source || '',
      sourceDocIds: JSON.parse(r.source_doc_ids_json || '[]'),
      securityLevel: Number(r.security_level || 1) as any,
      verificationStatus: r.verification_status || 'user_confirmed',
      createdAt: r.created_at,
      updatedAt: r.updated_at || r.created_at,
    }))
  }

  async insertPinnedFact(f: PinnedFactRecord) {
    const now = f.updatedAt || f.createdAt || new Date().toISOString()
    await db.run(
      `INSERT INTO wai_pinned_facts (id, session_id, owner_user_id, fact_type, content, source, source_doc_ids_json, security_level, verification_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        f.id,
        f.sessionId,
        f.ownerUserId,
        f.factType || 'user_note',
        f.content,
        f.source || '',
        JSON.stringify(f.sourceDocIds || []),
        f.securityLevel || 1,
        f.verificationStatus || 'user_confirmed',
        f.createdAt || now,
        now,
      ],
    )
  }

  async updatePinnedFact(id: string, ownerUserId: string, patch: { content?: string; factType?: PinnedFactRecord['factType']; verificationStatus?: PinnedFactRecord['verificationStatus'] }) {
    const now = new Date().toISOString()
    if (patch.content !== undefined) {
      await db.run(
        `UPDATE wai_pinned_facts SET content = ?, fact_type = COALESCE(?, fact_type), verification_status = COALESCE(?, verification_status), updated_at = ? WHERE id = ? AND owner_user_id = ?`,
        [patch.content, patch.factType || null, patch.verificationStatus || null, now, id, ownerUserId],
      )
    }
  }

  async deletePinnedFact(id: string, ownerUserId: string) {
    await db.run(`DELETE FROM wai_pinned_facts WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
  }

  // ---- Attachments (Resource-Level Isolated by owner_user_id) ----
  async insertAttachment(a: AttachmentRecord) {
    await db.run(
      `INSERT INTO wai_attachments (id, session_id, owner_user_id, owner_dept_id, filename, mime_type, size_bytes, storage_path, parsed_text, token_count, sha256, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.id,
        a.sessionId || null,
        a.ownerUserId,
        a.ownerDeptId,
        a.filename,
        a.mimeType,
        a.sizeBytes,
        a.storagePath,
        a.parsedText,
        a.tokenCount,
        a.sha256,
        a.createdAt,
      ],
    )
  }

  async findAttachmentsForUser(ids: string[], ownerUserId: string): Promise<AttachmentRecord[]> {
    if (!ids.length) return []
    const out: AttachmentRecord[] = []
    for (const id of ids) {
      const r = await db.get(`SELECT * FROM wai_attachments WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
      if (r) {
        out.push({
          id: r.id,
          sessionId: r.session_id || undefined,
          ownerUserId: r.owner_user_id,
          ownerDeptId: r.owner_dept_id,
          filename: r.filename,
          mimeType: r.mime_type,
          sizeBytes: Number(r.size_bytes || 0),
          storagePath: r.storage_path,
          parsedText: r.parsed_text || '',
          tokenCount: Number(r.token_count || 0),
          sha256: r.sha256,
          createdAt: r.created_at,
        })
      }
    }
    return out
  }

  // ---- Agent Runs, Execution Traces & Atomic Human Tool Approvals ----
  async upsertAgentRun(run: AgentRunRecord) {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_agent_runs (id, session_id, owner_user_id, agent_id, primary_model_id, mode, status, turns, tool_calls, ttft_ms, total_ms, prompt_tokens, completion_tokens, cached_tokens, cache_hit_rate, cache_source, degraded_reason, goal_verification_json, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         status = excluded.status,
         turns = excluded.turns,
         tool_calls = excluded.tool_calls,
         ttft_ms = excluded.ttft_ms,
         total_ms = excluded.total_ms,
         prompt_tokens = excluded.prompt_tokens,
         completion_tokens = excluded.completion_tokens,
         cached_tokens = excluded.cached_tokens,
         cache_hit_rate = excluded.cache_hit_rate,
         cache_source = excluded.cache_source,
         degraded_reason = excluded.degraded_reason,
         goal_verification_json = excluded.goal_verification_json,
         error = excluded.error,
         updated_at = excluded.updated_at`,
      [
        run.id,
        run.sessionId,
        run.ownerUserId,
        run.agentId,
        run.primaryModelId,
        run.mode,
        run.status,
        run.turns,
        run.toolCalls,
        run.ttftMs ?? null,
        run.totalMs ?? null,
        run.promptTokens ?? null,
        run.completionTokens ?? null,
        run.cachedTokens ?? null,
        run.cacheHitRate ?? null,
        run.cacheSource ?? null,
        run.degradedReason ?? null,
        run.goalVerification ? JSON.stringify(run.goalVerification) : null,
        run.error ?? null,
        run.createdAt || now,
        now,
      ],
    )
  }

  async findAgentRunById(id: string): Promise<AgentRunRecord | undefined> {
    const r = await db.get(`SELECT * FROM wai_agent_runs WHERE id = ?`, [id])
    if (!r) return undefined
    return {
      id: r.id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      agentId: r.agent_id,
      primaryModelId: r.primary_model_id,
      mode: r.mode,
      status: r.status,
      turns: Number(r.turns || 0),
      toolCalls: Number(r.tool_calls || 0),
      ttftMs: r.ttft_ms ?? null,
      totalMs: r.total_ms ?? undefined,
      promptTokens: r.prompt_tokens ?? undefined,
      completionTokens: r.completion_tokens ?? undefined,
      cachedTokens: r.cached_tokens ?? undefined,
      cacheHitRate: r.cache_hit_rate ?? null,
      cacheSource: r.cache_source || undefined,
      degradedReason: r.degraded_reason || undefined,
      goalVerification: r.goal_verification_json ? JSON.parse(r.goal_verification_json) : undefined,
      error: r.error || undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }
  }

  async insertExecutionSpan(span: ExecutionTraceSpan) {
    await db.run(
      `INSERT INTO wai_execution_traces (span_id, parent_span_id, run_id, session_id, user_id, agent_id, kind, name, tool_call_id, status, started_at, ended_at, duration_ms, attributes_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        span.spanId,
        span.parentSpanId || null,
        span.runId,
        span.sessionId,
        span.userId,
        span.agentId,
        span.kind,
        span.name,
        span.toolCallId || null,
        span.status,
        span.startedAt,
        span.endedAt,
        Math.max(0, Math.round(span.durationMs || 0)),
        JSON.stringify(sanitizeForLog(span.attributes || {})),
      ],
    )
  }

  async listExecutionSpans(runId: string): Promise<ExecutionTraceSpan[]> {
    const rows = await db.query(`SELECT * FROM wai_execution_traces WHERE run_id = ? ORDER BY started_at ASC`, [runId])
    return rows.map((r) => ({
      spanId: r.span_id,
      parentSpanId: r.parent_span_id || undefined,
      runId: r.run_id,
      sessionId: r.session_id,
      userId: r.user_id,
      agentId: r.agent_id,
      kind: r.kind,
      name: r.name,
      toolCallId: r.tool_call_id || undefined,
      status: r.status,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      durationMs: Number(r.duration_ms || 0),
      attributes: JSON.parse(r.attributes_json || '{}'),
    }))
  }

  async getTelemetrySummary() {
    const rows = await db.query(`SELECT * FROM wai_agent_runs ORDER BY created_at DESC LIMIT 100`)
    const archRow = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_message_archives`)
    const ttfts = rows
      .filter((r) => r.ttft_ms !== null && r.ttft_ms !== undefined)
      .map((r) => Number(r.ttft_ms))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => a - b)
    const pct = (arr: number[], p: number) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : null)
    const cacheReported = rows.filter((r) => r.cache_hit_rate !== null && r.cache_hit_rate !== undefined)
    const avgCacheHitRate = cacheReported.length
      ? Number((cacheReported.reduce((acc, r) => acc + Number(r.cache_hit_rate), 0) / cacheReported.length).toFixed(4))
      : null
    return {
      recentRunCount: rows.length,
      archivesCount: Number(archRow?.c || 0),
      ttftP50Ms: pct(ttfts, 0.5),
      ttftP95Ms: pct(ttfts, 0.95),
      ttftSampleCount: ttfts.length,
      cacheReportedRuns: cacheReported.length,
      avgEngineCacheHitRate: avgCacheHitRate,
      recentRuns: rows.slice(0, 20).map((r) => ({
        id: r.id,
        agentId: r.agent_id,
        mode: r.mode,
        status: r.status,
        turns: Number(r.turns || 0),
        toolCalls: Number(r.tool_calls || 0),
        ttftMs: r.ttft_ms ?? null,
        totalMs: r.total_ms ?? null,
        cacheHitRate: r.cache_hit_rate ?? null,
        cacheSource: r.cache_source || null,
        createdAt: r.created_at,
      })),
    }
  }

  async insertToolApproval(a: ToolApprovalRecord) {
    await db.run(
      `INSERT INTO wai_tool_approvals (id, run_id, session_id, owner_user_id, agent_id, tool_id, tool_name, server_name, risk_level, sanitized_args_json, raw_args_enc, resume_state_json, idempotency_key, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        a.id,
        a.runId,
        a.sessionId,
        a.ownerUserId,
        a.agentId,
        a.toolId,
        a.toolName,
        a.serverName,
        a.riskLevel,
        JSON.stringify(a.sanitizedArgs || {}),
        a.rawArgsEnc,
        a.resumeStateJson,
        a.idempotencyKey || `${a.runId}:${a.toolId}:${a.id}`,
        a.status,
        a.createdAt,
      ],
    )
  }

  private rowToApproval(r: any): ToolApprovalRecord {
    return {
      id: r.id,
      runId: r.run_id,
      sessionId: r.session_id,
      ownerUserId: r.owner_user_id,
      agentId: r.agent_id,
      toolId: r.tool_id,
      toolName: r.tool_name,
      serverName: r.server_name,
      riskLevel: r.risk_level,
      sanitizedArgs: JSON.parse(r.sanitized_args_json || '{}'),
      rawArgsEnc: r.raw_args_enc,
      resumeStateJson: r.resume_state_json,
      idempotencyKey: r.idempotency_key || '',
      status: r.status,
      resolvedBy: r.resolved_by || undefined,
      resolvedAt: r.resolved_at || undefined,
      createdAt: r.created_at,
    }
  }

  async listPendingApprovalsForUser(ownerUserId: string): Promise<ToolApprovalRecord[]> {
    const rows = await db.query(
      `SELECT * FROM wai_tool_approvals WHERE owner_user_id = ? AND status = 'waiting_approval' ORDER BY created_at DESC`,
      [ownerUserId],
    )
    return rows.map((r) => this.rowToApproval(r))
  }

  async findApprovalForUser(id: string, ownerUserId: string, isSuperAdmin: boolean): Promise<ToolApprovalRecord | undefined> {
    const row = isSuperAdmin
      ? await db.get(`SELECT * FROM wai_tool_approvals WHERE id = ?`, [id])
      : await db.get(`SELECT * FROM wai_tool_approvals WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
    return row ? this.rowToApproval(row) : undefined
  }

  /**
   * ATOMIC APPROVAL CLAIM: serializes concurrent approve/reject/revoke clicks inside a DB transaction.
   * Guarantees at-most-once execution for any high-risk tool approval!
   */
  async claimApprovalAtomically(params: {
    id: string
    ownerUserId: string
    isSuperAdmin: boolean
    nextStatus: 'approved' | 'rejected' | 'revoked'
    resolvedBy: string
  }): Promise<{ outcome: 'claimed' | 'not_found' | 'already_resolved'; approval?: ToolApprovalRecord }> {
    return db.transaction(async (tx) => {
      await tx.advisoryLock(`approval:${params.id}`)
      const row = params.isSuperAdmin
        ? await tx.get(`SELECT * FROM wai_tool_approvals WHERE id = ?`, [params.id])
        : await tx.get(`SELECT * FROM wai_tool_approvals WHERE id = ? AND owner_user_id = ?`, [
            params.id,
            params.ownerUserId,
          ])
      if (!row) return { outcome: 'not_found' }
      const existing = this.rowToApproval(row)
      if (existing.status !== 'waiting_approval') {
        return { outcome: 'already_resolved', approval: existing }
      }
      const now = new Date().toISOString()
      const upd = await tx.run(
        `UPDATE wai_tool_approvals SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'waiting_approval'`,
        [params.nextStatus, params.resolvedBy, now, params.id],
      )
      if (upd.changes !== 1) {
        return { outcome: 'already_resolved', approval: existing }
      }
      return {
        outcome: 'claimed',
        approval: { ...existing, status: params.nextStatus, resolvedBy: params.resolvedBy, resolvedAt: now },
      }
    })
  }

  async resolveApprovalStatus(id: string, status: 'approved' | 'rejected' | 'revoked', resolvedBy: string) {
    await db.run(
      `UPDATE wai_tool_approvals SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'waiting_approval'`,
      [status, resolvedBy, new Date().toISOString(), id],
    )
  }

  // ---- Departments ----
  async listDepartments(): Promise<Department[]> {
    const rows = await db.query(`SELECT * FROM wai_departments ORDER BY created_at ASC`)
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      description: r.description,
      createdAt: r.created_at,
    }))
  }

  async createDepartment(d: Department) {
    await db.run(
      `INSERT INTO wai_departments (id, name, code, description, created_at) VALUES (?, ?, ?, ?, ?)`,
      [d.id, d.name, d.code, d.description, d.createdAt],
    )
  }

  async deleteDepartment(id: string) {
    await db.run(`DELETE FROM wai_departments WHERE id = ?`, [id])
  }

  // ---- Users ----
  private rowToUser(r: any): WaiUserRecord {
    return {
      id: r.id,
      username: r.username,
      displayName: r.display_name,
      passwordHash: r.password_hash,
      role: r.role,
      clearanceLevel: Number(r.clearance_level) as any,
      primaryDeptId: r.primary_dept_id,
      extraDeptIds: JSON.parse(r.extra_dept_ids_json || '[]'),
      status: r.status,
      invitedByCode: r.invited_by_code || undefined,
      createdAt: r.created_at,
    }
  }

  async listUsers(): Promise<WaiUserRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_users ORDER BY created_at ASC`)
    return rows.map((r) => this.rowToUser(r))
  }

  async findUserById(id: string): Promise<WaiUserRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_users WHERE id = ?`, [id])
    return row ? this.rowToUser(row) : undefined
  }

  async findUserByUsername(username: string): Promise<WaiUserRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_users WHERE LOWER(username) = LOWER(?)`, [username])
    return row ? this.rowToUser(row) : undefined
  }

  async insertUser(u: WaiUserRecord) {
    await db.run(
      `INSERT INTO wai_users (id, username, display_name, password_hash, role, clearance_level, primary_dept_id, extra_dept_ids_json, status, invited_by_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        u.id,
        u.username,
        u.displayName,
        u.passwordHash,
        u.role,
        u.clearanceLevel,
        u.primaryDeptId,
        JSON.stringify(u.extraDeptIds || []),
        u.status,
        u.invitedByCode || null,
        u.createdAt,
      ],
    )
  }

  async updateUser(u: WaiUserRecord) {
    await db.run(
      `UPDATE wai_users SET display_name = ?, password_hash = ?, role = ?, clearance_level = ?, primary_dept_id = ?, extra_dept_ids_json = ?, status = ?
       WHERE id = ?`,
      [
        u.displayName,
        u.passwordHash,
        u.role,
        u.clearanceLevel,
        u.primaryDeptId,
        JSON.stringify(u.extraDeptIds || []),
        u.status,
        u.id,
      ],
    )
  }

  async deleteUser(id: string) {
    await db.run(`DELETE FROM wai_users WHERE id = ?`, [id])
  }

  // ---- Invites ----
  private rowToInvite(r: any): DeptInviteLink {
    return {
      code: r.code,
      deptId: r.dept_id,
      role: r.role,
      clearanceLevel: Number(r.clearance_level) as any,
      createdById: r.created_by_id,
      createdByName: r.created_by_name,
      maxUses: Number(r.max_uses || 0),
      usedCount: Number(r.used_count || 0),
      expiresAt: r.expires_at || null,
      active: Boolean(r.active),
      createdAt: r.created_at,
    }
  }

  async listInvites(): Promise<DeptInviteLink[]> {
    const rows = await db.query(`SELECT * FROM wai_invites ORDER BY created_at DESC`)
    return rows.map((r) => this.rowToInvite(r))
  }

  async findInvite(code: string): Promise<DeptInviteLink | undefined> {
    const row = await db.get(`SELECT * FROM wai_invites WHERE UPPER(code) = UPPER(?)`, [code])
    return row ? this.rowToInvite(row) : undefined
  }

  async insertInvite(inv: DeptInviteLink) {
    await db.run(
      `INSERT INTO wai_invites (code, dept_id, role, clearance_level, created_by_id, created_by_name, max_uses, used_count, expires_at, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        inv.code,
        inv.deptId,
        inv.role,
        inv.clearanceLevel,
        inv.createdById,
        inv.createdByName,
        inv.maxUses,
        inv.usedCount,
        inv.expiresAt || null,
        inv.active ? 1 : 0,
        inv.createdAt,
      ],
    )
  }

  async incrementInviteUse(code: string) {
    await db.run(`UPDATE wai_invites SET used_count = used_count + 1 WHERE code = ?`, [code])
  }

  async deleteInvite(code: string) {
    await db.run(`DELETE FROM wai_invites WHERE code = ?`, [code])
  }

  // ---- Documents & Chunks (with FTS5 & optional pgvector HNSW sync) ----
  private rowToDoc(r: any): KnowledgeDocRecord {
    return {
      id: r.id,
      kbId: r.kb_id,
      folderPath: r.folder_path || '',
      name: r.name,
      origin: r.origin,
      platform: r.platform,
      parser: r.parser,
      chunkMode: r.chunk_mode,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      ownerDeptId: r.owner_dept_id,
      status: r.status,
      chunkCount: Number(r.chunk_count || 0),
      acl: JSON.parse(r.acl_json),
      updatedAt: r.updated_at,
    }
  }

  private rowToChunk(r: any): KnowledgeChunkRecord {
    return {
      id: r.id,
      docId: r.doc_id,
      kbId: r.kb_id,
      chunkIndex: Number(r.chunk_index || 0),
      page: r.page,
      content: r.content,
      chunkMode: r.chunk_mode,
      acl: JSON.parse(r.acl_json),
      embedding: r.embedding_json ? JSON.parse(r.embedding_json) : undefined,
      embeddingModel: r.embedding_model || undefined,
      embeddingProvider: r.embedding_provider || undefined,
      embeddingDim: Number(r.embedding_dim || 0) || undefined,
      embeddingNormalized: r.embedding_normalized !== undefined ? Boolean(r.embedding_normalized) : true,
      embeddingCreatedAt: r.embedding_created_at || undefined,
    }
  }

  async listDocuments(): Promise<KnowledgeDocRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_documents ORDER BY updated_at DESC`)
    return rows.map((r) => this.rowToDoc(r))
  }

  async findDocument(id: string): Promise<KnowledgeDocRecord | undefined> {
    const row = await db.get(`SELECT * FROM wai_documents WHERE id = ?`, [id])
    return row ? this.rowToDoc(row) : undefined
  }

  async upsertDocument(doc: KnowledgeDocRecord) {
    await db.run(
      `INSERT INTO wai_documents (id, kb_id, folder_path, name, origin, platform, parser, chunk_mode, owner_id, owner_name, owner_dept_id, status, chunk_count, acl_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         folder_path = excluded.folder_path,
         name = excluded.name,
         chunk_mode = excluded.chunk_mode,
         status = excluded.status,
         chunk_count = excluded.chunk_count,
         acl_json = excluded.acl_json,
         updated_at = excluded.updated_at`,
      [
        doc.id,
        doc.kbId,
        doc.folderPath || '',
        doc.name,
        doc.origin,
        doc.platform,
        doc.parser,
        doc.chunkMode,
        doc.ownerId,
        doc.ownerName,
        doc.ownerDeptId,
        doc.status,
        doc.chunkCount,
        JSON.stringify(doc.acl),
        doc.updatedAt,
      ],
    )
  }

  async replaceDocumentChunks(docId: string, docName: string, chunks: KnowledgeChunkRecord[]) {
    const pgVecDim = Math.max(64, Number(process.env.WAI_VECTOR_DIM) || 1024)
    const parentDoc = await this.findDocument(docId)
    const ownerDeptId = parentDoc?.ownerDeptId || ''
    const now = new Date().toISOString()

    await db.transaction(async (tx) => {
      if (db.hasSqliteFts5) {
        await tx.run(`DELETE FROM wai_chunks_fts WHERE chunk_id IN (SELECT id FROM wai_chunks WHERE doc_id = ?)`, [docId])
      }
      await tx.run(`DELETE FROM wai_chunks WHERE doc_id = ?`, [docId])
      for (const c of chunks) {
        const embDim = c.embeddingDim || (c.embedding ? c.embedding.length : 0)
        await tx.run(
          `INSERT INTO wai_chunks (id, doc_id, kb_id, chunk_index, page, content, chunk_mode, acl_json, embedding_json, embedding_model, embedding_provider, embedding_dim, embedding_normalized, embedding_created_at, security_level, visibility, owner_dept_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            c.id,
            c.docId,
            c.kbId,
            c.chunkIndex,
            c.page,
            c.content,
            c.chunkMode,
            JSON.stringify(c.acl),
            c.embedding ? JSON.stringify(c.embedding) : null,
            c.embeddingModel || null,
            c.embeddingProvider || (c.embeddingModel === 'local-hash-256d' ? 'local_hash_fallback' : 'embedding_api'),
            embDim,
            c.embeddingNormalized === false ? 0 : 1,
            c.embeddingCreatedAt || now,
            c.acl.securityLevel || 2,
            c.acl.visibility || 'department',
            ownerDeptId,
          ],
        )
        if (db.hasSqliteFts5) {
          await tx.run(`INSERT INTO wai_chunks_fts (chunk_id, doc_name, content) VALUES (?, ?, ?)`, [
            c.id,
            docName,
            c.content,
          ])
        }
        if (db.hasPgVector && c.embedding && c.embedding.length === pgVecDim) {
          await tx.run(`UPDATE wai_chunks SET embedding_vec = ?::vector WHERE id = ?`, [
            `[${c.embedding.join(',')}]`,
            c.id,
          ])
        }
      }
    })
  }

  async updateDocumentAndChunksAcl(docId: string, chunkMode: 'standard' | 'acl', acl: DocumentAcl) {
    const now = new Date().toISOString()
    const aclStr = JSON.stringify(acl)
    await db.transaction(async (tx) => {
      await tx.run(`UPDATE wai_documents SET chunk_mode = ?, acl_json = ?, updated_at = ? WHERE id = ?`, [
        chunkMode,
        aclStr,
        now,
        docId,
      ])
      await tx.run(
        `UPDATE wai_chunks SET chunk_mode = ?, acl_json = ?, security_level = ?, visibility = ? WHERE doc_id = ?`,
        [chunkMode, aclStr, acl.securityLevel || 2, acl.visibility || 'department', docId],
      )
    })
  }

  /**
   * SQL Pushdown Candidate Retrieval:
   * Pushes document status, security_level ceiling, KB/folder/doc scope, and optional pre-ranked candidate IDs
   * directly into SQL so large corpora (10k–100k+ chunks) NEVER load the entire chunk table into Node.js memory!
   */
  async queryAuthorizedCandidateChunks(params: {
    maxSecurityLevel: number
    kbIds?: string[]
    allowSharedSpace?: boolean
    folderPaths?: string[]
    docIds?: string[]
    candidateChunkIds?: string[]
    userDepts?: string[]
    userId?: string
    isSuperAdmin?: boolean
    limit?: number
  }): Promise<Array<{ chunk: KnowledgeChunkRecord; doc: KnowledgeDocRecord }>> {
    const where: string[] = [`d.status = 'ready'`, `c.security_level <= ?`]
    const sqlParams: unknown[] = [params.maxSecurityLevel]

    if (params.docIds && params.docIds.length > 0) {
      where.push(`c.doc_id IN (${params.docIds.map(() => '?').join(',')})`)
      sqlParams.push(...params.docIds)
    }

    // Push down KB vs shared space coarse filter
    if (params.kbIds && params.kbIds.length > 0) {
      const kbPlaceholders = params.kbIds.map(() => '?').join(',')
      if (params.allowSharedSpace) {
        where.push(`(c.kb_id IN (${kbPlaceholders}) OR c.visibility = 'shared')`)
      } else {
        where.push(`c.kb_id IN (${kbPlaceholders})`)
      }
      sqlParams.push(...params.kbIds)
    } else if (!params.allowSharedSpace) {
      // Strictly empty KB authorization and no shared space -> return empty immediately!
      if (params.kbIds && params.kbIds.length === 0) return []
    }

    if (params.folderPaths && params.folderPaths.length > 0) {
      const folderClauses: string[] = []
      for (const fp of params.folderPaths) {
        folderClauses.push(`(d.folder_path = ? OR d.folder_path LIKE ?)`)
        sqlParams.push(fp, `${fp}/%`)
      }
      where.push(`(${folderClauses.join(' OR ')})`)
    }

    // Coarse SQL department/visibility pushdown for non-super-admins (exact ACL check still runs post-fetch!)
    if (!params.isSuperAdmin && params.userId) {
      const depts = params.userDepts || []
      const deptClause = depts.length ? `d.owner_dept_id IN (${depts.map(() => '?').join(',')})` : '1=0'
      where.push(`(c.visibility IN ('public', 'shared') OR d.owner_id = ? OR ${deptClause})`)
      sqlParams.push(params.userId, ...depts)
    }

    if (params.candidateChunkIds && params.candidateChunkIds.length > 0) {
      const uniqueIds = Array.from(new Set(params.candidateChunkIds)).slice(0, 300)
      where.push(`c.id IN (${uniqueIds.map(() => '?').join(',')})`)
      sqlParams.push(...uniqueIds)
    }

    const limit = Math.max(1, Math.min(500, params.limit ?? 200))
    sqlParams.push(limit)

    const sql = `
      SELECT
        c.id as c_id, c.doc_id as c_doc_id, c.kb_id as c_kb_id, c.chunk_index as c_chunk_index,
        c.page as c_page, c.content as c_content, c.chunk_mode as c_chunk_mode, c.acl_json as c_acl_json,
        c.embedding_json as c_embedding_json, c.embedding_model as c_embedding_model,
        c.embedding_provider as c_embedding_provider, c.embedding_dim as c_embedding_dim,
        c.embedding_normalized as c_embedding_normalized, c.embedding_created_at as c_embedding_created_at,
        d.id as d_id, d.kb_id as d_kb_id, d.folder_path as d_folder_path, d.name as d_name,
        d.origin as d_origin, d.platform as d_platform, d.parser as d_parser, d.chunk_mode as d_chunk_mode,
        d.owner_id as d_owner_id, d.owner_name as d_owner_name, d.owner_dept_id as d_owner_dept_id,
        d.status as d_status, d.chunk_count as d_chunk_count, d.acl_json as d_acl_json, d.updated_at as d_updated_at
      FROM wai_chunks c
      INNER JOIN wai_documents d ON d.id = c.doc_id
      WHERE ${where.join(' AND ')}
      ORDER BY d.updated_at DESC, c.chunk_index ASC
      LIMIT ?
    `
    const rows = await db.query(sql, sqlParams)
    return rows.map((r) => ({
      chunk: {
        id: r.c_id,
        docId: r.c_doc_id,
        kbId: r.c_kb_id,
        chunkIndex: Number(r.c_chunk_index || 0),
        page: r.c_page,
        content: r.c_content,
        chunkMode: r.c_chunk_mode,
        acl: JSON.parse(r.c_acl_json),
        embedding: r.c_embedding_json ? JSON.parse(r.c_embedding_json) : undefined,
        embeddingModel: r.c_embedding_model || undefined,
        embeddingProvider: r.c_embedding_provider || undefined,
        embeddingDim: Number(r.c_embedding_dim || 0) || undefined,
        embeddingNormalized: r.c_embedding_normalized !== undefined ? Boolean(r.c_embedding_normalized) : true,
        embeddingCreatedAt: r.c_embedding_created_at || undefined,
      },
      doc: {
        id: r.d_id,
        kbId: r.d_kb_id,
        folderPath: r.d_folder_path || '',
        name: r.d_name,
        origin: r.d_origin,
        platform: r.d_platform,
        parser: r.d_parser,
        chunkMode: r.d_chunk_mode,
        ownerId: r.d_owner_id,
        ownerName: r.d_owner_name,
        ownerDeptId: r.d_owner_dept_id,
        status: r.d_status,
        chunkCount: Number(r.d_chunk_count || 0),
        acl: JSON.parse(r.d_acl_json),
        updatedAt: r.d_updated_at,
      },
    }))
  }

  async listAllChunks(): Promise<KnowledgeChunkRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_chunks ORDER BY doc_id, chunk_index ASC`)
    return rows.map((r) => this.rowToChunk(r))
  }

  async deleteDocument(docId: string) {
    await db.transaction(async (tx) => {
      if (db.hasSqliteFts5) {
        await tx.run(`DELETE FROM wai_chunks_fts WHERE chunk_id IN (SELECT id FROM wai_chunks WHERE doc_id = ?)`, [docId])
      }
      await tx.run(`DELETE FROM wai_chunks WHERE doc_id = ?`, [docId])
      await tx.run(`DELETE FROM wai_dlp_usage WHERE doc_id = ?`, [docId])
      await tx.run(`DELETE FROM wai_documents WHERE id = ?`, [docId])
    })
  }

  // ---- Memories ----
  async listMemoriesByOwner(ownerUserId: string): Promise<MemoryItem[]> {
    const rows = await db.query(`SELECT * FROM wai_memories WHERE owner_user_id = ? ORDER BY created_at DESC`, [
      ownerUserId,
    ])
    return rows.map((r) => ({
      id: r.id,
      ownerUserId: r.owner_user_id,
      content: r.content,
      category: r.category,
      sourceSession: r.source_session || undefined,
      sourceDocIds: JSON.parse(r.source_doc_ids_json || '[]'),
      sourceConfidence: r.source_confidence,
      sensitivity: r.sensitivity,
      expiresAt: r.expires_at || null,
      createdAt: r.created_at,
    }))
  }

  async insertMemory(m: MemoryItem) {
    await db.run(
      `INSERT INTO wai_memories (id, owner_user_id, content, category, source_session, source_doc_ids_json, source_confidence, sensitivity, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        m.ownerUserId,
        m.content,
        m.category,
        m.sourceSession || null,
        JSON.stringify(m.sourceDocIds || []),
        m.sourceConfidence,
        m.sensitivity,
        m.expiresAt || null,
        m.createdAt,
      ],
    )
  }

  async deleteMemory(id: string, ownerUserId: string, isSuperAdmin: boolean) {
    if (isSuperAdmin) {
      await db.run(`DELETE FROM wai_memories WHERE id = ?`, [id])
    } else {
      await db.run(`DELETE FROM wai_memories WHERE id = ? AND owner_user_id = ?`, [id, ownerUserId])
    }
  }

  // ---- ATOMIC TRANSACTIONAL DLP LEDGER (Zero TOCTOU Race Conditions!) ----
  private dayBucket(): string {
    return new Date().toISOString().slice(0, 10)
  }

  /**
   * Atomically checks remaining daily disclosure quota and records new chunk chars inside a single
   * serialized DB transaction (SQLite BEGIN IMMEDIATE / Postgres pg_advisory_xact_lock).
   */
  async checkAndRecordDlpAtomic(params: {
    userId: string
    docId: string
    chunkId: string
    candidateChars: number
    maxCumulativeChars: number
  }): Promise<{ allowed: boolean; totalAfter: number; alreadyDisclosed: number; failedClosed?: boolean }> {
    const day = this.dayBucket()
    const { userId, docId, chunkId, candidateChars, maxCumulativeChars } = params

    try {
      return await db.transaction(async (tx) => {
        await tx.advisoryLock(`dlp:${userId}:${docId}:${day}`)
        const existingRow = await tx.get<{ chars: number }>(
          `SELECT chars FROM wai_dlp_usage WHERE user_id = ? AND doc_id = ? AND day_bucket = ? AND chunk_id = ?`,
          [userId, docId, day, chunkId],
        )
        const totalRow = await tx.get<{ total: number }>(
          `SELECT COALESCE(SUM(chars), 0) as total FROM wai_dlp_usage WHERE user_id = ? AND doc_id = ? AND day_bucket = ?`,
          [userId, docId, day],
        )
        const alreadyDisclosed = Number(totalRow?.total || 0)
        const prevChunkChars = Number(existingRow?.chars || 0)
        const projected = alreadyDisclosed - prevChunkChars + candidateChars

        if (alreadyDisclosed >= maxCumulativeChars || (prevChunkChars === 0 && projected > maxCumulativeChars)) {
          return { allowed: false, totalAfter: alreadyDisclosed, alreadyDisclosed }
        }

        const now = new Date().toISOString()
        await tx.run(
          `INSERT INTO wai_dlp_usage (user_id, doc_id, day_bucket, chunk_id, chars, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, doc_id, day_bucket, chunk_id) DO UPDATE SET chars = excluded.chars, updated_at = excluded.updated_at`,
          [userId, docId, day, chunkId, candidateChars, now],
        )
        return { allowed: true, totalAfter: projected, alreadyDisclosed }
      })
    } catch {
      // FAIL-CLOSED: if DB transaction fails, NEVER release sensitive content!
      return { allowed: false, totalAfter: maxCumulativeChars, alreadyDisclosed: maxCumulativeChars, failedClosed: true }
    }
  }

  async resetDlpForDoc(docId: string) {
    await db.run(`DELETE FROM wai_dlp_usage WHERE doc_id = ?`, [docId])
  }

  // ---- Audit Logs (Auto-Sanitized!) ----
  async addAudit(actorId: string, actorName: string, action: string, target: string, detail: string) {
    const id = `audit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
    const safeDetail = String(sanitizeForLog(detail))
    await db.run(
      `INSERT INTO wai_audit_logs (id, actor_id, actor_name, action, target, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, actorId, actorName, action, target, safeDetail, new Date().toISOString()],
    )
  }

  async listAuditLogs(limit = 60): Promise<AuditLogEntry[]> {
    const rows = await db.query(`SELECT * FROM wai_audit_logs ORDER BY created_at DESC LIMIT ?`, [limit])
    return rows.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      target: r.target,
      detail: r.detail,
      createdAt: r.created_at,
    }))
  }
}

export const repo = new Repository()
