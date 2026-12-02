# wAi — 企业级知识库工作台与本地 AI Agent

<p align="center">
  <a href="./README.md">English</a> | <strong>简体中文</strong>
</p>

**wAi** 是一款面向私有化与团队协作部署的知识库 Agent 工作台，采用 **Vue 3 + TypeScript + Tailwind CSS** 前端与 **Node.js + TypeScript** 后端构建。内置**文档/切片级 ACL 检索前硬过滤**、**跨部门受控共享空间与 DLP 防泄漏护栏**、**本地 `llama.cpp`（`llama-server`）进程托管与 GGUF 目录管理**、**上下文 Token 实时计量与自动压缩**以及**带来源追踪撤权校验的长期记忆**。

---

## 核心特性

- **极简 4 模块工作区**：围绕 `智能对话`、`知识库（部门知识库 | 共享空间）`、`智能体`、`设置中心` 构建，零冗余聚焦知识沉淀与精准问答。
- **企业级账号权限 + 部门标签 + 切片级 ACL**：
  - 四级账号角色与密级等级（`L1 只读` / `L2 知识协作者` / `L3 部门管理员` / `L4 超级管理员`），支持主部门 + 跨部门协作标签。
  - **解析前可选切片模式**：支持按需选择 **普通 Chunk**（公开资料、极速零开销）或 **ACL Chunk**（将归属部门、密级 `L1–L4`、跨部门白名单与 DLP 策略写入每条切片，检索前硬过滤，修改权限毫秒级热更新无需重算向量）。
  - **零存在性泄露**：未授权切片在检索排序前静默排除，普通用户界面绝不暴露隐藏文档的存在或数量。
- **跨部门共享空间与 DLP 内容防泄漏**：
  - 支持将单个文件直接共享给指定部门（`仅 AI 检索引用` / `可阅读原文` / `可阅读与下载`），支持设置有效期与随时一键撤回。
  - **防 AI 多轮渐进式套取全文**：内置单次引用字符上限、按 `(用户, 文档)` 维度的跨多轮累计披露熔断器、敏感字段自动脱敏（手机号/证件号/邮箱/API 密钥/敏感金额）以及专用可共享安全摘要模式。
- **真实账号登录与部门专属邀请链接**：
  - 采用 `scrypt` 加盐密码哈希与 HMAC-SHA256 会话令牌。
  - 管理员可按部门与权限等级一键生成 **部门专属邀请链接**（`/?invite=WAI-DEPT-XXXXXX`）发群，成员点击注册即自动绑定对应部门与密级；也支持公开自助注册后由管理员审批开通。
- **统一 Thinking 推理控制与上下文自动压缩**：
  - 对话框右下角集成单一 **`Thinking` 强度菜单**（`none` 关闭 / `auto` / `minimal` / `low` / `medium` / `high` / `max`）。
  - 实时按单并发槽位（`ctx_size / parallel_slots - 输出预留 - Thinking 预留`）计算有效上下文占比，超阈值自动执行「微压缩剥离 + 结构化滚动检查点摘要」。
- **带来源追踪与撤权校验的长期记忆**：
  - 设置中心提供长期记忆主开关（开启共享本人已校验记忆，关闭则各会话历史严格隔离互不干扰）。
  - 每次读取前实时复核来源文档当前 ACL：一旦来源文档被撤回共享或删除，关联记忆立即停用；无法可靠追踪来源的敏感摘要默认按保守策略停用。
- **原生 `llama.cpp` 引擎平台**：
  - 递归扫描本地多目录 `.gguf` 文件（校验 GGUF 头版本、自动识别量化级别与 `--mmproj` 视觉投影文件）。
  - 后端直接托管拉起/停止 `llama-server` 子进程（支持 `-m`、`--mmproj`、`-ngl`、`-c`、`-np`、`--flash-attn`、KV Cache 量化、`--embeddings`、`--reranking`），内置实时日志查看、远端节点探测与一键注册模型库。
- **统一数据能力**：
  - **解析能力**：本地多引擎（`DocReader` / `MinerU` / `PaddleOCR-VL`）+ 云端文档连接器（飞书、Notion、语雀、钉钉、Confluence、GitLab/GitHub、Google Docs、腾讯文档）。
  - **存储能力**：支持 `Local`、`MinIO`、`Amazon S3`、`阿里云 OSS`、`腾讯云 COS`。

---

## 快速安装与启动（Windows / macOS / Linux）

### 前置环境
- **Node.js 20+**（推荐 22 或 24 LTS）与 **Git**
- *（可选）* 如需本地托管运行 `.gguf` 模型，需准备 `llama.cpp`（`llama-server`）

### 1. 克隆仓库并初始化配置
```bash
git clone https://github.com/wAillZhAIng/wAI_agnet.git
cd wAI_agnet
cp .env.example .env    # Windows PowerShell 请使用: Copy-Item .env.example .env
```
> 建议在 `.env` 中将 `WAI_AUTH_SECRET` 修改为随机强密钥，并按需配置 `LLAMA_SERVER_BIN` 与 `GGUF_MODELS_DIR`。

### 2. 安装依赖与启动

#### 全平台通用命令
```bash
npm run install:all
npm run build
npm start
```

#### 各系统一键启动脚本
- **Windows (PowerShell)**：
  ```powershell
  .\start-wai.ps1        # 生产一体化模式（默认 http://127.0.0.1:3800）
  .\start-wai.ps1 -Dev   # 开发热更新模式（前端 5178，后端 3800）
  ```
- **macOS / Linux**：
  ```bash
  chmod +x start-wai.sh
  ./start-wai.sh         # 生产一体化模式（默认 http://127.0.0.1:3800）
  ./start-wai.sh --dev   # 开发热更新模式
  ```

#### Docker Compose 一键部署（无需安装 Node.js）
```bash
docker compose up -d --build
```

---

## 首次登录与团队使用指南

1. 浏览器打开 **`http://127.0.0.1:3800`**（局域网其他同事可访问终端输出的 `http://<本机局域网IP>:3800`）。
2. 使用初始超级管理员（`L4`）账号登录：
   - **账号**：`admin`
   - **密码**：`admin123`
3. 进入 **`设置中心 → 账号与部门权限`**：
   - 第一时间点击 `admin` 右侧「调部门/改密」修改初始密码；
   - 按团队架构维护「部门标签体系」；
   - 生成各部门的 **专属注册邀请链接** 并一键复制发到对应部门群，成员打开链接注册后即可自动获得对应部门与权限等级。
4. 进入 **`设置中心 → llama.cpp 引擎`** 配置 `llama-server` 路径与本地 `.gguf` 模型目录：
   - **Windows**：从 llama.cpp Releases 下载预编译 `llama-server.exe` 并填入绝对路径；
   - **macOS (Apple Silicon)**：执行 `brew install llama.cpp` 即可启用 Metal 加速；
   - **Linux**：安装或编译 `llama-server` 并加入 PATH 或填写绝对路径。
5. **Windows 局域网访问放行（可选）**：若同事访问局域网 IP 3800 端口不通，请以管理员身份运行 PowerShell 执行：
   ```powershell
   New-NetFirewallRule -DisplayName "wAi Knowledge Workspace 3800" -Direction Inbound -Protocol TCP -LocalPort 3800 -Action Allow
   ```

---

## 目录结构

```text
.
├── server/               # Node.js + TypeScript 后端（认证鉴权、ACL/DLP 引擎、llama.cpp 进程托管、API 网关）
├── web/                  # Vue 3 + TypeScript + Tailwind CSS 前端工作台
├── .env.example          # 环境变量配置模板（复制为 .env 使用）
├── start-wai.ps1         # Windows 一键启动脚本
├── start-wai.sh          # macOS / Linux 一键启动脚本
├── Dockerfile            # 容器化多阶段构建文件
└── docker-compose.yml    # Docker Compose 一键部署配置
```

## 开源协议

MIT
