import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export type DbDialect = 'postgres' | 'sqlite'

export interface SqlRow {
  [key: string]: any
}

export interface WaiDatabase {
  readonly dialect: DbDialect
  readonly label: string
  init(): Promise<void>
  query<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T[]>
  get<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T | undefined>
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>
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
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_wai_jobs_status ON wai_jobs (status, created_at)`,
  `CREATE TABLE IF NOT EXISTS wai_audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
]

function convertPlaceholdersToPg(sql: string): string {
  let idx = 0
  return sql.replace(/\?/g, () => `$${++idx}`)
}

class SqliteAdapter implements WaiDatabase {
  readonly dialect: DbDialect = 'sqlite'
  readonly label: string
  private db: DatabaseSync

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.label = `SQLite (${path.basename(dbPath)})`
  }

  async init() {
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA busy_timeout = 5000;')
    this.db.exec('PRAGMA foreign_keys = ON;')
    for (const stmt of SCHEMA_STATEMENTS) {
      this.db.exec(stmt)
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

  async close() {
    this.db.close()
  }
}

class PostgresAdapter implements WaiDatabase {
  readonly dialect: DbDialect = 'postgres'
  readonly label = 'PostgreSQL'
  private pool: Pool

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 16,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
  }

  async init() {
    for (const stmt of SCHEMA_STATEMENTS) {
      await this.pool.query(stmt)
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
