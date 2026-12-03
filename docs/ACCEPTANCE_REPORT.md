# wAi Agent Harness 工程强化最终验收报告

> 整改分支：`feat/harness-hardening`（基于 `main` `f30a0b4`）
> 验收口径：严格采用 `PASS / FAIL / PARTIAL / BLOCKED / NOT_TESTED` 五态；仅编写代码但未实际执行验证的项不标 `PASS`。

## 1. 全量验收矩阵

| 优先级 | 验收领域 | 关联源码 / 交付物 | 验证方式与命令 | 验收状态 | 证据摘要 / 限制说明 |
|---|---|---|---|---|---|
| **P0** | 统一安全策略引擎（SecurityPolicyEngine） | `server/src/security/policyEngine.ts` | `npm --prefix server test` | **PASS** | 统一覆盖 Agent、KB 交集、MCP、Run 取消、派生数据溯源与模拟视角审计 |
| **P0** | 资源级鉴权（全 API 审计修复） | `server/src/routes/agentRoutes.ts`<br>`server/src/index.ts` | SQLite & PG 集成测试 | **PASS** | 修复 `/runs/:id/cancel`（403）、`/runs/:id/trace`（403）、`/context/compact`（404）、显式 Agent 无权/停用拒绝（403/404） |
| **P0** | 知识库范围严格交集（User ∩ Agent ∩ @） | `server/src/security/policyEngine.ts`<br>`server/src/ragEngine.ts` | 单元 + SQLite & PG 集成 | **PASS** | `@` 不可突破 Agent 授权集合；空集合明确返回 0 命中 |
| **P0** | Prompt 信任边界 | `server/src/security/policyEngine.ts`<br>`server/src/routes/agentRoutes.ts` | 单元 + SQLite & PG 集成 | **PASS** | 拒绝客户端伪造 `system`/`tool`/`tool_call_id`（400）；历史与 Checkpoint 一律服务端读取 |
| **P0** | 数据出境网关与密级封顶 | `server/src/security/policyEngine.ts`<br>`server/src/llm/unifiedProvider.ts` | 单元 + SQLite & PG 集成 | **PASS** | 拦截云元数据 SSRF 与 `file://`；公网模型防伪造 `isExternal=false`；外部模型阻断 L3/L4 原文与派生数据 |
| **P0** | 原子累计披露 DLP & Buffered SSE Response DLP | `server/src/store.ts`<br>`server/src/security/policyEngine.ts` | 100 并发 SQLite & PG + 单元 | **PASS** | 100 路并发双库 0 超额，故障关闭；跨分块手机号/密钥在发往浏览器前完成脱敏 |
| **P0** | 认证签名与 KMS 密钥分离、生产门禁与 CORS | `server/src/security/crypto.ts`<br>`server/src/auth.ts` | `tests/unit.security.test.ts` | **PASS** | 生产缺/弱/同密钥强失败；支持 `WAI_KMS_PREVIOUS_KEYS` 轮换与一次性 `/auth/bootstrap` |
| **P1** | Agent Runtime 状态机、Goal Verification 与 ReAct | `server/src/agent/runtime.ts` | SQLite & PG 集成测试 | **PASS** | 非法迁移拦截；受控并行只读 + 串行审批；触及 `maxTurns` 诚实标 `partial_completed` |
| **P1** | `AbortSignal` 端到端实时取消 | `server/src/agent/runtime.ts`<br>`web/src/components/ChatView.vue` | SQLite & PG 集成测试 | **PASS** | SSE 首包即下发 `event: run`；所有者可中止服务端慢请求，跨用户返回 403 |
| **P1** | 原子人工审批抢占、重启恢复与权限复核 | `server/src/store.ts`<br>`server/src/agent/runtime.ts` | SQLite & PG 集成测试 | **PASS** | 10 并发审批 1 次成功 + 9 次 `409`；真实进程重启后恢复执行；审批期间撤权被拦截 |
| **P1** | SQL 任务队列 Fencing Token 与高并发幂等 | `server/src/jobQueue.ts`<br>`server/src/resilience.ts` | `tests/queue.fencing.test.ts`<br>100 并发集成测试 | **PASS** | 100 并发重复提交 1 建 + 99 去重；跨用户幂等键隔离；过期旧 Worker 写回被 `lease_version` 拒绝；`HALF_OPEN` 限流与信号量原子交接通过 |
| **P1** | 官方 `@modelcontextprotocol/sdk` MCP 客户端 | `server/src/mcp/mcpManager.ts` | SQLite & PG 集成测试 | **PASS** | Streamable HTTP 端到端通过；新工具默认禁用；Schema 校验生效 |
| **P2** | Skills 三层渐进式披露 | `server/src/skills/skillLoader.ts` | 代码集成 + 回归验证 | **PARTIAL** | Catalog / `SKILL.md` / `references/` 按需加载与工具交集已实现；宿主机脚本执行因缺少容器沙箱保持**安全禁用** |
| **P2** | Context Engineering（Checkpoint 重载、按模型 Tokenizer、多级压缩） | `server/src/contextCompactor.ts`<br>`server/src/tokenizer.ts` | 单元 + SQLite & PG 集成 | **PASS** | 服务端自动重载 Checkpoint 并做来源撤权复核；Tokenizer 按模型独立校准；非流式 `ttftMs=null` |
| **P2** | SQL 权限下推混合 RAG 与 100k 切片基准 | `server/src/ragEngine.ts`<br>`server/src/store.ts` | `scale_rag_bench.mjs` + 双库 Eval | **PASS** | 1k/10k/100k 切片候选集封顶 200、堆内存稳定 ~72.5MB、0 越权泄露；PostgreSQL `pgvector` HNSW + GIN 生效 |
| **P2** | 附件魔数校验、ZIP 炸弹防护与 VLM 诚实处理 | `server/src/attachments/attachmentService.ts` | `tests/unit.security.test.ts` | **PARTIAL** | 文本/Office/PDF/魔数/ZIP 防护与真实 `image_url` 发送已实现；扫描件 OCR 未内置且未接入实机 VLM 验证 |
| **P3** | Execution Trace 父子 Span 可观测性 | `server/src/db.ts`<br>`server/src/routes/agentRoutes.ts` | SQLite & PG 集成测试 | **PASS** | `wai_execution_traces` 持久化落库，`GET /api/wai/runs/:id/trace` 所有权校验通过 |
| **P3** | Docker 镜像构建与 GitHub Actions CI | `Dockerfile`, `docker-compose.yml`<br>`.github/workflows/ci.yml` | `docker build -t wai-hardening:verify .` | **PASS** | 镜像构建退出码 `0`（非 root 用户 + 健康检查）；CI 含 SQLite、PG+pgvector 与 Docker 三任务 |
| **P3** | 真实本地 `llama-server` / Ollama 推理与冷热 KV Cache 对照实验 | `server/src/llm/unifiedProvider.ts` | 宿主机端口探测 | **BLOCKED** | 当前宿主机无运行中的真实 `llama-server`（`/v1/models` 离线）或 Ollama 实例，未擅自申请收费外部 API |

## 2. 未完全通过项（PARTIAL / BLOCKED）原因与后续方案

1. **真实模型冷热 KV Cache 实测（`BLOCKED`）**
   - **原因**：宿主机未启动真实 GGUF `llama-server` 或 Ollama 服务，且按规范禁止擅自消耗外部付费 API。
   - **已采取措施**：已在模拟流式端点完整验证流式首 Token TTFT、非流式 `ttftMs: null` 与真实引擎 `cached_tokens` 提取逻辑，并在管理端遥测面板暴露展示。
   - **后续方案**：在挂载真实 GGUF 模型的机器上运行 `llama-server --cache-prompt` 后执行冷/热前缀对照脚本即可补齐实机曲线。
2. **Skills 宿主机脚本隔离执行（`PARTIAL`）**
   - **原因**：在未接入独立容器/WASM/微虚拟机隔离沙箱前，仅依赖布尔标记存在宿主机命令注入风险。
   - **已采取措施**：运行时强制 `scriptsAllowed = false`（状态记为 `disabled_pending_sandbox`），保障系统安全底线。
   - **后续方案**：后续引入一次性只读挂载容器或沙箱执行器并通过安全测试后再开放脚本执行。
3. **扫描 PDF OCR 与实机 VLM 图像理解（`PARTIAL`）**
   - **原因**：项目未内置重型 OCR 引擎，且当前无运行中实机 VLM。
   - **已采取措施**：严禁将图片占位文本伪装为已识别；已按 OpenAI 兼容多模态规范实现真实 `image_url` 发送，未绑定 VLM 时明确提示用户。
