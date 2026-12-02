# wAi — Enterprise Knowledge Workspace & Local AI Agent

<p align="center">
  <strong>English</strong> | <a href="./README_CN.md">简体中文</a>
</p>

**wAi** is a clean, self-hosted Knowledge Base & Agent Workspace built with **Vue 3 + TypeScript + Tailwind CSS** and a **Node.js + TypeScript** backend. It combines **document/chunk-level ACL pre-filtering**, **cross-department controlled shared spaces with DLP guards**, **native `llama.cpp` (`llama-server`) GGUF process hosting**, **real-time context budget metering & auto-compaction**, and **read-time verified long-term memory**.

---

## Key Features

- **Focused 4-Module Workspace**: `Chat`, `Knowledge Base (Department KB + Shared Space)`, `Agent Studio`, and `Settings Center` — zero bloat, zero external IM/sandbox/extension clutter.
- **Enterprise RBAC + Department Tags + Chunk-Level ACL**:
  - 4-tier account roles & clearance levels (`L1 Viewer` / `L2 Contributor` / `L3 Dept Admin` / `L4 Super Admin`) with multi-department tag assignment.
  - **Pre-parse Chunk Mode Choice**: Choose between **Standard Chunk** (fast, minimal overhead for public docs) or **ACL Chunk** (pushes department tags, security clearance `L1–L4`, cross-dept allowlists, and DLP policies directly into every chunk for database-level pre-filtering and instant hot updates without re-embedding).
  - **Zero Existence Disclosure**: Unauthorized chunks are silently excluded before ranking — normal users only see authorized result counts.
- **Cross-Department Shared Space & DLP Guards**:
  - Share specific files directly to target departments (`AI Cite Only` / `Read Only` / `Read & Download`) with optional expiration and one-click revocation.
  - **Anti-Progressive-Extraction DLP**: Enforces per-turn quote length limits, cross-turn cumulative disclosure circuit-breakers per `(user, doc)`, automatic sensitive field redaction (phone, ID, email, API key, pricing), and dedicated shareable-summary-only mode.
- **Real Account Auth & Department Invite Links**:
  - Salted `scrypt` password hashing + HMAC-SHA256 session tokens.
  - Generate **department-specific invite links** (`/?invite=WAI-DEPT-XXXXXX`) so teammates register and automatically receive the exact department & clearance level, or use open registration with admin approval.
- **Unified Thinking & Context Budget Engine**:
  - Single **`Thinking` effort menu** (`none` / `auto` / `minimal` / `low` / `medium` / `high` / `max`) directly in the chat composer.
  - Real-time per-slot context window metering (`ctx_size / parallel_slots - output_reserve - thinking_reserve`) with automatic two-stage compaction (micro-compaction + structured checkpoint summary).
- **Read-Time Verified Long-Term Memory**:
  - Toggleable per-user long-term memory (shared across your own sessions when ON; strict session isolation when OFF).
  - Tracks source document lineage (`sourceDocIds`) and re-verifies current ACL on every read; revoked source docs immediately disable derived memories, and untracked sensitive summaries fail closed by default.
- **Native `llama.cpp` Engine Platform**:
  - Recursive local `.gguf` directory scanner (validates `GGUF` magic header/version, detects quantization and `--mmproj` vision projectors).
  - Managed local `llama-server` process spawning/stopping (`-m`, `--mmproj`, `-ngl`, `-c`, `-np`, `--flash-attn`, KV cache quantization, `--embeddings`, `--reranking`), live log viewer, remote node attach, and one-click model registration.
- **Unified Data Capabilities**:
  - **Parsers**: Local multi-engine parsing (`DocReader` / `MinerU` / `PaddleOCR-VL`) + Cloud document connectors (`Feishu`, `Notion`, `Yuque`, `DingTalk`, `Confluence`, `GitLab/GitHub`, `Google Docs`, `Tencent Docs`).
  - **Storage**: `Local`, `MinIO`, `Amazon S3`, `Aliyun OSS`, `Tencent COS`.

---

## Quick Start (Windows / macOS / Linux)

### Prerequisites
- **Node.js 20+** (Node 22 or 24 LTS recommended) & **Git**
- *(Optional)* `llama.cpp` (`llama-server`) if hosting local `.gguf` models directly

### 1. Clone & Configure
```bash
git clone https://github.com/wAillZhAIng/wAI_agnet.git
cd wAI_agnet
cp .env.example .env    # On Windows PowerShell: Copy-Item .env.example .env
```
> Edit `.env` to set a strong `WAI_AUTH_SECRET`, and optionally configure `LLAMA_SERVER_BIN` and `GGUF_MODELS_DIR`.

### 2. Install, Build & Run

#### Universal (All Platforms)
```bash
npm run install:all
npm run build
npm start
```

#### One-Click Scripts
- **Windows (PowerShell)**:
  ```powershell
  .\start-wai.ps1        # Production mode (http://127.0.0.1:3800)
  .\start-wai.ps1 -Dev   # Dev hot-reload mode (Web: 5178, Server: 3800)
  ```
- **macOS / Linux**:
  ```bash
  chmod +x start-wai.sh
  ./start-wai.sh         # Production mode (http://127.0.0.1:3800)
  ./start-wai.sh --dev   # Dev hot-reload mode
  ```

#### Docker Compose (Zero Node.js Setup)
```bash
docker compose up -d --build
```

---

## First Login & Team Onboarding

1. Open **`http://127.0.0.1:3800`** in your browser.
2. Sign in with the default Super Admin (`L4`) account:
   - **Username**: `admin`
   - **Password**: `admin123`
3. Go to **`Settings → Accounts & Department RBAC`**:
   - Change the default `admin` password immediately.
   - Customize your company departments.
   - Generate **Department Invite Links** (auto-populated with your LAN IP) and send them to each department so teammates can register and automatically receive their department & clearance level.
4. Go to **`Settings → llama.cpp Engine`** to configure your `llama-server` binary path and local `.gguf` folder:
   - **Windows**: Download prebuilt `llama-server.exe` from llama.cpp releases.
   - **macOS (Apple Silicon)**: `brew install llama.cpp` (`llama-server` is added to PATH with Metal GPU support).
   - **Linux**: Install or build `llama-server` and place it in PATH or set its absolute path in Settings.

---

## Project Structure

```text
.
├── server/               # Node.js + TypeScript backend (Auth, ACL/DLP engine, llama.cpp manager, API proxy)
├── web/                  # Vue 3 + TypeScript + Tailwind CSS frontend
├── .env.example          # Environment template (copy to .env)
├── start-wai.ps1         # Windows launcher
├── start-wai.sh          # macOS / Linux launcher
├── Dockerfile            # Multi-stage container build
└── docker-compose.yml    # One-command container deployment
```

## License

MIT
