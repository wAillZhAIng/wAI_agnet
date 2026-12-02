import crypto from 'node:crypto'
import { db } from './db.js'
import type {
  AuditLogEntry,
  CloudConnectorConfig,
  ContextPolicyConfig,
  Department,
  DeptInviteLink,
  DocumentAcl,
  KnowledgeChunkRecord,
  KnowledgeDocRecord,
  LlamaInstanceConfig,
  LongTermMemoryPolicy,
  MemoryItem,
  ModelConfigRecord,
  ParserEngineRecord,
  StorageBackendRecord,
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
    defaultChatModelId: '',
    defaultEmbeddingModelId: '',
    defaultRerankModelId: '',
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
      createdAt: now,
      updatedAt: now,
    },
  ]
}

function defaultModels(now: string): ModelConfigRecord[] {
  return [
    {
      id: 'm-local-chat',
      name: 'local-gguf-chat',
      type: 'Chat',
      source: 'llama.cpp',
      endpoint: 'http://127.0.0.1:8081/v1',
      ctxSize: 32768,
      isDefault: true,
      createdAt: now,
    },
    {
      id: 'm-local-embed',
      name: 'bge-m3-gguf',
      type: 'Embedding',
      source: 'llama.cpp',
      endpoint: 'http://127.0.0.1:8082/v1',
      ctxSize: 8192,
      isDefault: true,
      createdAt: now,
    },
    {
      id: 'm-local-rerank',
      name: 'bge-reranker-v2-m3',
      type: 'Rerank',
      source: 'llama.cpp',
      endpoint: 'http://127.0.0.1:8083/v1',
      ctxSize: 8192,
      isDefault: true,
      createdAt: now,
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
      types: ['TXT', 'MD', 'HTML', 'CSV', 'JSON', 'PDF', 'DOCX'],
      desc: '零外部依赖本地文本、Markdown 与结构化分块解析。',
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
      id: 'cc-dingtalk',
      type: 'dingtalk',
      name: '钉钉文档',
      description: '接入钉钉企业文档 API 拉取协作文档并入库索引',
      enabled: false,
      status: 'idle',
      authType: 'oauth',
      endpoint: 'https://api.dingtalk.com',
      targetRef: '',
      defaultDeptId: 'dept-product',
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

    // Seed KV defaults only if missing
    await this.ensureKv('general', defaultGeneral())
    await this.ensureKv('memory_policy', defaultMemoryPolicy())
    await this.ensureKv('context_policy', defaultContextPolicy())
    await this.ensureKv('llama_instances', defaultLlamaInstances(now))
    await this.ensureKv('models', defaultModels(now))
    await this.ensureKv('parsers', defaultParsers())
    await this.ensureKv('storages', defaultStorages())
    await this.ensureKv('cloud_connectors', defaultCloudConnectors())

    // Seed departments only if table is empty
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

    // Seed single clean super_admin only if users table is empty
    const userCount = await db.get<{ c: number }>(`SELECT COUNT(*) as c FROM wai_users`)
    if (!userCount || Number(userCount.c) === 0) {
      await db.run(
        `INSERT INTO wai_users (id, username, display_name, password_hash, role, clearance_level, primary_dept_id, extra_dept_ids_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        ['u-admin', 'admin', '系统管理员', hashInitialPassword('admin123'), 'super_admin', 4, 'dept-rd', '[]', now],
      )
      await this.addAudit('u-admin', '系统管理员', 'system.init', db.label, '初始化数据库与超级管理员账号')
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

  getModels = () => this.getKv<ModelConfigRecord[]>('models', [])
  setModels = (v: ModelConfigRecord[]) => this.setKv('models', v)

  getParsers = () => this.getKv<ParserEngineRecord[]>('parsers', defaultParsers())
  setParsers = (v: ParserEngineRecord[]) => this.setKv('parsers', v)

  getStorages = () => this.getKv<StorageBackendRecord[]>('storages', defaultStorages())
  setStorages = (v: StorageBackendRecord[]) => this.setKv('storages', v)

  getCloudConnectors = () => this.getKv<CloudConnectorConfig[]>('cloud_connectors', defaultCloudConnectors())
  setCloudConnectors = (v: CloudConnectorConfig[]) => this.setKv('cloud_connectors', v)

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

  // ---- Documents & Chunks ----
  private rowToDoc(r: any): KnowledgeDocRecord {
    return {
      id: r.id,
      kbId: r.kb_id,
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
      `INSERT INTO wai_documents (id, kb_id, name, origin, platform, parser, chunk_mode, owner_id, owner_name, owner_dept_id, status, chunk_count, acl_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         name = excluded.name,
         chunk_mode = excluded.chunk_mode,
         status = excluded.status,
         chunk_count = excluded.chunk_count,
         acl_json = excluded.acl_json,
         updated_at = excluded.updated_at`,
      [
        doc.id,
        doc.kbId,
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

  async replaceDocumentChunks(docId: string, chunks: KnowledgeChunkRecord[]) {
    await db.run(`DELETE FROM wai_chunks WHERE doc_id = ?`, [docId])
    for (const c of chunks) {
      await db.run(
        `INSERT INTO wai_chunks (id, doc_id, kb_id, chunk_index, page, content, chunk_mode, acl_json, embedding_json, embedding_model)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ],
      )
    }
  }

  async updateDocumentAndChunksAcl(docId: string, chunkMode: 'standard' | 'acl', acl: DocumentAcl) {
    const now = new Date().toISOString()
    const aclStr = JSON.stringify(acl)
    await db.run(
      `UPDATE wai_documents SET chunk_mode = ?, acl_json = ?, updated_at = ? WHERE id = ?`,
      [chunkMode, aclStr, now, docId],
    )
    await db.run(
      `UPDATE wai_chunks SET chunk_mode = ?, acl_json = ? WHERE doc_id = ?`,
      [chunkMode, aclStr, docId],
    )
  }

  async listAllChunks(): Promise<KnowledgeChunkRecord[]> {
    const rows = await db.query(`SELECT * FROM wai_chunks ORDER BY doc_id, chunk_index ASC`)
    return rows.map((r) => this.rowToChunk(r))
  }

  async deleteDocument(docId: string) {
    await db.run(`DELETE FROM wai_chunks WHERE doc_id = ?`, [docId])
    await db.run(`DELETE FROM wai_dlp_usage WHERE doc_id = ?`, [docId])
    await db.run(`DELETE FROM wai_documents WHERE id = ?`, [docId])
  }

  // ---- Memories ----
  async listMemoriesByOwner(ownerUserId: string): Promise<MemoryItem[]> {
    const rows = await db.query(
      `SELECT * FROM wai_memories WHERE owner_user_id = ? ORDER BY created_at DESC`,
      [ownerUserId],
    )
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

  // ---- Persistent, ACID, Concurrency-Safe Cumulative DLP Usage ----
  private dayBucket(): string {
    return new Date().toISOString().slice(0, 10)
  }

  async getDlpDisclosedChars(userId: string, docId: string): Promise<number> {
    const row = await db.get<{ total: number }>(
      `SELECT COALESCE(SUM(chars), 0) as total FROM wai_dlp_usage WHERE user_id = ? AND doc_id = ? AND day_bucket = ?`,
      [userId, docId, this.dayBucket()],
    )
    return Number(row?.total || 0)
  }

  async recordDlpDisclosure(userId: string, docId: string, chunkId: string, chars: number) {
    const now = new Date().toISOString()
    await db.run(
      `INSERT INTO wai_dlp_usage (user_id, doc_id, day_bucket, chunk_id, chars, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, doc_id, day_bucket, chunk_id) DO UPDATE SET chars = excluded.chars, updated_at = excluded.updated_at`,
      [userId, docId, this.dayBucket(), chunkId, chars, now],
    )
  }

  async resetDlpForDoc(docId: string) {
    await db.run(`DELETE FROM wai_dlp_usage WHERE doc_id = ?`, [docId])
  }

  // ---- Audit Logs ----
  async addAudit(actorId: string, actorName: string, action: string, target: string, detail: string) {
    const id = `audit-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`
    await db.run(
      `INSERT INTO wai_audit_logs (id, actor_id, actor_name, action, target, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, actorId, actorName, action, target, detail, new Date().toISOString()],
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
