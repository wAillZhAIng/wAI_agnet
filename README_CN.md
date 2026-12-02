# wAi — 企业知识库工作台

[English README](./README.md)

**wAi** 是一套完全独立、可私有化部署的企业级知识库工作台，面向多部门安全隔离 RAG 检索、本地 `llama.cpp` GGUF 推理引擎托管、切片级 ACL 权限控制、SQL 持久化 DLP 防泄漏护栏与生产级工程可靠性而构建。

---

## 核心架构与工程能力

- **双关系型数据库持久化（SQLite WAL + PostgreSQL）**：
  - 开箱即用，默认基于 Node.js 24 原生内置 SQLite（`node:sqlite` WAL 模式，位于 `data/wai.db`），零 C++ 编译依赖。
  - 配置环境变量 `DATABASE_URL=postgres://...` 即可无缝切换至 PostgreSQL 生产集群。
- **完整 Hybrid 混合 RAG 检索链路**：
  - **切片级 ACL 检索前硬过滤（Pre-Filter）**：在向量与关键词打分前严格按部门标签、L1–L4 密级、跨部门共享与有效期过滤，实现**零存在性泄露**。
  - **Vector + BM25 + RRF + Rerank**：支持调用本地 `llama.cpp` `/v1/embeddings` 或 OpenAI 兼容接口生成真实稠密向量（离线自动降级至 256 维本地特征向量），融合中英双语 BM25（`k1=1.5, b=0.75`）、RRF 倒数排序融合与在线 `llama.cpp` `/v1/reranking` 重排。
- **持久化异步任务队列与故障熔断**：
  - 基于关系表的异步任务队列与 3 并发 Worker 池（`wai_jobs`），支持**幂等键去重（idempotency_key）**、指数退避重试、死信队列（`dead`）与服务重启后断电自动恢复。
  - 内置通用**三态故障熔断器（`CLOSED / OPEN / HALF_OPEN`）**、并发信号量限流与显式超时控制（`AbortSignal.timeout`）。
- **真实 Tokenizer 校准与 Prompt Cache 稳定前缀**：
  - 采用真实 `cl100k_base` BPE 分词（`gpt-tokenizer`）+ `llama-server POST /tokenize` 精确计数 + 基于真实 `usage.prompt_tokens` 的在线动态系数校准。
  - 严格静态前缀排序（`静态系统提示词 → 已验证长期记忆快照 → 上下文压缩检查点 → 历史对话 → 本轮动态 RAG 片段仅附着于最新提问`），并计算 SHA-256 前缀指纹以最大化复用 KV / Prompt Cache。
- **默认拒绝鉴权与 SQL 持久化 DLP**：
  - 全局 Default-Deny 鉴权中间件（`globalAuthGate`）+ `requireSuperAdmin` 管理接口强隔离 + 部门专属邀请链接（`/?invite=...`）。
  - 跨部门共享空间内置 SQL 原子累计披露计数（`wai_dlp_usage`，服务重启不丢失、并发安全）、敏感字段脱敏、单次截断与长期记忆读时撤权实时校验。
- **真实云端文档连接器同步**：
  - 支持 **GitHub / GitLab / Notion / Confluence / 语雀 / 飞书 / 网页 URL** 的真实 API 拉取、正文提取、异步切分向量化并自动绑定默认部门 ACL。
- **原生 `llama.cpp` & Ollama 引擎托管**：
  - 本地 `.gguf` 目录扫描、可视化拉起/停止 `llama-server`（支持 Chat / Embedding / Rerank / VLM 及 `-ngl / -c / -np / KV 量化 / Flash Attention`）、实时进程日志与一键注册模型库。

---

## 快速启动

### 环境要求
- **Node.js 24+**（内置 `node:sqlite`）
- 可选：PostgreSQL 15+（通过 `DATABASE_URL` 启用）
- 可选：本地 `llama-server`（`llama.cpp`）或 Ollama

### 安装与运行

```bash
git clone https://github.com/wAillZhAIng/wAI_agnet.git
cd wAI_agnet

# 安装依赖并构建前后端
npm install
npm --prefix server install && npm --prefix server run build
npm --prefix web install && npm --prefix web run build

# 启动生产服务（默认监听 http://0.0.0.0:3800）
node server/dist/index.js
```

或使用 Docker 一键启动：
```bash
cp .env.example .env
docker compose up -d --build
```

### 初始超级管理员账号
首次在空库启动时自动初始化唯一管理员账号：
- **账号**：`admin`
- **密码**：`admin123`（登录后请在「设置中心 → 账号与部门权限」中及时修改密码）
