# wAi Agent Runtime 执行架构与状态机设计

核心实现：[server/src/agent/runtime.ts](file:///d:/RAGAGENT/server/src/agent/runtime.ts)

## 1. 三条统一执行路径（共享同一主模型）

1. **Direct Chat**：无需知识库或工具的通用问答/写作，单轮调用主语言模型，不启动多余工具循环。
2. **Standard RAG**：单轮混合检索（SQL 下推 + FTS5/GIN + pgvector/向量 + RRF + Rerank + 原子 DLP）后将授权片段置于稳定前缀之后的动态区交由主模型作答。
3. **Agentic RAG / ReAct**：当智能体绑定了已审核启用的 MCP 工具，或任务涉及多步交叉分析且主模型通过了真实 Function Calling 探测时启动 ReAct 循环；若主模型未通过 FC 校验，明确记录 `degradedReason` 并平稳降级。

## 2. 持久化状态机（AgentRunStatus）

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running
  queued --> cancelled
  queued --> failed
  running --> waiting_approval
  waiting_approval --> running: approved / rejected / revoked
  waiting_approval --> cancelled
  waiting_approval --> failed
  running --> completed
  running --> partial_completed
  running --> failed
  running --> cancelled
  running --> timed_out
  running --> execution_unknown
```

所有状态迁移均经由 `canTransitionRunStatus()` 校验，禁止终态逆向回跳。

## 3. ReAct 循环与受控并行策略

每轮循环严格执行：
`预算复核 → LLM 决策 → ToolCall 解析 → JSON Schema 校验 → 权限复核 → 并发/串行分发 → DLP 脱敏 Observation → 进展与重复检测 → Goal Verification`

- **受控并行只读工具**：同一轮中的 `rag_search` 与无需审批的 `read` 型 MCP 工具通过 `Promise.all` 受控并行执行。
- **串行有副作用工具**：写入（`write`）、外发（`egress`）、高风险（`high_risk`）工具严格串行处理；触发人工审批时将**剩余待执行工具队列（`remainingToolCalls`）与完整 `llmMessages`** 序列化持久化至 `wai_tool_approvals`。
- **循环终止护栏**：`maxTurns`、最大工具调用次数（12 次）、单次 Run 累计 Token 上限（120,000）、重复调用检测、连续 2 轮无新增证据强收敛；若因触及 `maxTurns` 停止，明确标记为 `partial_completed`，**绝不虚假宣称 `completed`**。

## 4. Goal Verification 与可观测追踪

- **Goal Verification**（`verifyRunGoal()`）：基于真实工具回执数、授权引用数、终态与是否触及轮次上限输出结构化 `outcome`（`achieved` / `partial` / `insufficient_evidence` / `failed` / `waiting_approval` / `cancelled` / `timed_out` / `execution_unknown`）。
- **Execution Trace & Spans**（`wai_execution_traces` + `GET /api/wai/runs/:id/trace`）：明确区分 `router`、`rag`、`skill`、`llm`、`tool_proposed`、`tool_exec`、`approval`、`dlp`、`verify` 各类 Span，绝不把模型自然语言自述当作真实工具执行证据。

## 5. 取消（AbortSignal）与持久化人工审批恢复

- **端到端取消**：SSE 流式接口在进入推理前即下发 `event: run`（含 `runId`），前端点击「停止」调用 `POST /api/wai/runs/:id/cancel`（校验所有权）触发服务端 `AbortController.abort()`，透传至 LLM、Embedding、Rerank、MCP、重试等待与并发排队等待。对已发出的不可逆外部操作诚实提示以实际外部回执为准。
- **原子审批抢占与重启恢复**：
  - `repo.claimApprovalAtomically()` 在数据库事务内抢占 `status = 'waiting_approval'`，10 并发点击批准严格仅 1 次成功、9 次返回 `409 Conflict`。
  - 审批无超时自动拒绝，服务重启后可从 `wai_tool_approvals` 完整恢复执行。
  - 批准后执行前**重新校验**用户状态、Agent 状态、工具绑定、MCP Server 状态及当前模型密级策略；若审批等待期间权限被撤回，立即拦截执行并记入审计日志。
  - 外部写入传递幂等键 `_wai_idempotency_key`；若调用期间发生网络超时/断连导致结果无法确认，立即标记为 `execution_unknown`，禁止盲目重试。
