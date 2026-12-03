# wAi — 企业级 AI 智能体与知识库工作台

[English README](README.md)

**wAi** 是一套面向企业私有化部署的 AI 智能体与知识库工作台，基于 **Vue 3 + TypeScript + Node.js 24 + SQLite WAL/FTS5 / PostgreSQL + pgvector** 构建。

核心产品原则：
- **One Agent, One Primary LLM**：每个智能体绑定一个主语言模型，统一完成普通对话、意图路由、多步 ReAct 决策、工具调用与最终回答，不要求用户重复配置 Planner / Generator / ReAct 模型。
- **One Runtime, Multiple Agents**：所有智能体共享统一后端 Agent Runtime、安全策略引擎与模型资源注册中心。
- **前端极简、后端解耦**：保留四个一级导航——**对话、知识库、智能体、设置中心**。

---

## 功能成熟度矩阵（如实标注）

| 模块能力 | 当前状态 | 说明 |
|---|---|---|
| 默认拒绝认证、RBAC、部门与 L1–L4 密级、签名/加密密钥分离、CORS 白名单 | **已实现并验证** | 单元 + SQLite + PostgreSQL 自动化测试通过 |
| 统一 `SecurityPolicyEngine`、数据出境网关、知识库严格交集（`用户 ∩ 智能体 ∩ @范围`）、Prompt 信任边界 | **已实现并验证** | 拦截伪造 `system`/`tool` 消息、元数据 SSRF 及云端模型访问 L3/L4 |
| 原子事务累计 DLP（故障关闭）+ 非切词边界滑窗 SSE Response DLP | **已实现并验证** | SQLite WAL 与 PostgreSQL `pg_advisory_xact_lock` 100 路并发通过 |
| Agent Runtime 状态机、Goal Verification、ReAct（只读并行+写入串行）、`AbortSignal` 取消、原子审批抢占与重启恢复 | **已实现并验证** | 10 路并发审批至多执行 1 次 + 真实进程重启恢复通过 |
| 官方 `@modelcontextprotocol/sdk` MCP 客户端（Streamable HTTP + 仅超管白名单 Stdio、新工具默认禁用、Schema 校验） | **已实现并验证** | Streamable HTTP 端到端通过；Stdio 最小环境变量隔离 |
| 三层渐进式披露 Skills（Catalog / `SKILL.md` / `references/`） | **已实现（脚本禁用）** | 宿主机脚本执行保持默认禁用，等待容器级沙箱验收 |
| 服务端单一数据源上下文（Checkpoint 自动重载、多级压缩冷归档、结构化 Pinned Facts、按模型校准 Tokenizer） | **已实现并验证** | 来源文档撤权/删档后自动停止注入对应派生记忆、事实与检查点 |
| SQL 权限下推混合 RAG（SQLite FTS5 / PostgreSQL `pgvector` HNSW + `GIN` + RRF + Rerank） | **已实现并验证** | 完成 1,000 / 10,000 / 100,000 切片压测（堆内存稳定 ~72.5 MB，0 越权泄露） |
| 多格式附件（`PDF/DOCX/XLSX/PPTX/MD/TXT/CSV/JSON/PNG/JPG/WEBP`）魔数校验与压缩炸弹防护 | **已实现并验证** | 仅当主模型支持 VLM 时发送真实 `image_url`；未内置扫描件 OCR |
| 真实本地 `llama-server` / Ollama 冷热 KV Cache 对照压测 | **尚未验证（`BLOCKED`）** | 需在部署了真实 GGUF / Ollama 推理节点的宿主机执行 |
| 隔离沙箱 Skill 脚本执行与内建 OCR 引擎 | **规划中** | 在隔离运行环境验收前保持安全禁用 |

---

## 四大一级导航

1. **对话**（`web/src/components/ChatView.vue`）：`max-w-5xl` 拓宽极简输入栏（左下顺序：`[✦ 智能体名 ▾]` → `[📎 上传附件]` → `[@]` 多层级范围选择器，支持共享空间/知识库/文件夹/文件），SSE 流式输出、实时取消、来源引用与无超时持久化人工审批。
2. **知识库**（`web/src/components/KnowledgeView.vue`）：部门知识库、跨部门共享空间、文件夹分组、普通 Chunk / ACL Chunk 双切片模式与文档级 DLP 策略。
3. **智能体**（`web/src/components/AgentsView.vue`）：方案 C 三栏设计（左智能体列表 + 中统一配置 + 右实时对话预览），创建者决定「仅本人可见」或「共享给本部门」，统一绑定主语言模型、Skills、MCP 工具、知识库与记忆。
4. **设置中心**（`web/src/components/settings/SettingsView.vue`）：账号与部门权限、长期记忆、统一模型资源注册中心、`llama.cpp` / Ollama 引擎、本地解析与云端文档连接器、存储管理及仅超管可见的系统监控与检索评测面板。

---

## 快速启动与测试

```bash
# 1. 安装依赖并构建
npm --prefix server ci
npm --prefix web ci
npm --prefix server run build
npm --prefix web run build

# 2. 启动开发服务（访问 http://127.0.0.1:3800）
npm --prefix server start

# 3. 运行自动化测试套件（安全 / 队列 Fencing Token / SQLite WAL 全链路集成）
npm --prefix server test

# 4. 可选：对真实 PostgreSQL + pgvector 运行全链路集成测试
TEST_DATABASE_URL="postgres://wai:pass@127.0.0.1:5432/wai_test" npx --prefix server vitest run tests/integration.harness.test.ts
```

> 生产部署（`NODE_ENV=production`）要求必须配置两把**互不相同且 ≥ 24 字符**的强随机密钥 `WAI_AUTH_SECRET` 与 `WAI_KMS_KEY`，否则拒绝启动；首次空库请配置强口令 `WAI_INITIAL_ADMIN_PASSWORD` 或调用 `POST /api/wai/auth/bootstrap` 完成初始化。详见 [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md)。

---

## 工程交付文档索引

全部技术报告与验收证据位于 [`docs/`](docs/) 目录：

- [ENGINEERING_AUDIT.md](docs/ENGINEERING_AUDIT.md) — 真实源码缺陷审计与修复台账
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — 系统分层架构与模块职责
- [SECURITY_MODEL.md](docs/SECURITY_MODEL.md) — 统一安全策略、数据出境与 DLP 边界说明
- [AGENT_RUNTIME.md](docs/AGENT_RUNTIME.md) — Runtime 状态机、ReAct、Goal Verification 与审批恢复
- [CONTEXT_ENGINEERING.md](docs/CONTEXT_ENGINEERING.md) — 上下文单一数据源、Token 预算与压缩归档
- [MCP_SKILLS_GUIDE.md](docs/MCP_SKILLS_GUIDE.md) — 官方 MCP SDK 接入与 Skills 渐进式披露
- [DATABASE_MIGRATION.md](docs/DATABASE_MIGRATION.md) — SQLite / PostgreSQL 迁移与回滚手册
- [TEST_REPORT.md](docs/TEST_REPORT.md) — 自动化测试执行证据报告
- [PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md) — 分级切片与高并发基准测试报告
- [DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) — Docker / 宿主机部署与安全运维手册
- [ACCEPTANCE_REPORT.md](docs/ACCEPTANCE_REPORT.md) — 正式 `PASS / PARTIAL / BLOCKED` 验收矩阵
- [CHANGELOG.md](docs/CHANGELOG.md) — 详细变更日志
