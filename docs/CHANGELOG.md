# wAi 变更日志（CHANGELOG）

## [feat/harness-hardening] - 2026-12-02

### P0 安全策略引擎、数据出境与认证加固
- 新增统一 [policyEngine.ts](file:///d:/RAGAGENT/server/src/security/policyEngine.ts)：实现 `SecurityPolicyEngine`、`DataEgressGateway`、派生数据权限溯源复核与 `BufferedSseDlpStream`（非 token 中间切分边界滑窗）。
- 升级 [crypto.ts](file:///d:/RAGAGENT/server/src/security/crypto.ts) 与 [auth.ts](file:///d:/RAGAGENT/server/src/auth.ts)：分离 `WAI_AUTH_SECRET`（签名）与 `WAI_KMS_KEY`（AES-256-GCM v2 加密），支持 `WAI_KMS_PREVIOUS_KEYS` 密钥轮换、生产启动强失败门禁、显式 `CORS_ALLOWED_ORIGINS` 及一次性 `/api/wai/auth/bootstrap`。
- 修复资源级鉴权：为 `/api/wai/runs/:id/cancel`、`/api/wai/runs/:id/trace`、`/api/wai/context/compact`、`/api/wai/attachments` 补齐所有权校验；显式请求无权/停用 Agent 严格返回 `403/404`。
- 修复知识库范围计算：强制计算 `User ∩ Agent ∩ Session` 严格交集，空集合不再退化为无限制检索。
- 加固 Prompt 信任边界：拒绝客户端提交 `system`/`tool`/`tool_call_id` 伪造载荷；禁用客户端传入 `contextSummary`。
- `checkAndRecordDlpAtomic` 升级为事务异常时故障关闭（fail-closed）。

### P1 Agent Runtime、队列 Fencing Token 与官方 MCP SDK
- 重构 [runtime.ts](file:///d:/RAGAGENT/server/src/agent/runtime.ts)：引入完整 `AgentRunStatus` 持久化状态机（含 `partial_completed`、`execution_unknown`）、结构化 `GoalVerification`、单轮受控并行只读工具 + 串行审批队列持久化恢复、批准后权限二次复核、以及 SSE 首包 `event: run` 即时下发 `runId` 支持真实后端取消。
- 新增数据库事务原子抢占 `repo.claimApprovalAtomically()`，消除并发批准导致的重复执行。
- 升级 [jobQueue.ts](file:///d:/RAGAGENT/server/src/jobQueue.ts) 与 [resilience.ts](file:///d:/RAGAGENT/server/src/resilience.ts)：引入 `lease_version` Fencing Token、用户作用域幂等键、优雅停机 `stopAndDrain()`、熔断器 `HALF_OPEN` 并发探测限制、无竞态原子槽位交接 `ConcurrencyGovernor` 与双释放免疫。
- 迁移 [mcpManager.ts](file:///d:/RAGAGENT/server/src/mcp/mcpManager.ts) 至官方 `@modelcontextprotocol/sdk`，新发现工具默认禁用，增加 JSON Schema 入参校验与部门级授权白名单。

### P2 Skills、Context Engineering、SQL 下推 RAG 与附件校验
- 升级 [skillLoader.ts](file:///d:/RAGAGENT/server/src/skills/skillLoader.ts) 支持三层渐进式披露（Catalog / `SKILL.md` / `references/`），工具依赖严格交集，脚本保持默认禁用等待沙箱隔离。
- 修复服务端 Rolling Checkpoint 跨轮自动重载与来源文档撤权复核；升级 [tokenizer.ts](file:///d:/RAGAGENT/server/src/tokenizer.ts) 按模型独立校准；[unifiedProvider.ts](file:///d:/RAGAGENT/server/src/llm/unifiedProvider.ts) 仅在真实流式首 token 记录 TTFT。
- 升级 [ragEngine.ts](file:///d:/RAGAGENT/server/src/ragEngine.ts) 与 [store.ts](file:///d:/RAGAGENT/server/src/store.ts) 实现 SQL 权限下推候选检索、Embedding 向量空间兼容校验与相关性长期记忆筛选。
- 升级 [attachmentService.ts](file:///d:/RAGAGENT/server/src/attachments/attachmentService.ts) 增加文件魔数校验、ZIP 炸弹防护、密级控制与真实 VLM `image_url` 多模态格式发送。

### P3 可观测性、自动化测试、Docker 与 CI
- 新增 `wai_execution_traces` 父子 Span 持久化与 `GET /api/wai/runs/:id/trace` 查询接口。
- 新增 Vitest 自动化测试套件（`unit.security.test.ts`、`queue.fencing.test.ts`、`integration.harness.test.ts`），在 SQLite WAL 与 Docker PostgreSQL 16 + `pgvector` 双库均 100% 通过。
- 强化 `Dockerfile`（非 root、健康检查）、`docker-compose.yml`（默认 SQLite + 可选 PostgreSQL profile）、`.env.example` 与 `.github/workflows/ci.yml`。
