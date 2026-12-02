import fs from 'node:fs'
import path from 'node:path'
import { hashPassword } from './auth.js'
import type { WaiPersistentState } from './types.js'

const DATA_DIR = path.resolve(process.cwd(), '..', 'data')
const STATE_FILE = path.join(DATA_DIR, 'wai-state.json')

function buildCleanState(): WaiPersistentState {
  const now = new Date().toISOString()
  const envDirs = (process.env.GGUF_MODELS_DIR || './models/gguf')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)

  return {
    general: {
      brandName: 'wAi',
      weknoraApiUrl: process.env.WEKNORA_API_URL || 'http://127.0.0.1:8080',
      weknoraApiKey: process.env.WEKNORA_API_KEY || '',
      llamaServerBin: process.env.LLAMA_SERVER_BIN || 'llama-server',
      ggufDirs: envDirs,
      ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
      defaultChatModel: '',
      defaultEmbeddingModel: '',
      defaultRerankModel: '',
      defaultVlmModel: '',
    },
    agentPermissions: {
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
    },
    departments: [
      { id: 'dept-rd', name: '研发中心', code: 'RD', description: '架构研发、AI 引擎与平台工程', createdAt: now },
      { id: 'dept-product', name: '产品部', code: 'PROD', description: '产品规划、需求设计与交付', createdAt: now },
      { id: 'dept-finance', name: '财务部', code: 'FIN', description: '预算审批、采购报价与薪酬管理', createdAt: now },
      { id: 'dept-marketing', name: '市场部', code: 'MKT', description: '品牌传播、客户案例与市场推广', createdAt: now },
      { id: 'dept-legal', name: '法务部', code: 'LEGAL', description: '合同合规与知识产权审计', createdAt: now },
    ],
    users: [
      {
        id: 'u-admin',
        username: 'admin',
        displayName: '系统管理员',
        passwordHash: hashPassword('admin123'),
        role: 'super_admin',
        clearanceLevel: 4,
        primaryDeptId: 'dept-rd',
        extraDeptIds: [],
        status: 'active',
        createdAt: now,
      },
    ],
    invites: [],
    documents: [],
    chunks: [],
    auditLogs: [
      {
        id: 'audit-init',
        actorId: 'u-admin',
        actorName: '系统管理员',
        action: 'system.init',
        target: 'wAi',
        detail: '初始化正式环境（已清除全部测试账号与测试文档）',
        createdAt: now,
      },
    ],
    longTermMemory: {
      enabled: true,
      autoExtract: true,
      maxInjectItems: 12,
      blockUntrackedSensitive: true,
      items: [],
    },
    contextPolicy: {
      autoCompactEnabled: true,
      autoCompactThreshold: 0.8,
      keepRecentMessages: 4,
      outputReserveTokens: 2048,
    },
    llamaInstances: [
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
        id: 'llama-rerank-default',
        name: '向量与重排节点 (Rerank)',
        mode: 'managed',
        role: 'rerank',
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
    ],
    cloudConnectors: [
      {
        id: 'cc-feishu',
        type: 'feishu',
        name: '飞书云文档 / 知识库',
        description: '同步飞书 Wiki 与云文档树，支持绑定默认部门与切片级 ACL',
        enabled: true,
        status: 'idle',
        authType: 'oauth',
        defaultDeptId: 'dept-product',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 30,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-notion',
        type: 'notion',
        name: 'Notion Workspace',
        description: '同步 Notion Page / Database，保留层级标题与引用块',
        enabled: true,
        status: 'idle',
        authType: 'token',
        defaultDeptId: 'dept-rd',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 60,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-yuque',
        type: 'yuque',
        name: '语雀知识库',
        description: '接入语雀团队/个人知识库，增量同步 Markdown 文档',
        enabled: true,
        status: 'idle',
        authType: 'token',
        defaultDeptId: 'dept-rd',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 60,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-dingtalk',
        type: 'dingtalk',
        name: '钉钉文档',
        description: '同步钉钉知识库空间与协作文档至 wAi 向量索引',
        enabled: false,
        status: 'idle',
        authType: 'oauth',
        defaultDeptId: 'dept-product',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 60,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-confluence',
        type: 'confluence',
        name: 'Confluence',
        description: '通过 PAT 接入企业 Confluence Space，递归解析页面与附件',
        enabled: false,
        status: 'idle',
        authType: 'pat',
        defaultDeptId: 'dept-rd',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 120,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-gitlab',
        type: 'gitlab',
        name: 'GitLab / GitHub 仓库文档',
        description: '拉取指定分支下的 README 与 docs/*.md 技术文档',
        enabled: false,
        status: 'idle',
        authType: 'pat',
        defaultDeptId: 'dept-rd',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 60,
        parseAttachments: false,
        syncedDocs: 0,
      },
      {
        id: 'cc-gdrive',
        type: 'google_drive',
        name: 'Google Docs / Drive',
        description: '通过 OAuth 导出 Docs / Sheets / Slides 为结构化 Markdown',
        enabled: false,
        status: 'idle',
        authType: 'oauth',
        defaultDeptId: 'dept-marketing',
        defaultSecurityLevel: 1,
        syncIntervalMinutes: 60,
        parseAttachments: true,
        syncedDocs: 0,
      },
      {
        id: 'cc-tencent',
        type: 'tencent_docs',
        name: '腾讯文档 / 金山文档',
        description: '支持主流云端在线文档接入与定期增量解析',
        enabled: false,
        status: 'idle',
        authType: 'oauth',
        defaultDeptId: 'dept-product',
        defaultSecurityLevel: 2,
        syncIntervalMinutes: 120,
        parseAttachments: true,
        syncedDocs: 0,
      },
    ],
  }
}

class StateStore {
  private state: WaiPersistentState

  constructor() {
    this.state = this.load()
  }

  private load(): WaiPersistentState {
    const defaults = buildCleanState()
    try {
      if (!fs.existsSync(STATE_FILE)) {
        this.persist(defaults)
        return defaults
      }
      const raw = fs.readFileSync(STATE_FILE, 'utf-8')
      const parsed = JSON.parse(raw) as Partial<WaiPersistentState>
      return {
        general: { ...defaults.general, ...(parsed.general || {}) },
        agentPermissions: {
          ...defaults.agentPermissions,
          ...(parsed.agentPermissions || {}),
          objectPermissions: {
            ...defaults.agentPermissions.objectPermissions,
            ...(parsed.agentPermissions?.objectPermissions || {}),
          },
        },
        departments: Array.isArray(parsed.departments) && parsed.departments.length
          ? parsed.departments
          : defaults.departments,
        users: Array.isArray(parsed.users) && parsed.users.length
          ? parsed.users
          : defaults.users,
        invites: Array.isArray(parsed.invites) ? parsed.invites : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : defaults.auditLogs,
        longTermMemory: {
          ...defaults.longTermMemory,
          ...(parsed.longTermMemory || {}),
          blockUntrackedSensitive:
            typeof parsed.longTermMemory?.blockUntrackedSensitive === 'boolean'
              ? parsed.longTermMemory.blockUntrackedSensitive
              : true,
          items: Array.isArray(parsed.longTermMemory?.items) ? parsed.longTermMemory.items : [],
        },
        contextPolicy: {
          ...defaults.contextPolicy,
          ...(parsed.contextPolicy || {}),
        },
        llamaInstances: Array.isArray(parsed.llamaInstances)
          ? parsed.llamaInstances
          : defaults.llamaInstances,
        cloudConnectors: Array.isArray(parsed.cloudConnectors)
          ? parsed.cloudConnectors
          : defaults.cloudConnectors,
      }
    } catch {
      return defaults
    }
  }

  private persist(next: WaiPersistentState) {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    const tmp = `${STATE_FILE}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8')
    fs.renameSync(tmp, STATE_FILE)
  }

  get(): WaiPersistentState {
    return this.state
  }

  update(mutator: (draft: WaiPersistentState) => void): WaiPersistentState {
    mutator(this.state)
    this.persist(this.state)
    return this.state
  }

  addAudit(actorId: string, actorName: string, action: string, target: string, detail: string) {
    this.update((draft) => {
      draft.auditLogs.unshift({
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actorId,
        actorName,
        action,
        target,
        detail,
        createdAt: new Date().toISOString(),
      })
      if (draft.auditLogs.length > 200) draft.auditLogs.length = 200
    })
  }
}

export const stateStore = new StateStore()
