# wAi Agent Harness 工程缺陷审计与整改基线报告

> 审计基线分支：`main` (`f30a0b4`) → 整改分支：`feat/harness-hardening`
> 审计方式：基于最新真实源码逐行静态审计 + 失败用例复现 + 修复后自动化回归验证

## 1. 审计范围与运行环境基线

- **后端源码**：`server/src/`（Node.js `v24.21.0` + TypeScript + Express）
- **前端源码**：`web/src/`（Vue 3 + TypeScript + Pinia + Tailwind CSS v4）
- **实测宿主环境**：Intel Core i5-12490F（6 核 12 线程），32 GB RAM，Windows 11，Docker `29.9.2`
- **实测数据库**：SQLite WAL + FTS5（内置 `node:sqlite`）及 Docker `pgvector/pgvector:pg16`
- **外部实机推理探测**：`http://127.0.0.1:11434` (Ollama) 离线；`http://127.0.0.1:8081/v1/models` 未检测到真实 `llama-server`（真实模型集成项在验收报告中如实标记为 `BLOCKED`）。

## 2. 发现的真实工程缺陷清单与修复状态

| 编号 | 级别 | 模块与代码路径 | 缺陷描述与复现条件 | 影响范围 | 修复实现与回归验证 | 状态 |
|---|---|---|---|---|---|---|
| AUD-01 | **P0** | `server/src/auth.ts`<br>`server/src/security/crypto.ts` | 认证签名密钥与 AES-256-GCM 加密密钥共享同一个固定默认字符串，生产模式缺少启动强校验与密钥轮换机制；`index.ts` 使用全开放 `cors()` | 认证伪造、密文泄露、跨域攻击 | 拆分 `WAI_AUTH_SECRET` 与 `WAI_KMS_KEY`，新增 `WAI_KMS_PREVIOUS_KEYS` 轮换、`validateSecurityStartup()` 生产强失败、可配置 `CORS_ALLOWED_ORIGINS` 及一次性 `/api/wai/auth/bootstrap` | **已修复**（`unit.security.test.ts` 通过） |
| AUD-02 | **P0** | `server/src/routes/agentRoutes.ts`<br>`server/src/index.ts` | `POST /api/wai/runs/:id/cancel` 无所有权校验；`POST /api/wai/context/compact` 未校验 `sessionId` 归属；显式指定无权限/停用 Agent 时静默回退至默认 Agent | 越权取消他人任务、篡改他人会话归档、绕过 Agent 范围隔离 | 建立 `SecurityPolicyEngine`，取消任务与追踪接口严格校验 `canCancelRun`，压缩接口校验 `findSessionForUser`，显式 `agentId` 无权/停用返回 `403/404` | **已修复**（`integration.harness.test.ts` 通过） |
| AUD-03 | **P0** | `server/src/ragEngine.ts`<br>`server/src/agent/runtime.ts` | `@` 会话范围选择直接覆盖 `agent.kbIds` 与 `includeSharedSpace`，且空 `kbIds: []` 被解释为不限知识库 | 用户可通过 `@` 突破智能体授权知识库边界 | `securityPolicy.computeEffectiveKbScope()` 强制计算 `User ∩ Agent ∩ Session` 严格交集，空集合返回 `isEmptyAuthorization: true` 且零检索 | **已修复**（单元+双库集成通过） |
| AUD-04 | **P0** | `server/src/routes/agentRoutes.ts` | 客户端可提交 `role: 'system'`、`role: 'tool'`、`tool_call_id` 及不可信 `contextSummary` | 提示词与历史伪造（Prompt Trust Boundary 破坏） | 新增 `assertCleanClientChatInput()` 拦截伪造角色返回 `400`；历史消息与 Checkpoint 一律从服务端已验证会话读取 | **已修复**（单元+双库集成通过） |
| AUD-05 | **P0** | `server/src/routes/agentRoutes.ts`<br>`server/src/security/policyEngine.ts` | 非管理员创建模型时可手工传 `isExternal: false` 伪装外部云端接口绕过 L3/L4 拦截；缺乏元数据 SSRF 防护 | L3/L4 机密数据外发至云端、云元数据 SSRF | 建立 `DataEgressGateway.validateEndpointDestination()`：拦截 `169.254.169.254`/`file://` 等，公网地址强制服务端判定 `isExternal=true` | **已修复**（单元+双库集成通过） |
| AUD-06 | **P0** | `server/src/agent/runtime.ts`<br>`server/src/security/policyEngine.ts` | 缺乏最终输出及 SSE 流式 Response DLP；旧版流式切分若落在手机号/密钥中间会提前漏发给浏览器 | 敏感信息在流式阶段提前外泄 | 新增 `applyResponseDlp()` 与边界安全滑窗 `createBufferedSseDlp()`（不在 token 中间切断），高敏/跨部门会话启用缓冲后输出 | **已修复**（单元+双库集成通过） |
| AUD-07 | **P0** | `server/src/store.ts`<br>`server/src/agent/runtime.ts` | `checkAndRecordDlpAtomic` 异常时未显式故障关闭；会话保存的 `compactedSummary` 检查点在下一轮未被重新加载，且未对派生摘要/固定事实进行撤权复核 | 历史检查点丢失或绕过已撤权文档 | `checkAndRecordDlpAtomic` 异常时 `failedClosed: true` 阻断；`runtime.ts` 强制从 DB 重载并复核 `compactedSourceDocIds`、`PinnedFacts` 与 `Memories` | **已修复**（100 路双库并发通过） |
| AUD-08 | **P1** | `server/src/agent/runtime.ts`<br>`server/src/store.ts` | `resolveToolApprovalAndResume` 存在读-改竞态导致并发批准重复执行高风险工具；批准后未复核最新权限且未恢复剩余多工具队列与 ReAct 循环；达到 `maxTurns` 仍标 `completed` | 并发双写、权限撤销后越权执行、虚假成功 | 实现 DB 事务 `claimApprovalAtomically()`（10 并发仅 1 次成功、9 次 `409`），批准后重检权限并恢复完整 ReAct，支持 `execution_unknown` 与 `partial_completed` + Goal Verification | **已修复**（双库集成+重启恢复通过） |
| AUD-09 | **P1** | `server/src/jobQueue.ts`<br>`server/src/resilience.ts` | Worker 完成更新缺少 Fencing Token（过期旧 Worker 可覆盖新 Worker 状态）；`HALF_OPEN` 熔断无并发限制；`ConcurrencyGovernor` 槽位交接存在竞态且缺少双释放保护 | 分布式任务状态覆盖、熔断雪崩、并发超限 | 引入单调递增 `lease_version` Fencing Token 与用户作用域幂等键；熔断 `HALF_OPEN` 限制探针并发；信号量实现原子槽位直交接 + 双释放免疫 + `AbortSignal` | **已修复**（`queue.fencing.test.ts` + `unit.security.test.ts` 通过） |
| AUD-10 | **P1** | `server/src/mcp/mcpManager.ts` | 手写不完整 JSON-RPC（缺 `notifications/initialized`、协议协商、Session ID、分页）；新发现只读工具默认启用；缺少入参 Schema 校验 | MCP 协议兼容性差、未经审核工具自动暴露 | 迁移至官方 `@modelcontextprotocol/sdk`（`Client` + `StreamableHTTPClientTransport` + `StdioClientTransport`），新工具默认 `enabled=false` 并执行 JSON Schema 校验 | **已修复**（双库集成通过） |
| AUD-11 | **P2** | `server/src/ragEngine.ts`<br>`server/src/store.ts`<br>`server/src/tokenizer.ts`<br>`server/src/llm/unifiedProvider.ts` | 每次 RAG 默认 `listAllChunks()` 全表入内存；全局共享单一 tokenizer 校准比例；非流式请求把总延迟错误记为 TTFT；附件缺少魔数与 ZIP 炸弹校验 | 大规模切片 OOM、Token 误估、TTFT 失真、畸形附件攻击 | 新增 `queryAuthorizedCandidateChunks()` SQL 下推（100k 切片堆内存稳定 72.5MB）；按模型独立校准 Tokenizer；仅真实流式首 token 计 TTFT；增加附件魔数/ZIP 限制及真实 VLM `image_url` | **已修复**（100k 压测+全套测试通过） |
