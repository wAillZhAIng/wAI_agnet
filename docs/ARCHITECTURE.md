# wAi 企业级 AI 智能体与知识库工作台架构文档

## 1. 产品与架构核心原则

wAi 坚持 **“前端极简统一，后端模块化解耦”**：

- **One Agent, One Primary LLM**：每个智能体绑定一个主语言模型，统一负责普通对话、意图路由、多步 ReAct 决策、Function Calling、Skills 策略判断与最终回答，不要求用户额外配置 Planner / Generator / ReAct 独立模型。
- **One Runtime, Multiple Agents**：所有智能体共享统一后端 `AgentRuntime` 执行引擎与安全治理层。
- **统一模型资源注册中心**：`wai_models` 为模型配置的单一数据源；Embedding / Rerank 保持独立基础设施角色。
- **四大一级导航**：对话（`ChatView.vue`）、知识库（`KnowledgeView.vue`）、智能体（`AgentsView.vue`，方案 C 三栏布局）、设置中心（`SettingsView.vue`）。

## 2. 系统分层架构图

```mermaid
flowchart TB
  subgraph UI["Frontend (Vue 3 + Pinia + Tailwind v4)"]
    Chat["对话 (max-w-5xl 极简输入栏: Agent | 上传 | @)"]
    KB["知识库 (部门库 + 共享空间 + ACL/DLP)"]
    Agents["智能体 (左列表 + 中配置 + 右实时预览)"]
    Settings["设置中心 (模型库 / 引擎 / 解析 / 管理员遥测)"]
  end

  subgraph Security["P0 Security & Egress Layer"]
    Auth["Default-Deny Auth Gate (auth.ts)"]
    Policy["SecurityPolicyEngine + DataEgressGateway + Buffered SSE DLP (policyEngine.ts)"]
    Crypto["Separated Auth HMAC / AES-256-GCM KMS (crypto.ts)"]
  end

  subgraph Harness["P1/P2 Agent Harness Runtime"]
    Router["Execution Router (Direct / Standard RAG / Agentic RAG)"]
    Runtime["AgentRuntime + State Machine + Goal Verification (runtime.ts)"]
    Context["Server-SSOT Context + Per-Model Tokenizer + Compactor"]
    Skills["3-Layer Progressive Disclosure Skills (skillLoader.ts)"]
    MCP["Official @modelcontextprotocol/sdk Client (mcpManager.ts)"]
    LLM["UnifiedLLMProvider (Stream TTFT + Engine Cache Metrics)"]
  end

  subgraph Data["RAG, Async Jobs & Persistence"]
    RAG["SQL-Pushdown Hybrid RAG (FTS5/GIN + pgvector HNSW + RRF + Rerank + Atomic DLP)"]
    Queue["Fenced Leased SQL JobQueue (jobQueue.ts) + Resilience"]
    DB["Dual DB Adapter: SQLite WAL+FTS5 / PostgreSQL+pgvector (db.ts)"]
    Trace["Execution Trace & Spans (wai_execution_traces)"]
  end

  UI --> Auth --> Policy --> Router --> Runtime
  Runtime --> Context
  Runtime --> Skills
  Runtime --> MCP
  Runtime --> LLM
  Runtime --> RAG
  Runtime --> Trace
  RAG --> DB
  Queue --> DB
  Trace --> DB
```

## 3. 核心源码模块映射

| 领域 | 核心文件 | 职责边界 |
|---|---|---|
| 安全与认证 | [auth.ts](file:///d:/RAGAGENT/server/src/auth.ts), [crypto.ts](file:///d:/RAGAGENT/server/src/security/crypto.ts), [policyEngine.ts](file:///d:/RAGAGENT/server/src/security/policyEngine.ts) | 全局默认拒绝鉴权、密钥分离与轮换、统一权限交集计算、出境网关、派生数据溯源复核、流式与非流式 Response DLP |
| 智能体执行 | [runtime.ts](file:///d:/RAGAGENT/server/src/agent/runtime.ts), [unifiedProvider.ts](file:///d:/RAGAGENT/server/src/llm/unifiedProvider.ts), [agentRoutes.ts](file:///d:/RAGAGENT/server/src/routes/agentRoutes.ts) | 三路径路由、持久化 Run 状态机、ReAct 多工具循环、Goal Verification、AbortSignal 取消、原子人工审批恢复、Trace 落库 |
| 工具与技能 | [mcpManager.ts](file:///d:/RAGAGENT/server/src/mcp/mcpManager.ts), [skillLoader.ts](file:///d:/RAGAGENT/server/src/skills/skillLoader.ts) | 官方 MCP SDK 客户端、默认禁用策略、Schema 校验；Skills 三层渐进式披露、工具交集约束、脚本默认禁用 |
| 检索与上下文 | [ragEngine.ts](file:///d:/RAGAGENT/server/src/ragEngine.ts), [contextCompactor.ts](file:///d:/RAGAGENT/server/src/contextCompactor.ts), [tokenizer.ts](file:///d:/RAGAGENT/server/src/tokenizer.ts), [attachmentService.ts](file:///d:/RAGAGENT/server/src/attachments/attachmentService.ts) | SQL 下推混合检索、Embedding 空间隔离、多级水位压缩与冷归档、按模型独立校准 Tokenizer、多格式附件魔数安全解析 |
| 存储与可靠性 | [db.ts](file:///d:/RAGAGENT/server/src/db.ts), [store.ts](file:///d:/RAGAGENT/server/src/store.ts), [jobQueue.ts](file:///d:/RAGAGENT/server/src/jobQueue.ts), [resilience.ts](file:///d:/RAGAGENT/server/src/resilience.ts) | SQLite WAL + FTS5 / PostgreSQL + pgvector 双引擎、Fencing Token 任务队列、三态半开限流熔断、原子交接并发信号量 |
