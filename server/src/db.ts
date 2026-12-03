import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { Pool, type PoolClient } from 'pg'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export type DbDialect = 'postgres' | 'sqlite'

export interface SqlRow {
  [key: string]: any
}

export interface SqlExecutor {
  query<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T[]>
  get<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T | undefined>
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>
  advisoryLock(lockKey: string): Promise<void>
}

export interface WaiDatabase extends SqlExecutor {
  readonly dialect: DbDialect
  readonly label: string
  readonly hasPgVector: boolean
  readonly hasSqliteFts5: boolean
  init(): Promise<void>
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS wai_kv (
    k TEXT PRIMARY KEY,
    v TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_departments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    clearance_level INTEGER NOT NULL,
    primary_dept_id TEXT NOT NULL,
    extra_dept_ids_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    invited_by_code TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_invites (
    code TEXT PRIMARY KEY,
    dept_id TEXT NOT NULL,
    role TEXT NOT NULL,
    clearance_level INTEGER NOT NULL,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 0,
    used_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_documents (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    folder_path TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    origin TEXT NOT NULL,
    platform TEXT NOT NULL,
    parser TEXT NOT NULL,
    chunk_mode TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    owner_dept_id TEXT NOT NULL,
    status TEXT NOT NULL,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    acl_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_chunks (
    id TEXT PRIMARY KEY,
    doc_id TEXT NOT NULL,
    kb_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    page TEXT NOT NULL,
    content TEXT NOT NULL,
    chunk_mode TEXT NOT NULL,
    acl_json TEXT NOT NULL,
    embedding_json TEXT,
    embedding_model TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_chunks_doc ON wai_chunks (doc_id)`,
  `CREATE INDEX IF NOT EXISTS idx_wai_chunks_kb ON wai_chunks (kb_id)`,
  `CREATE TABLE IF NOT EXISTS wai_memories (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    category TEXT NOT NULL,
    source_session TEXT,
    source_doc_ids_json TEXT NOT NULL DEFAULT '[]',
    source_confidence TEXT NOT NULL DEFAULT 'verified',
    sensitivity TEXT NOT NULL DEFAULT 'normal',
    expires_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_memories_owner ON wai_memories (owner_user_id)`,
  `CREATE TABLE IF NOT EXISTS wai_dlp_usage (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    day_bucket TEXT NOT NULL,
    chunk_id TEXT NOT NULL,
    chars INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, doc_id, day_bucket, chunk_id)
  )`,
  `CREATE TABLE IF NOT EXISTS wai_jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    result_json TEXT,
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    progress INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    owner_user_id TEXT NOT NULL DEFAULT '',
    owner_dept_id TEXT NOT NULL DEFAULT '',
    worker_id TEXT,
    lease_expires_at TEXT,
    next_run_at TEXT,
    content_sha256 TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_jobs_status ON wai_jobs (status, next_run_at, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_wai_jobs_owner ON wai_jobs (owner_user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  // ==================== Phase 2 Unified Model, Agent, Skill, MCP, Session & Run Tables ====================
  `CREATE TABLE IF NOT EXISTS wai_models (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    source TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    model_id TEXT NOT NULL,
    api_key_enc TEXT NOT NULL DEFAULT '',
    is_external INTEGER NOT NULL DEFAULT 0,
    ctx_size INTEGER NOT NULL DEFAULT 32768,
    capabilities_json TEXT NOT NULL DEFAULT '{}',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT '✦',
    description TEXT NOT NULL DEFAULT '',
    system_prompt TEXT NOT NULL DEFAULT '',
    primary_model_id TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'private',
    owner_id TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    owner_dept_id TEXT NOT NULL,
    rag_enabled INTEGER NOT NULL DEFAULT 1,
    agentic_rag_enabled INTEGER NOT NULL DEFAULT 1,
    kb_ids_json TEXT NOT NULL DEFAULT '[]',
    include_shared_space INTEGER NOT NULL DEFAULT 1,
    memory_enabled INTEGER NOT NULL DEFAULT 1,
    skill_ids_json TEXT NOT NULL DEFAULT '[]',
    mcp_tool_ids_json TEXT NOT NULL DEFAULT '[]',
    max_turns INTEGER NOT NULL DEFAULT 6,
    is_default INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_agents_owner ON wai_agents (owner_id, owner_dept_id)`,
  `CREATE TABLE IF NOT EXISTS wai_skills (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '1.0',
    description TEXT NOT NULL DEFAULT '',
    trigger_hints_json TEXT NOT NULL DEFAULT '[]',
    markdown_body TEXT NOT NULL DEFAULT '',
    required_tools_json TEXT NOT NULL DEFAULT '[]',
    has_scripts INTEGER NOT NULL DEFAULT 0,
    script_files_json TEXT NOT NULL DEFAULT '[]',
    script_approved INTEGER NOT NULL DEFAULT 0,
    script_approved_by TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    transport TEXT NOT NULL,
    command TEXT,
    args_json TEXT NOT NULL DEFAULT '[]',
    endpoint TEXT,
    env_enc TEXT NOT NULL DEFAULT '',
    env_keys_json TEXT NOT NULL DEFAULT '[]',
    auth_enc TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'offline',
    last_error TEXT,
    last_connected_at TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS wai_mcp_tools (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    server_name TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    input_schema_json TEXT NOT NULL DEFAULT '{}',
    risk_level TEXT NOT NULL DEFAULT 'read',
    require_approval INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_mcp_tools_server ON wai_mcp_tools (server_id)`,
  `CREATE TABLE IF NOT EXISTS wai_sessions (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    compacted_summary TEXT NOT NULL DEFAULT '',
    last_prefix_fingerprint TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_sessions_owner ON wai_sessions (owner_user_id, updated_at)`,
  `CREATE TABLE IF NOT EXISTS wai_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thinking TEXT,
    steps_json TEXT,
    citations_json TEXT,
    attachments_json TEXT,
    meta_json TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_messages_session ON wai_messages (session_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_message_archives (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    batch_label TEXT NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    summary_text TEXT NOT NULL,
    raw_messages_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_archives_session ON wai_message_archives (session_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_pinned_facts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    content TEXT NOT NULL,
    source_doc_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_pinned_session ON wai_pinned_facts (session_id, owner_user_id)`,
  `CREATE TABLE IF NOT EXISTS wai_attachments (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    owner_user_id TEXT NOT NULL,
    owner_dept_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    storage_path TEXT NOT NULL,
    parsed_text TEXT NOT NULL DEFAULT '',
    token_count INTEGER NOT NULL DEFAULT 0,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_attachments_owner ON wai_attachments (owner_user_id, session_id)`,
  `CREATE TABLE IF NOT EXISTS wai_agent_runs (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    primary_model_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    status TEXT NOT NULL,
    turns INTEGER NOT NULL DEFAULT 0,
    tool_calls INTEGER NOT NULL DEFAULT 0,
    ttft_ms INTEGER,
    total_ms INTEGER,
    prompt_tokens INTEGER,
    cached_tokens INTEGER,
    cache_hit_rate REAL,
    cache_source TEXT,
    degraded_reason TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_runs_owner ON wai_agent_runs (owner_user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_tool_approvals (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    tool_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    server_name TEXT NOT NULL,
    risk_level TEXT NOT NULL,
    sanitized_args_json TEXT NOT NULL,
    raw_args_enc TEXT NOT NULL,
    resume_state_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'waiting_approval',
    resolved_by TEXT,
    resolved_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_approvals_owner ON wai_tool_approvals (owner_user_id, status, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_execution_traces (
    span_id TEXT PRIMARY KEY,
    parent_span_id TEXT,
    run_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    tool_call_id TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    attributes_json TEXT NOT NULL DEFAULT '{}'
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_traces_run ON wai_execution_traces (run_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS idx_wai_traces_user ON wai_execution_traces (user_id, started_at)`,
]

const SAFE_ALTER_MIGRATIONS = [
  `ALTER TABLE wai_documents ADD COLUMN folder_path TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_jobs ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_jobs ADD COLUMN owner_dept_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_jobs ADD COLUMN worker_id TEXT`,
  `ALTER TABLE wai_jobs ADD COLUMN lease_expires_at TEXT`,
  `ALTER TABLE wai_jobs ADD COLUMN lease_version INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE wai_jobs ADD COLUMN next_run_at TEXT`,
  `ALTER TABLE wai_jobs ADD COLUMN content_sha256 TEXT`,
  `ALTER TABLE wai_sessions ADD COLUMN compacted_source_doc_ids_json TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE wai_pinned_facts ADD COLUMN fact_type TEXT NOT NULL DEFAULT 'user_note'`,
  `ALTER TABLE wai_pinned_facts ADD COLUMN source TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_pinned_facts ADD COLUMN security_level INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE wai_pinned_facts ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'user_confirmed'`,
  `ALTER TABLE wai_pinned_facts ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_skills ADD COLUMN references_json TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE wai_mcp_servers ADD COLUMN allowed_dept_ids_json TEXT NOT NULL DEFAULT '[]'`,
  `ALTER TABLE wai_tool_approvals ADD COLUMN idempotency_key TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_chunks ADD COLUMN embedding_provider TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_chunks ADD COLUMN embedding_dim INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE wai_chunks ADD COLUMN embedding_normalized INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE wai_chunks ADD COLUMN embedding_created_at TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_chunks ADD COLUMN security_level INTEGER NOT NULL DEFAULT 2`,
  `ALTER TABLE wai_chunks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'department'`,
  `ALTER TABLE wai_chunks ADD COLUMN owner_dept_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wai_attachments ADD COLUMN security_level INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE wai_agent_runs ADD COLUMN completion_tokens INTEGER`,
  `ALTER TABLE wai_agent_runs ADD COLUMN goal_verification_json TEXT`,
  `ALTER TABLE wai_message_archives ADD COLUMN content_sha256 TEXT NOT NULL DEFAULT ''`,
]

const POST_ALTER_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_wai_chunks_acl_pushdown ON wai_chunks (kb_id, security_level, visibility, owner_dept_id)`,
  `CREATE INDEX IF NOT EXISTS idx_wai_chunks_doc_sec ON wai_chunks (doc_id, security_level)`,
  `CREATE INDEX IF NOT EXISTS idx_wai_docs_kb_status_folder ON wai_documents (kb_id, status, folder_path)`,
]

function convertPlaceholdersToPg(sql: string): string {
  let idx = 0
  return sql.replace(/\?/g, () => `$${++idx}`)
}

class SqliteAdapter implements WaiDatabase {
  readonly dialect: DbDialect = 'sqlite'
  readonly label: string
  readonly hasPgVector = false
  hasSqliteFts5 = false
  private db: DatabaseSync
  private txChain: Promise<unknown> = Promise.resolve()

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.label = `SQLite (${path.basename(dbPath)})`
  }

  async init() {
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA busy_timeout = 8000;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    for (const stmt of SCHEMA_STATEMENTS) {
      this.db.exec(stmt)
    }
    for (const alter of SAFE_ALTER_MIGRATIONS) {
      try {
        this.db.exec(alter)
      } catch {
        // column already exists
      }
    }
    for (const idxStmt of POST_ALTER_INDEXES) {
      try {
        this.db.exec(idxStmt)
      } catch {}
    }
    // Enable SQLite FTS5 full-text index for fast lexical pre-filtering
    try {
      this.db.exec(
        `CREATE VIRTUAL TABLE IF NOT EXISTS wai_chunks_fts USING fts5(chunk_id UNINDEXED, doc_name, content, tokenize='unicode61')`,
      )
      this.hasSqliteFts5 = true
    } catch {
      this.hasSqliteFts5 = false
    }
  }

  async query<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql)
    return stmt.all(...(params as any[])) as T[]
  }

  async get<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const stmt = this.db.prepare(sql)
    return stmt.get(...(params as any[])) as T | undefined
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql)
    const info = stmt.run(...(params as any[]))
    return { changes: Number(info.changes || 0) }
  }

  async advisoryLock(_lockKey: string): Promise<void> {
    // SQLite BEGIN IMMEDIATE serializes writers atomically
  }

  async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        const res = await fn(this)
        this.db.exec('COMMIT')
        return res
      } catch (err) {
        try {
          this.db.exec('ROLLBACK')
        } catch {}
        throw err
      }
    }
    const next = this.txChain.then(runTx, runTx)
    this.txChain = next.catch(() => {})
    return next
  }

  async close() {
    this.db.close()
  }
}

class PostgresTxExecutor implements SqlExecutor {
  constructor(private client: PoolClient) {}

  async query<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.client.query(convertPlaceholdersToPg(sql), params)
    return res.rows as T[]
  }

  async get<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params)
    return rows[0]
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = await this.client.query(convertPlaceholdersToPg(sql), params)
    return { changes: Number(res.rowCount || 0) }
  }

  async advisoryLock(lockKey: string): Promise<void> {
    await this.client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey])
  }
}

class PostgresAdapter implements WaiDatabase {
  readonly dialect: DbDialect = 'postgres'
  readonly label = 'PostgreSQL'
  readonly hasSqliteFts5 = false
  hasPgVector = false
  private pool: Pool

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
  }

  async init() {
    for (const stmt of SCHEMA_STATEMENTS) {
      await this.pool.query(stmt)
    }
    for (const alter of SAFE_ALTER_MIGRATIONS) {
      try {
        await this.pool.query(alter)
      } catch {
        // column already exists
      }
    }
    for (const idxStmt of POST_ALTER_INDEXES) {
      try {
        await this.pool.query(idxStmt)
      } catch {}
    }
    // Full-Text Search GIN Index
    try {
      await this.pool.query(
        `ALTER TABLE wai_chunks ADD COLUMN IF NOT EXISTS tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(content, ''))) STORED`,
      )
      await this.pool.query(`CREATE INDEX IF NOT EXISTS idx_wai_chunks_tsv ON wai_chunks USING GIN (tsv)`)
    } catch {
      // ignore if older PG version without generated column
    }
    // Optional pgvector + HNSW index
    try {
      await this.pool.query(`CREATE EXTENSION IF NOT EXISTS vector`)
      const dims = Math.max(64, Number(process.env.WAI_VECTOR_DIM) || 1024)
      await this.pool.query(`ALTER TABLE wai_chunks ADD COLUMN IF NOT EXISTS embedding_vec vector(${dims})`)
      await this.pool.query(
        `CREATE INDEX IF NOT EXISTS idx_wai_chunks_hnsw ON wai_chunks USING hnsw (embedding_vec vector_cosine_ops) WITH (m = 16, ef_construction = 64)`,
      )
      this.hasPgVector = true
    } catch {
      this.hasPgVector = false
    }
  }

  async query<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.pool.query(convertPlaceholdersToPg(sql), params)
    return res.rows as T[]
  }

  async get<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params)
    return rows[0]
  }

  async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
    const res = await this.pool.query(convertPlaceholdersToPg(sql), params)
    return { changes: Number(res.rowCount || 0) }
  }

  async advisoryLock(lockKey: string): Promise<void> {
    await this.pool.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey])
  }

  async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      const res = await fn(new PostgresTxExecutor(client))
      await client.query('COMMIT')
      return res
    } catch (err) {
      try {
        await client.query('ROLLBACK')
      } catch {}
      throw err
    } finally {
      client.release()
    }
  }

  async close() {
    await this.pool.end()
  }
}

function createDatabase(): WaiDatabase {
  const databaseUrl = (process.env.DATABASE_URL || '').trim()
  if (/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    return new PostgresAdapter(databaseUrl)
  }
  const dbPath = process.env.WAI_SQLITE_PATH
    ? path.resolve(process.env.WAI_SQLITE_PATH)
    : path.resolve(__dirname, '../../data/wai.db')
  return new SqliteAdapter(dbPath)
}

export const db: WaiDatabase = createDatabase()
