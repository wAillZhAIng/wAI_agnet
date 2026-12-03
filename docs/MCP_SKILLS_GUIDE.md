# wAi MCP 与 Skills 工程接入与安全指南

## 1. MCP Client（基于官方 `@modelcontextprotocol/sdk`）

核心实现：[server/src/mcp/mcpManager.ts](file:///d:/RAGAGENT/server/src/mcp/mcpManager.ts)

### 已验证协议能力
- 使用官方 `@modelcontextprotocol/sdk` 的 `Client`、`StreamableHTTPClientTransport` 与 `StdioClientTransport`。
- 完整执行 `initialize` 生命周期、`notifications/initialized`、协议版本协商、`Mcp-Session-Id`、`tools/list`（含游标分页）与 `tools/call`。
- 透传 `AbortSignal` 支持超时与用户主动取消。

### 企业安全治理规则
1. **默认拒绝（Default-Deny）**：新发现的所有 MCP 工具默认 `enabled = false`，必须经管理员在界面或接口审核启用后才可绑定与执行；工具名称与描述仅作风险分级提示，绝不作为可信安全证明。
2. **四级风险策略**：`read` / `write` / `egress` / `high_risk`；非只读工具默认 `requireApproval = true`。
3. **部门级与工具级双授权**：MCP Server 支持 `allowedDeptIds` 部门白名单；执行前同时校验 `User Dept ∩ Agent Binding ∩ Server Enabled ∩ Tool Enabled`。
4. **Stdio 最小权限**：仅超级管理员可配置本地 Stdio MCP，命令受白名单运行时约束（`node/npx/python/python3/uvx/deno`），子进程仅传递最小环境变量（不继承宿主机凭据）。
5. **Streamable HTTP 出境与 SSRF 防护**：经由 `DataEgressGateway.validateEndpointDestination()` 校验，禁用自动重定向（`redirect: 'error'`），拦截云元数据地址。
6. **参数校验与输出 DLP**：调用前按 `inputSchema` 校验必填项/类型/枚举；输出经 `redactSensitiveText()` 脱敏并计入按 `(userId, serverId, toolId, destination)` 隔离的原子日累计 DLP 额度。

## 2. Skills Runtime（三层渐进式披露）

核心实现：[server/src/skills/skillLoader.ts](file:///d:/RAGAGENT/server/src/skills/skillLoader.ts)

### 支持目录与元数据规范
```text
skill-name/
├── SKILL.md          # YAML Frontmatter (name, version, description, triggers, required_tools) + Markdown 正文
├── references/       # 按需读取的参考资料文档
├── scripts/          # 辅助脚本（当前默认禁用，等待容器级沙箱验收）
└── assets/           # 静态模板资源
```

### Progressive Disclosure 机制
- **Layer 1（Catalog）**：System Prompt 中仅暴露已绑定 Skills 的名称、版本与简短描述，绝不全量灌入正文。
- **Layer 2（On-Demand `SKILL.md`）**：仅在当前用户问题命中触发关键词/名称/描述相关性时加载至多 2 个匹配 Skill 的指令正文。
- **Layer 3（On-Demand `references/`）**：仅当查询词命中特定参考资料名称或关键词时按需附带对应参考片段。

### 安全红线
- `requiredTools` 仅与当前智能体已授权工具做交集检查，**绝不自动赋予新工具权限**。
- Skill 正文与参考资料始终附带不可信工作流边界声明，不能覆盖 RBAC / ACL / DLP 或绕过工具审批。
- **脚本安全门禁**：由于当前版本尚未引入 OS/容器级隔离沙箱，`scriptsAllowed` 在运行时强制保持 `false`（状态记为 `disabled_pending_sandbox`），不会因 `scriptApproved` 字段而直接执行宿主机脚本。
