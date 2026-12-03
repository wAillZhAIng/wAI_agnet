# wAi Context Engineering 与 Prompt Cache 优化指南

核心实现：[contextCompactor.ts](file:///d:/RAGAGENT/server/src/contextCompactor.ts)、[tokenizer.ts](file:///d:/RAGAGENT/server/src/tokenizer.ts)、[runtime.ts](file:///d:/RAGAGENT/server/src/agent/runtime.ts)

## 1. 服务端上下文单一数据源（Server-SSOT）

客户端仅提交当前用户输入与允许的业务参数，禁止伪造系统指令或可信摘要。每轮对话由服务端统一从持久化数据库组装上下文：

1. **稳定前缀区（Immutable Prefix，利于 KV Cache 复用）**：
   - Agent System Prompt + 安全边界声明
   - Skills Level 1 元数据目录（不展开全文）
   - 经权限溯源复核的 **Pinned Facts**
   - 按相关性筛选并经权限复核的 **Long-Term Memory**
   - 经来源文档权限复核的服务端 **Rolling Checkpoint**（`wai_sessions.compacted_summary`）
2. **动态对话与当前轮区（Suffix）**：
   - 经微压缩的近期完整 Turn Groups
   - 当前轮附件、按需加载的 Skill 正文/references、动态 RAG 授权切片与当前用户输入
   - ReAct 过程中产生的 `assistant.tool_calls` 与 `tool` Observations

## 2. 按模型独立校准的精确 Token Budget

$$\text{Effective Input Budget} = \text{Effective Context Window} - \text{Output Reserve} - \text{Applicable Reasoning Reserve} - \text{Safety Margin}$$

- `tokenManager` 按 `modelKey` 独立维护校准系数（`scaleByModel`），避免不同分词器的模型互相污染。
- 统计维度覆盖 Chat Template、System、Pinned Facts、Memory、Checkpoint、Skills/Tools Schema、Attachments、History 与 Current User。
- 每次 ReAct 轮次调用 LLM 前均重新检查预算，并限制单次 Agent Run 累计 Prompt Token 上限。

## 3. 多级上下文压缩与冷归档

- **Level 1 Micro-Compaction**：自动剥离历史轮次中的冗余 Thinking、旧 RAG 块并截断过长历史工具输出。
- **Level 2 Rolling Checkpoint**：生成结构化 4 段式交接摘要，同步记录 `compactedSourceDocIds` 供后续轮次做撤权复核。
- **Level 3 Cold Archive**：将归档历史原文与 SHA-256 完整性哈希写入 `wai_message_archives`，原消息标记 `archived = 1`。
- **原子 Turn Group 与工具链保护**：压缩切分点自动回退避开未完成的 `assistant → tool` 工具调用链，绝不破坏 `tool_call_id` 配对。

## 4. Pinned Facts 与长期记忆治理

- **结构化 Pinned Facts**：包含 `id`、`sessionId`、`factType`、`content`、`source`、`sourceDocIds`、`securityLevel`、`verificationStatus`、`createdAt`、`updatedAt`，支持增删改并在每次注入前复核来源文档权限与当前模型密级上限。
- **相关性长期记忆检索**：通过 `selectRelevantMemories()` 按偏好/相关性打分去重后择优注入，避免每轮全量堆叠记忆；来源文档一旦被删除或撤权，对应记忆立即失效。

## 5. Prompt Prefix 与真实 KV Cache / TTFT 度量

- 绝不将 Prefix Fingerprint 相同伪装为 KV Cache 命中。
- 仅统计推理引擎真实返回的 `usage.prompt_tokens_details.cached_tokens`、`usage.cache_read_input_tokens` 或 `timings.cache_n`；未上报时明确标记 `not_reported`。
- **TTFT 仅在真实 SSE 流式响应收到首个有效 token 时测量**；非流式请求明确记录 `ttftMs: null`。
