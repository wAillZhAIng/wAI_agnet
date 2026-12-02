# wAi — Enterprise Knowledge Workspace

[中文文档](./README_CN.md)

**wAi** is a standalone, self-hosted Enterprise Knowledge Workspace engineered for secure multi-department RAG, local `llama.cpp` GGUF inference management, chunk-level ACL isolation, persistent DLP protection, and production-grade reliability.

---

## Core Architecture & Engineering Capabilities

- **Dual Relational Persistence (SQLite WAL + PostgreSQL)**:
  - Runs out-of-the-box on Node.js 24 built-in SQLite (`node:sqlite` WAL mode at `data/wai.db`) with zero native compilation.
  - Switch seamlessly to PostgreSQL (`pg`) in production by setting `DATABASE_URL=postgres://...`.
- **Full Hybrid RAG Retrieval Pipeline**:
  - **Chunk-Level ACL Pre-Filter**: Evaluates department tags, L1–L4 security clearance, cross-department shares, and expiration *before* scoring — strict **Zero Existence Disclosure**.
  - **Hybrid Vector + BM25 + RRF + Rerank**: Real dense embeddings via `llama.cpp` `/v1/embeddings` or OpenAI-compatible APIs (with deterministic 256-d fallback offline), bilingual CJK+Latin BM25 (`k1=1.5, b=0.75`), Reciprocal Rank Fusion, and live `llama.cpp` `/v1/reranking`.
- **Persistent SQL-Backed Async Job Queue & Resilience**:
  - SQL-backed worker pool (`wai_jobs`) with **idempotency-key deduplication**, exponential backoff retries, dead-letter tracking, and crash recovery.
  - Three-state **Circuit Breaker** (`CLOSED / OPEN / HALF_OPEN`), concurrency semaphore governor, and explicit upstream timeouts (`AbortSignal.timeout`).
- **Real Tokenizer Calibration & Stable Prompt Cache**:
  - Real `cl100k_base` BPE counting (`gpt-tokenizer`) + exact `llama-server POST /tokenize` + online dynamic scale calibration from real `usage.prompt_tokens`.
  - Strict static-prefix ordering (`System Prompt → Verified Long-Term Memory Snapshot → Context Checkpoint → Recent History → Current Turn Dynamic RAG attached ONLY to the latest user message`) with SHA-256 prefix fingerprinting.
- **Default-Deny Auth & Persistent SQL DLP**:
  - Global Default-Deny authentication middleware (`globalAuthGate`) + `requireSuperAdmin` RBAC + department invite links (`/?invite=...`).
  - Cross-department Shared Space with SQL-persisted cumulative disclosure tracking (`wai_dlp_usage`), sensitive field redaction, per-turn quote caps, and read-time memory source-revocation checks.
- **Real Cloud Document Connectors**:
  - Asynchronous remote API sync for **GitHub**, **GitLab**, **Notion**, **Confluence**, **Yuque**, **Feishu**, and **Web URLs**, automatically chunking, embedding, and tagging default department ACLs.
- **Native `llama.cpp` & Ollama Management**:
  - Scan local `.gguf` directories, launch/stop managed `llama-server` nodes (Chat / Embedding / Rerank / VLM with `-ngl`, `-c`, `-np`, KV quantization, Flash Attention), inspect live logs, and register directly into the SQL model catalog.

---

## Quick Start

### Prerequisites
- **Node.js 24+** (uses native `node:sqlite`)
- Optional: PostgreSQL 15+ (via `DATABASE_URL`)
- Optional: `llama-server` (`llama.cpp`) or Ollama for local GGUF inference

### Install & Run

```bash
git clone https://github.com/wAillZhAIng/wAI_agnet.git
cd wAI_agnet

# Install dependencies & build
npm install
npm --prefix server install && npm --prefix server run build
npm --prefix web install && npm --prefix web run build

# Start production server (default http://0.0.0.0:3800)
node server/dist/index.js
```

Or with Docker:
```bash
cp .env.example .env
docker compose up -d --build
```

### Default Super Admin Account
On first boot with an empty database, wAi seeds a single clean administrator account:
- **Username**: `admin`
- **Password**: `admin123` (please change immediately after login in **Settings → Accounts & Department Permissions**)

---

## Project Structure

```text
├── server/src/
│   ├── db.ts                # Unified SQLite (Node 24 WAL) & PostgreSQL adapter
│   ├── store.ts             # Async relational repository + atomic SQL DLP ledger
│   ├── auth.ts              # HMAC auth + Default-Deny globalAuthGate + RBAC
│   ├── ragEngine.ts         # ACL Pre-Filter + Hybrid Vector/BM25/RRF/Rerank + DLP + Memory Guard
│   ├── jobQueue.ts          # Persistent SQL async job queue & worker pool
│   ├── resilience.ts        # 3-state Circuit Breaker, backoff retry & concurrency governor
│   ├── tokenizer.ts         # BPE gpt-tokenizer + llama /tokenize + online scale calibration
│   ├── contextCompactor.ts  # Auto context compaction & checkpointing
│   ├── cloudSync.ts         # Real remote sync for GitHub/GitLab/Notion/Confluence/Yuque/Feishu/URL
│   ├── llamaManager.ts      # Managed & remote llama-server lifecycle + GGUF scanner
│   └── index.ts             # Express API server & Prompt-Cache-stable Chat endpoint
└── web/src/
    ├── App.vue              # 3-module workspace shell (Chat / Knowledge Base / Settings)
    ├── components/          # ChatView, KnowledgeView, LoginView & Settings tabs (incl. Queue & Breakers)
    └── stores/wai.ts        # Pinia state store
```
