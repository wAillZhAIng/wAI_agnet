# wAi 企业安全模型与防泄漏边界说明

## 1. 统一授权计算公式

所有受保护资源与执行动作均经由服务端 `SecurityPolicyEngine`（`server/src/security/policyEngine.ts`）强制判定，绝不信任前端传入的角色、部门、密级、模型安全标记或伪造消息：

$$\text{Effective Permission} = \text{User Permission} \cap \text{Agent Permission} \cap \text{Resource ACL} \cap \text{Tool Permission} \cap \text{Security Policy}$$

## 2. 认证、密钥与传输安全

- **密钥职责分离**（`server/src/security/crypto.ts`）：
  - `WAI_AUTH_SECRET`：仅用于 Bearer Token HMAC-SHA256 签名。
  - `WAI_KMS_KEY`：仅用于数据库静态凭据（Model API Key、MCP Token/Env、Cloud Connector Token、审批原始参数）AES-256-GCM 加密（`enc:v2:`）。
  - `WAI_KMS_PREVIOUS_KEYS`：支持零停机密钥轮换与渐进重加密（`reencryptSecretIfNeeded()`）。
- **生产启动强失败门禁**（`validateSecurityStartup()`）：`NODE_ENV=production` 下，若缺失任一密钥、长度小于 24 字符、使用占位符，或两把密钥相同，进程直接拒绝启动。
- **一次性安全初始化**：生产环境空库不再静默使用弱口令 `admin123`；需提供强口令 `WAI_INITIAL_ADMIN_PASSWORD`（≥10 位）或在空库状态通过 `POST /api/wai/auth/bootstrap` 一次性初始化。
- **CORS 与限流**：生产模式默认拒绝未在 `CORS_ALLOWED_ORIGINS` 中的跨域请求；认证接口与对话接口均配置滑动窗口限流。
- **模拟视角隔离**：管理员通过 `X-Wai-Act-As` 模拟视角时，业务检索与执行严格使用 `effectiveUser` 权限，管理接口与审计日志明确记录 `realUser → effectiveUser`。

## 3. 资源级鉴权与 Prompt 信任边界

- **严格 Agent 校验**：显式指定无权限、已停用或不存在的 `agentId` 返回 `403/404`，不再静默降级至默认 Agent。
- **严格资源所有权**：Session、Message、Archive、Pinned Facts、Attachment、Job、AgentRun 取消（`POST /api/wai/runs/:id/cancel`）、Run Trace（`GET /api/wai/runs/:id/trace`）、Approval 均实施资源归属校验。
- **Prompt Trust Boundary**（`assertCleanClientChatInput()`）：拒绝客户端提交 `role: 'system' | 'tool'`、`tool_call_id`、`tool_calls` 或伪造审批字段（返回 `400`）；历史对话与 Rolling Checkpoint 一律从服务端已验证会话表读取。
- **知识库范围严格交集**（`computeEffectiveKbScope()`）：`@` 查询范围只能缩小不能扩大 Agent 已授权知识库及跨部门共享空间；空授权集合不会退化为全库检索。

## 4. 数据出境网关（Data Egress Gateway）与 DLP

- **服务端权威分类**（`validateEndpointDestination()`）：
  - 拦截云元数据与链路本地地址（`169.254.169.254`、`100.100.100.200`、`fd00:ec2::254` 等）及非 `http/https` 协议，禁止自动重定向跳转（`redirect: 'error'`）。
  - 公网模型与 MCP 地址强制由服务端标记 `isExternal = true`，普通用户无法通过参数伪造 `isExternal: false`。
  - 允许管理员通过 `WAI_TRUSTED_INTRANET_HOSTS` 合法接入内网 `llama.cpp`、Ollama 与企业内部 MCP。
- **密级出境封顶**：外部云端 Chat/Embedding/Rerank/VLM 模型默认强制限制最高仅可访问 **L1 / L2** 数据，**L3（受限）/ L4（机密）** 文档、切片、附件、派生记忆、固定事实与历史检查点均被拦截。
- **原子事务累计披露**（`checkAndRecordDlpAtomic()`）：在数据库事务内（SQLite `BEGIN IMMEDIATE` / PostgreSQL `pg_advisory_xact_lock`）校验并记账；事务异常时严格**故障关闭（fail-closed）**，不释放敏感原文。
- **Response DLP 与缓冲流式脱敏**：所有最终回答、Thinking、离线降级文本与 MCP 返回体均经由 `applyResponseDlp()` 脱敏；SSE 流式输出使用非 token 切分边界滑窗 `createBufferedSseDlp()`，对跨切片出现的手机号/密钥先脱敏再下发；涉及跨部门受控文档时自动切换为整段校验后输出。

## 5. 能力边界诚实声明

当前 DLP 属于**规则正则脱敏 + 结构化 ACL 硬过滤 + 原子字符配额 + 来源撤权复核**体系，**不宣称“绝对安全”或“零语义泄漏”**。对于模型改写、隐喻转述等语义级外泄风险，仍需配合企业网络隔离、本地私有模型部署（L3/L4 强制不出域）与人工审计流程共同防范。
