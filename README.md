# wAi — Enterprise AI Agent & Knowledge Workspace

[中文文档](README_CN.md)

**wAi** is a self-hosted enterprise AI agent and knowledge workspace built with **Vue 3 + TypeScript + Node.js 24 + SQLite WAL/FTS5 / PostgreSQL + pgvector**.

Core design principles:
- **One Agent, One Primary LLM**: Each agent binds one primary language model for direct chat, intent routing, ReAct tool calling, and final answer synthesis.
- **One Runtime, Multiple Agents**: All agents share one backend Agent Runtime, Security Policy Engine, and Unified Model Registry.
- **Minimal UI, Modular Backend**: Four top-level navigation areas (**Chat**, **Knowledge Base**, **Agents**, **Settings**).

---

## Capability Status Matrix (Truthful Inventory)

| Capability | Status | Notes |
|---|---|---|
| Unified Auth, RBAC, Dept & L1–L4 Clearance, Key Separation (`WAI_AUTH_SECRET` / `WAI_KMS_KEY`), CORS Allowlist | **Implemented & Verified** | Automated unit + SQLite + PostgreSQL tests |
| Unified `SecurityPolicyEngine`, `DataEgressGateway`, Strict KB Intersection (`User ∩ Agent ∩ Session`), Prompt Trust Boundary | **Implemented & Verified** | Rejects forged `system`/`tool` messages; blocks metadata SSRF & L3/L4 cloud egress |
| Atomic Transactional DLP (`checkAndRecordDlpAtomic`, fail-closed) + Buffered SSE Response DLP | **Implemented & Verified** | 100-way concurrent DLP verified on SQLite WAL & PostgreSQL (`pg_advisory_xact_lock`) |
| Agent Runtime State Machine, Goal Verification, ReAct (parallel read + serial approval), `AbortSignal` Cancel, Atomic Human Approval & Restart Recovery | **Implemented & Verified** | 10-way concurrent approval at-most-once execution + process restart recovery verified |
| Official `@modelcontextprotocol/sdk` Client (Streamable HTTP + Admin-Whitelisted Stdio, Default-Deny Tools, JSON Schema Validation) | **Implemented & Verified** | Streamable HTTP end-to-end verified; Stdio admin-only with minimal env |
| 3-Layer Progressive Disclosure Skills (`SKILL.md` + `references/`) | **Implemented** | Host script execution remains **disabled by default** pending container sandbox isolation |
| Server-SSOT Context Engineering (Rolling Checkpoint Reload, Multi-Level Compaction, Cold Archives, Structured Pinned Facts, Per-Model Tokenizer) | **Implemented & Verified** | Provenance re-validation blocks revoked/reclassified source docs |
| SQL-Pushdown Hybrid RAG (SQLite FTS5 / PostgreSQL `pgvector` HNSW + `GIN` + RRF + Rerank) | **Implemented & Verified** | 1k / 10k / 100k chunk benchmark verified (heap flat ~72.5 MB, 0 unauthorized leaks) |
| Multi-Format Attachments (`PDF/DOCX/XLSX/PPTX/MD/TXT/CSV/JSON/PNG/JPG/WEBP`) with Magic-Byte & ZIP-Bomb Guards | **Implemented & Verified** | Multimodal `image_url` sent only when primary model supports VLM; OCR for scanned PDFs not bundled |
| Live Local `llama-server` / Ollama Real-Model KV Cache Cold/Warm Benchmark | **Not Verified on CI/Dev Host (`BLOCKED`)** | Requires running local GGUF / Ollama service on target machine |
| Sandboxed Skill Script Execution & Native OCR Engine | **Planned** | Disabled/explicitly flagged until isolated execution runtime is added |

---

## Architecture & Four Navigation Modules

1. **Chat (`web/src/components/ChatView.vue`)**: Widened `max-w-5xl` minimal composer (`[Agent ▾]` → `[Attach]` → `[@]` multi-level scope picker for Shared Space / KB / Folder / File), SSE streaming with buffered Response DLP, real backend cancel, citations, and persistent human-in-the-loop approval cards.
2. **Knowledge Base (`web/src/components/KnowledgeView.vue`)**: Department KBs, Cross-Department Shared Space, folder organization, Standard vs ACL Chunk mode, and per-document DLP policies.
3. **Agents (`web/src/components/AgentsView.vue`)**: Three-column editor (Agent List | Unified Config | Live Test Preview), creator-chosen visibility (`private` / `department`), single primary model binding, Skills, MCP tools, KB & memory settings.
4. **Settings (`web/src/components/settings/SettingsView.vue`)**: RBAC & invites, Long-term Memory, Unified Model Registry, `llama.cpp` / Ollama management, Parsers & Cloud Connectors, Storage, and Super-Admin Telemetry & RAG Evaluation (`TelemetryTab.vue`).

---

## Quick Start (Development)

```bash
# 1. Install dependencies
npm --prefix server ci
npm --prefix web ci

# 2. Configure environment (copy .env.example -> .env)
cp .env.example .env

# 3. Build & Run
npm --prefix server run build
npm --prefix web run build
npm --prefix server start
```

Open `http://127.0.0.1:3800` (in local `development` mode with an empty DB, default seed admin is `admin` / `admin123`; in `production` mode set strong `WAI_AUTH_SECRET`, distinct `WAI_KMS_KEY`, and `WAI_INITIAL_ADMIN_PASSWORD` or call `POST /api/wai/auth/bootstrap`).

---

## Docker Deployment

```bash
# Generate two DISTINCT >=24-char production secrets:
export WAI_AUTH_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
export WAI_KMS_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
export WAI_INITIAL_ADMIN_PASSWORD="ReplaceWithStrongPassword123!"

# Default SQLite WAL + FTS5 deployment:
docker compose up -d --build

# Optional PostgreSQL 16 + pgvector multi-node deployment:
export POSTGRES_PASSWORD="ReplaceWithStrongPgPassword!"
export DATABASE_URL="postgres://wai:${POSTGRES_PASSWORD}@postgres:5432/wai"
docker compose --profile postgres up -d --build
```

> **Note**: `llama-server` is not bundled in the Alpine container image. Run `llama-server` or Ollama on the host (or a GPU container) and connect via `http://host.docker.internal:<port>`.

---

## Automated Tests

```bash
# Unit, Security, Fencing Token & SQLite WAL Integration Suite
npm --prefix server test

# Optional: Run Full Integration Suite against PostgreSQL + pgvector
TEST_DATABASE_URL="postgres://wai:pass@127.0.0.1:5432/wai_test" npx --prefix server vitest run tests/integration.harness.test.ts
```

---

## Engineering & Acceptance Documentation

All engineering reports live in [`docs/`](docs/):
- [ENGINEERING_AUDIT.md](docs/ENGINEERING_AUDIT.md) — Line-level audit & defect fix ledger
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — System & module boundaries
- [SECURITY_MODEL.md](docs/SECURITY_MODEL.md) — Auth, RBAC/ACL, Egress Gateway & DLP boundaries
- [AGENT_RUNTIME.md](docs/AGENT_RUNTIME.md) — Execution modes, state machine, ReAct, approvals & tracing
- [CONTEXT_ENGINEERING.md](docs/CONTEXT_ENGINEERING.md) — Server-SSOT context, tokenizer calibration & compaction
- [MCP_SKILLS_GUIDE.md](docs/MCP_SKILLS_GUIDE.md) — Official MCP SDK & Progressive Disclosure Skills
- [DATABASE_MIGRATION.md](docs/DATABASE_MIGRATION.md) — SQLite/PostgreSQL schema evolution & rollback
- [TEST_REPORT.md](docs/TEST_REPORT.md) — Verified test execution results
- [PERFORMANCE_REPORT.md](docs/PERFORMANCE_REPORT.md) — 1k/10k/100k chunk scaling & concurrency benchmarks
- [DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) — Docker, OS differences, security & operations
- [ACCEPTANCE_REPORT.md](docs/ACCEPTANCE_REPORT.md) — Formal `PASS / PARTIAL / BLOCKED` acceptance matrix
- [CHANGELOG.md](docs/CHANGELOG.md) — Detailed changelog
