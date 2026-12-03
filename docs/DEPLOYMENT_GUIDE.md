# wAi 生产部署与安全运维指南

## 1. 部署模式选型

| 场景 | 数据库 | 推理服务接入 | 推荐配置 |
|---|---|---|---|
| 单机 / 团队轻量部署 | SQLite WAL + FTS5（默认） | 宿主机 `llama-server` / Ollama / 授权远端 API | `docker compose up -d` |
| 多节点 / >5 万切片企业部署 | PostgreSQL 16 + `pgvector` | 独立 GPU 推理节点（内网白名单） | `docker compose --profile postgres up -d` |

> **容器与本地模型架构区分**：本项目的生产 Alpine 镜像（`Dockerfile`）仅包含 Node.js 24 后端与静态前端，**不包含 `llama-server` 二进制与 CUDA/Metal 运行时**。在 Docker 中部署时，推荐将 `llama-server` 或 Ollama 运行于宿主机或独立 GPU 容器中，并通过 `http://host.docker.internal:<port>` 或管理员在 `WAI_TRUSTED_INTRANET_HOSTS` 中批准的内网地址接入。

## 2. 生产必配安全环境变量

启动前请参考 [`.env.example`](../.env.example) 生成并配置：

```bash
NODE_ENV=production
WAI_BIND_HOST=127.0.0.1
WAI_PORT=3800

# 必须为两把互不相同且长度 >= 24 字符的强随机密钥！
WAI_AUTH_SECRET=<64-hex-random-1>
WAI_KMS_KEY=<64-hex-random-2>
# 密钥轮换时保留上一代 KMS 密钥（逗号分隔）
WAI_KMS_PREVIOUS_KEYS=

# 首次空库初始化强口令（>=10 位）；若留空则通过 POST /api/wai/auth/bootstrap 一次性初始化
WAI_INITIAL_ADMIN_PASSWORD=<strong-admin-password>

# 显式跨域白名单
CORS_ALLOWED_ORIGINS=https://wai.corp.example.com

# 允许非管理员通过内网访问的推理/MCP 主机白名单
WAI_TRUSTED_INTRANET_HOSTS=host.docker.internal,llm.corp.internal
```

## 3. Docker Compose 部署命令

### 默认 SQLite WAL 部署
```bash
docker compose up -d --build
curl http://127.0.0.1:3800/health
```

### PostgreSQL 16 + `pgvector` 部署
```bash
export POSTGRES_PASSWORD="<strong-pg-password>"
export DATABASE_URL="postgres://wai:${POSTGRES_PASSWORD}@postgres:5432/wai"
docker compose --profile postgres up -d --build
```
- `postgres` 服务默认仅暴露于 Docker 内部网络，**不向宿主机公网开放 5432 端口**。
- `wai` 容器以非 root `node` 用户运行，内建 `HEALTHCHECK` 定期探活 `GET /health`（校验数据库实时连通性）。
- 数据持久化位于宿主机 `./data`（SQLite 与上传附件）及命名卷 `wai_pgdata`（PostgreSQL）。

## 4. Windows / macOS / Linux 平台差异说明

| 平台 | 差异与注意事项 |
|---|---|
| **Windows** | PowerShell 5.1 使用 `;` 分隔命令而非 `&&`；本地 `llama-server.exe` 需使用完整路径配置 `LLAMA_SERVER_BIN`；Docker Desktop 原生支持 `host.docker.internal`。 |
| **macOS** | Apple Silicon（M 系列）宿主机推荐直接在宿主机运行 Metal 加速版 `llama-server` / Ollama，容器经 `host.docker.internal` 调用。 |
| **Linux** | `docker-compose.yml` 已配置 `extra_hosts: ["host.docker.internal:host-gateway"]` 保证 Linux 容器可稳定访问宿主机推理服务；如需容器内 GPU 直通，请独立部署 `llama.cpp` GPU 容器并加入同一 Docker 网络。 |

## 5. GitHub Actions CI 流水线

CI 配置位于 [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)，包含三个独立任务：
1. `typecheck-build-and-sqlite-tests`：前后端依赖安装、TypeScript/Vue 类型检查与生产构建、全套安全/Fencing/SQLite 集成测试。
2. `postgres-pgvector-integration`：拉起 `pgvector/pgvector:pg16` Service Container 运行完整双库与高并发集成测试。
3. `docker-build`：验证生产 `Dockerfile` 可复现构建，不依赖任何私密企业凭据。
