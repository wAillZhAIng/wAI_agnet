# wAi 自动化测试执行报告

> 对应整改分支：`feat/harness-hardening`
> 测试框架：Vitest `3.2.4`（Node.js `v24.21.0`）+ 隔离测试数据库 + 官方 `@modelcontextprotocol/sdk` 兼容 MCP 服务 + 隔离模拟 LLM 服务

## 1. 测试执行汇总

| 测试套件 | 运行命令 | 目标数据库 | 结果 | 用例数 | 耗时 |
|---|---|---|---|---|---|
| 后端 TypeScript 编译 | `npm --prefix server run build` | — | **PASS** | — | < 2s |
| 前端 TypeCheck + 构建 | `npm --prefix web run build` | — | **PASS** | 1609 modules | 3.90s |
| 单元与安全策略测试 | `npm --prefix server test` (`tests/unit.security.test.ts`) | 无状态内存 | **PASS** | 13 / 13 | 300ms |
| 队列 Fencing Token 与故障注入 | `npm --prefix server test` (`tests/queue.fencing.test.ts`) | SQLite WAL（临时隔离） | **PASS** | 2 / 2 | 351ms |
| 全链路集成与并发测试（SQLite） | `npm --prefix server test` (`tests/integration.harness.test.ts`) | SQLite WAL + FTS5 | **PASS** | 5 / 5 | 3.75s |
| 全链路集成与并发测试（PostgreSQL） | `TEST_DATABASE_URL=postgres://... npx vitest run tests/integration.harness.test.ts` | Docker `pgvector/pgvector:pg16` | **PASS** | 5 / 5 | 10.58s |

**总计自动化用例：25 / 25 通过（0 失败，0 权限违规，0 DLP 超额，0 重复审批执行）。**

## 2. 核心验收场景覆盖明细

### 安全测试（全部 PASS）
- 生产密钥分离与强失败门禁（缺失/弱密钥/占位符/签名与加密密钥相同均阻断启动）
- AES-256-GCM `enc:v2:` 加解密、密钥轮换与日志脱敏
- 生产 CORS 显式白名单策略
- Prompt Trust Boundary：客户端伪造 `system`/`tool`/`tool_call_id` 立即返回 `400`
- 显式指定私有/无权限 Agent 返回 `403`（零静默回退）
- 非管理员无法在公网模型上伪造 `isExternal: false`；拦截云元数据 SSRF（`169.254.169.254`）及 `file://`
- 跨用户会话压缩（`404`）、跨用户取消任务（`403`）、跨用户查 Trace（`403`）、跨用户审批（`404`）
- 知识库严格交集：`User ∩ Agent ∩ Session`，`@` 无法突破 Agent 授权范围，空授权集合零检索
- 外部云端模型拦截 L3/L4 原始文档及 L4 来源的 Pinned Facts 派生数据
- 100 路并发原子事务 DLP 零超额（SQLite WAL 与 PostgreSQL `pg_advisory_xact_lock` 双库通过）
- Buffered SSE Response DLP：手机号与 `sk-` 密钥跨越 SSE 分块边界时在下发浏览器前即被脱敏

### Agent Runtime、官方 MCP SDK 与审批恢复（全部 PASS）
- 官方 `@modelcontextprotocol/sdk` 完成 Streamable HTTP `initialize`、`notifications/initialized`、`tools/list`、`tools/call`
- 新发现 MCP 工具默认全部 `enabled = false`（最小权限），调用前执行 JSON Schema 参数校验
- 单轮多只读工具受控并行执行 + `ExecutionTraceSpan`（`tool_proposed` / `tool_exec` / `verify`）完整落库
- 触及 `maxTurns` 上限时如实返回 `status = partial_completed` 与 `goalVerification.outcome = partial`
- 高风险工具挂起 `waiting_approval`：**10 路并发批准仅 1 次 `200` 执行，9 次返回 `409 Conflict`**，工具实际调用次数精确为 `1`
- **真实进程重启恢复**：终止服务端进程后重新启动，待审批任务仍可从 SQL 完整恢复执行
- **审批期间权限撤回拦截**：审批等待期间管理员停用工具后，即使点击批准亦被复核门禁拦截（实际执行次数保持不变）
- 实时取消：通过 SSE 首包 `event: run` 获取 `runId`，所有者调用 `/api/wai/runs/:id/cancel` 成功中止后端慢请求

### 上下文、异步队列与检索评测（全部 PASS）
- 历史压缩冷归档后，下一轮无需客户端传 `contextSummary` 即可从服务端 DB 自动重载 Checkpoint
- 按模型独立校准 Tokenizer（`model-a` 校准不影响 `model-b`）
- 附件魔数校验拦截伪造 `.pdf` 与含 NUL 字节的 `.txt`
- 100 路并发重复提交同一文档精确生成 `1` 个任务 + `99` 次幂等去重
- 不同用户使用相同业务幂等键互不冲突
- Worker 租约过期后新 Worker 递增 `lease_version` 接管，过期旧 Worker 携带旧 Fencing Token 提交结果返回 `false` 写入失败
- RAG 评测报告：`Recall@5 = 100.0%`，`unauthorizedLeaks = 0`

## 3. 未覆盖/受限项说明（诚实标注）
- **真实本地 `llama-server` / Ollama 推理端到端冷热 KV Cache 对比**：当前测试宿主机未运行真实 `llama-server` 或 Ollama 实例，该部分在 [ACCEPTANCE_REPORT.md](file:///d:/RAGAGENT/docs/ACCEPTANCE_REPORT.md) 中明确标注为 `BLOCKED`。
