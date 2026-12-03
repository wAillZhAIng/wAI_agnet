# wAi 数据库结构演进、兼容迁移与回滚方案

核心实现：[server/src/db.ts](file:///d:/RAGAGENT/server/src/db.ts)、[server/src/store.ts](file:///d:/RAGAGENT/server/src/store.ts)

## 1. 双数据库支持矩阵

| 特性 | SQLite WAL（默认开箱） | PostgreSQL 16 + `pgvector`（多节点推荐） |
|---|---|---|
| 启用方式 | 留空 `DATABASE_URL`（默认 `./data/wai.db`） | 设置 `DATABASE_URL=postgres://...` |
| 原子事务与锁 | `BEGIN IMMEDIATE` + 进程内串行互斥链 | `PoolClient` 显式事务 + `pg_advisory_xact_lock` |
| 全文索引 | `wai_chunks_fts`（FTS5 `unicode61`） | `wai_chunks.tsv` 生成列 + `GIN` 索引 |
| 向量检索 | SQL 下推授权候选集 + 精确余弦（维度校验） | `pgvector` `vector(N)` + `HNSW`（`m=16, ef_construction=64`） |
| 已验证状态 | **PASS**（20/20 单元+集成+100k 切片基准） | **PASS**（5/5 全链路集成+100 路并发 DLP+重启恢复） |

## 2. 本次增量迁移清单（100% 向前兼容、非破坏性）

所有变更均采用 `CREATE TABLE IF NOT EXISTS`、`SAFE_ALTER_MIGRATIONS`（带默认值且幂等忽略已存在列）及 `POST_ALTER_INDEXES`，**不删除任何已有表或用户数据**：

1. **新增表**：`wai_execution_traces`（记录结构化父子执行追踪 Span）。
2. **增量字段（均带安全默认值）**：
   - `wai_jobs.lease_version`（`INTEGER DEFAULT 0`）：Worker 单调递增 Fencing Token。
   - `wai_sessions.compacted_source_doc_ids_json`（`TEXT DEFAULT '[]'`）：历史检查点来源文档溯源。
   - `wai_pinned_facts`: `fact_type`, `source`, `security_level`, `verification_status`, `updated_at`。
   - `wai_skills.references_json`：三层渐进式披露参考资料。
   - `wai_mcp_servers.allowed_dept_ids_json`：MCP Server 部门级授权白名单。
   - `wai_tool_approvals.idempotency_key`：外部写入审批幂等键。
   - `wai_chunks`: `embedding_provider`, `embedding_dim`, `embedding_normalized`, `embedding_created_at`, `security_level`, `visibility`, `owner_dept_id`（支持 SQL 下推过滤与向量空间校验）。
   - `wai_attachments.security_level`：附件密级出境控制。
   - `wai_agent_runs`: `completion_tokens`, `goal_verification_json`。
   - `wai_message_archives.content_sha256`：冷归档完整性校验哈希。
3. **新增复合索引**：
   - `idx_wai_chunks_acl_pushdown (kb_id, security_level, visibility, owner_dept_id)`
   - `idx_wai_chunks_doc_sec (doc_id, security_level)`
   - `idx_wai_docs_kb_status_folder (kb_id, status, folder_path)`
   - `idx_wai_traces_run (run_id, started_at)`

## 3. 升级备份与回滚步骤

### 升级前备份
- **SQLite**：停止服务后完整复制 `data/wai.db`、`data/wai.db-wal`、`data/wai.db-shm` 至备份目录。
- **PostgreSQL**：执行 `pg_dump -Fc -d "$DATABASE_URL" -f wai_backup_$(date +%Y%m%d).dump`。

### 回滚方案
- 由于本次所有数据库迁移均为**纯增量新增表/带默认值新列**，如需回退代码至 `main`（`f30a0b4`）：
  1. 停止新版本服务并切换回原分支/镜像；旧版查询仅读取原有列，新增列与 `wai_execution_traces` 不会破坏旧版代码运行。
  2. 如需彻底恢复至升级前精确快照，使用上述备份文件或 `pg_restore` 还原。
- **凭据密钥轮换回滚**：升级至 `enc:v2:` 时保留旧密钥在 `WAI_KMS_PREVIOUS_KEYS` 中，确保历史 `enc:v1:` 与新密文可平滑双读。
