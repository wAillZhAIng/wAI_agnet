# wAi 变更日志（CHANGELOG）

## [2026-12-02] 知识库批量导入、权限分级、设置中心美化与一键启动加固

### MCP 与 Skill 识别、导入与治理升级
- 修复 MCP 新发现工具在前端缺少「启用/停用」开关导致默认拦截的 P0 缺陷，新增单工具启停与「一键启用全部」快捷操作。
- 新增标准 MCP JSON 一键粘贴自动识别（兼容 `mcpServers` 单服务与多服务批量接入），补齐 `SSEClientTransport`（旧版 `/sse` 兼容）、自定义 HTTP Headers、Stdio `env` 环境变量加密存储、`PUT /api/wai/mcp/servers/:id` 编辑能力及引号感知参数解析。
- 修复导入 `SKILL.md` 时文件名 `"SKILL"` 与空触发词覆盖 YAML Frontmatter 的 P0 缺陷，升级 `parseSkillMarkdown` 支持多行 YAML 描述与列表；新增「选择 Skill 文件夹」与 `POST /api/wai/skills/import-zip`（自动识别 `SKILL.md` + `references/`），并对含脚本的 Skill 明确展示「未接入容器沙箱、脚本安全禁用、仅注入 SOP 指导」提示。

### 知识库与导入体验升级
- 新增本地批量文件与文件夹上传接口 `POST /api/wai/documents/upload-batch`：前端支持原生「选择文件夹」（`webkitdirectory` 自动保留子目录层级供对话 `@` 检索）与「批量选择文件」，自动过滤系统隐藏文件，内置 UTF-8 路径还原、Magic-Byte 校验与非管理员 `ownerDeptId` 锁定。
- 新增云端文档链接批量解析接口 `POST /api/wai/documents/import-urls`：前端支持点击 `+` 无上限添加文档链接与多行粘贴自动拆分，后端以受控并发池抓取网页/Markdown/PDF/Office 文档，并对初始地址及全部 `301/302` 重定向跳点执行 SSRF 校验。
- 新增持久化归属知识库管理接口 `GET/POST /api/wai/kbs` 与 `DELETE /api/wai/kbs/:id`：L3 部门管理员与 L4 系统管理员可新增知识库，L4 系统管理员可安全删除知识库（含最后 1 库兜底与含文档二次确认）。
- 移除知识库顶部冗余的「仅展示您有权访问的文档（零存在性泄露）」文案。

### 设置中心与存储能力优化
- 精简非系统管理员设置中心：去分类扁平化仅展示「成员管理」「长期记忆」「模型管理」，「成员管理」仅保留部门专属注册邀请链接板块。
- 隐藏冗余的「解析与云端同步」入口并清理废旧无引用前端组件（`ParserTab.vue`、`contextBudget.ts`）。
- 为「存储能力」补齐 `PUT /api/wai/storages/:id`（编辑）与 `DELETE /api/wai/storages/:id`（删除），内置默认存储禁删、至少保留 1 项及审计日志保护。
- 采用固定窄左栏（去徽章、单行防折行）+ 放宽右侧画布重构设置中心排版布局，全面修复中窄屏下的文字换行挤压问题。

### 启动脚本与构建可靠性修复
- 升级 `start-wai.ps1` 与 `start-wai.sh`：首次启动自动生成两把互不相同的 64 位随机强密钥（`WAI_AUTH_SECRET` 与 `WAI_KMS_KEY`）写入本机 `.env` 并自动加载，兼顾零配置开箱即用与生产级安全。
- 修复 Windows 盘符大小写不一致导致 Vite 重复打包两份 `pinia` 实例引发白屏的问题（`web/vite.config.ts` 增加 `resolve.dedupe: ['vue', 'pinia']` 并基于 `process.cwd()` 统一 `@` 路径）。

---

## [2026-12-02] Agent Harness P0–P3 工程加固

### P0 安全策略引擎、数据出境与认证加固
- 新增统一 `server/src/security/policyEngine.ts`：实现 `SecurityPolicyEngine`、`DataEgressGateway`、派生数据权限溯源复核与 `BufferedSseDlpStream`（非 token 中间切分边界滑窗）。
- 升级 `server/src/security/crypto.ts` 与 `server/src/auth.ts`：分离 `WAI_AUTH_SECRET`（签名）与 `WAI_KMS_KEY`（AES-256-GCM v2 加密），支持 `WAI_KMS_PREVIOUS_KEYS` 密钥轮换、生产启动强失败门禁、显式 `CORS_ALLOWED_ORIGINS` 及一次性 `/api/wai/auth/bootstrap`。
- 修复资源级鉴权、知识库 `User ∩ Agent ∩ Session` 严格交集、Prompt 信任边界与故障关闭原子 DLP。

### P1–P3 运行时、MCP/Skills、RAG、可观测性与 CI
- 重构 `server/src/agent/runtime.ts`（持久化状态机、`GoalVerification`、只读并行+审批串行、原子审批抢占、重启恢复与取消）；升级 `jobQueue.ts`（Fencing Token）与 `resilience.ts`；迁移 `mcpManager.ts` 至官方 `@modelcontextprotocol/sdk`。
- 升级三层渐进式披露 `skillLoader.ts`、服务端 Rolling Checkpoint 重载、SQL 下推混合 RAG、`attachmentService.ts` 魔数/压缩炸弹防护、`wai_execution_traces`、Vitest 全链路测试、Docker 与 GitHub Actions CI。
