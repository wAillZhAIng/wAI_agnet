<template>
  <div class="h-full flex overflow-hidden">
    <!-- ==================== LEFT COLUMN: AGENT LIST ==================== -->
    <aside class="w-64 flex-shrink-0 border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 flex flex-col">
      <div class="p-3 border-b border-slate-100 dark:border-slate-800 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-sm font-semibold">智能体</span>
          <button
            @click="startCreateAgent"
            class="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 flex items-center gap-1"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>新建</span>
          </button>
        </div>
        <input
          v-model="searchQuery"
          placeholder="搜索智能体..."
          class="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
        />
      </div>

      <div class="flex-1 overflow-y-auto subtle-scroll p-2 space-y-1">
        <div
          v-for="ag in filteredAgents"
          :key="ag.id"
          @click="selectAgentForEdit(ag)"
          class="group p-2.5 rounded-xl cursor-pointer transition-colors border"
          :class="
            selectedId === ag.id
              ? 'border-indigo-500/80 bg-indigo-50/70 dark:bg-indigo-950/50'
              : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50'
          "
        >
          <div class="flex items-start gap-2.5">
            <span class="text-lg leading-none mt-0.5">{{ ag.icon || '✦' }}</span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">{{ ag.name }}</span>
                <span
                  v-if="ag.isDefault"
                  class="px-1 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px]"
                >
                  默认
                </span>
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {{ ag.description || '未填写描述' }}
              </div>
              <div class="flex items-center gap-1.5 mt-1.5 text-[10px] text-slate-400">
                <span>{{ ag.visibility === 'private' ? '仅本人可见' : '部门共享' }}</span>
                <span>·</span>
                <span>{{ modelName(ag.primaryModelId) }}</span>
              </div>
            </div>
          </div>

          <div class="mt-2 pt-1.5 border-t border-slate-100 dark:border-slate-800/70 flex items-center justify-between text-[11px]">
            <button
              @click.stop="startChatWithAgent(ag.id)"
              class="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
            >
              开始对话
            </button>
            <div class="flex items-center gap-2 opacity-80 group-hover:opacity-100">
              <button @click.stop="duplicateAgent(ag.id)" class="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200">复制</button>
              <button
                v-if="!ag.isDefault"
                @click.stop="removeAgent(ag.id, ag.name)"
                class="text-slate-400 hover:text-rose-500"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <!-- ==================== CENTER COLUMN: UNIFIED CONFIGURATION ==================== -->
    <section class="flex-1 min-w-0 overflow-y-auto subtle-scroll p-5 sm:p-6 space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-semibold text-slate-900 dark:text-slate-100">
            {{ isCreating ? '新建智能体' : `配置：${draft.name || '未命名智能体'}` }}
          </h2>
          <p class="text-xs text-slate-500 mt-0.5">
            统一配置主语言模型、Skills、MCP 工具与知识库，保存后立即在对话中生效
          </p>
        </div>
        <div class="flex items-center gap-2 text-xs">
          <button
            v-if="!isCreating && selectedId"
            @click="startChatWithAgent(selectedId)"
            class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500"
          >
            在对话中使用
          </button>
          <button
            @click="saveAgent"
            :disabled="saving"
            class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50"
          >
            {{ saving ? '保存中...' : isCreating ? '创建智能体' : '保存配置' }}
          </button>
        </div>
      </div>

      <!-- B1. Basic Info + Creator Visibility -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
        <div class="font-semibold text-sm">基本信息与可见范围</div>

        <div class="grid sm:grid-cols-12 gap-3">
          <div class="sm:col-span-2 space-y-1">
            <label class="font-medium text-slate-600 dark:text-slate-300">图标</label>
            <select
              v-model="draft.icon"
              class="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base text-center"
            >
              <option v-for="ic in iconPresets" :key="ic" :value="ic">{{ ic }}</option>
            </select>
          </div>
          <div class="sm:col-span-5 space-y-1">
            <label class="font-medium text-slate-600 dark:text-slate-300">智能体名称</label>
            <input
              v-model="draft.name"
              placeholder="例如：研发架构助手"
              class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-400"
            />
          </div>
          <div class="sm:col-span-5 space-y-1">
            <label class="font-medium text-slate-600 dark:text-slate-300">可见范围</label>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                @click="draft.visibility = 'private'"
                class="py-2 px-2.5 rounded-lg border font-medium transition-colors"
                :class="
                  draft.visibility === 'private'
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                "
              >
                仅本人可见
              </button>
              <button
                type="button"
                @click="draft.visibility = 'department'"
                class="py-2 px-2.5 rounded-lg border font-medium transition-colors"
                :class="
                  draft.visibility === 'department'
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                "
              >
                共享给本部门
              </button>
            </div>
          </div>
        </div>

        <div class="space-y-1">
          <label class="font-medium text-slate-600 dark:text-slate-300">功能描述</label>
          <input
            v-model="draft.description"
            placeholder="简短描述这个智能体擅长处理的场景..."
            class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-400"
          />
        </div>

        <div class="space-y-1">
          <label class="font-medium text-slate-600 dark:text-slate-300">System Prompt（角色指令）</label>
          <textarea
            v-model="draft.systemPrompt"
            rows="4"
            placeholder="定义该智能体的回答风格、专业边界与输出格式..."
            class="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-400 leading-relaxed"
          />
        </div>

        <div class="flex flex-wrap items-center gap-4 pt-1">
          <label class="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" v-model="draft.enabled" class="accent-indigo-600" />
            <span>启用该智能体</span>
          </label>
          <label class="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" v-model="draft.isDefault" class="accent-indigo-600" />
            <span>设为默认智能体</span>
          </label>
        </div>
      </div>

      <!-- B2. Unified Primary Language Model (One Agent, One Primary LLM) -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-sm">主语言模型</div>
            <p class="text-slate-500 mt-0.5">
              此模型将统一用于对话、任务规划、工具调用决策及最终答案生成。
            </p>
          </div>
          <button
            type="button"
            @click="showQuickModel = !showQuickModel"
            class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium"
          >
            {{ showQuickModel ? '收起' : '+ 添加模型' }}
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select
            v-model="draft.primaryModelId"
            class="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          >
            <option v-for="m in chatModels" :key="m.id" :value="m.id">
              {{ m.name }} ({{ m.source }} · {{ m.isExternal ? '外部云端' : '本地/内网' }})
            </option>
          </select>
          <button
            v-if="selectedPrimaryModel"
            type="button"
            @click="probeSelectedModel"
            :disabled="probingModel"
            class="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 disabled:opacity-50"
          >
            {{ probingModel ? '检测中...' : '实测连接与能力' }}
          </button>
        </div>

        <!-- Model Verified Capability Summary -->
        <div v-if="selectedPrimaryModel" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 space-y-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <span
              class="px-2 py-0.5 rounded-full border text-[11px]"
              :class="
                selectedPrimaryModel.capabilities.verified
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 border-slate-200 dark:border-slate-700'
              "
            >
              {{ selectedPrimaryModel.capabilities.verified ? '已实测验证' : '尚未实测' }}
            </span>
            <span v-if="selectedPrimaryModel.capabilities.chat" class="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">对话</span>
            <span
              class="px-2 py-0.5 rounded-full border text-[11px]"
              :class="
                selectedPrimaryModel.capabilities.functionCalling
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                  : 'bg-white dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-700'
              "
            >
              Function Calling: {{ selectedPrimaryModel.capabilities.functionCalling ? '支持' : '未验证/不支持' }}
            </span>
            <span v-if="selectedPrimaryModel.capabilities.structuredOutput" class="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">结构化输出</span>
            <span v-if="selectedPrimaryModel.capabilities.thinking" class="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">Thinking</span>
            <span v-if="selectedPrimaryModel.capabilities.vision" class="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">视觉</span>
            <span class="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]">
              上下文 {{ Math.round((selectedPrimaryModel.ctxSize || 32768) / 1024) }}K
            </span>
          </div>
          <div
            v-if="selectedPrimaryModel.isExternal"
            class="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 px-2.5 py-1.5 rounded-lg border border-amber-200/80 dark:border-amber-900"
          >
            安全出境策略：该模型为外部云端接口，默认禁止检索 L3（受限）/ L4（机密）文档切片。如需检索高密级知识库，请切换为本地 llama.cpp 或内网 Ollama 模型。
          </div>
        </div>

        <!-- Quick Add Model (Syncs to Unified Model Registry) -->
        <div v-if="showQuickModel" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-3">
          <div class="font-medium text-slate-700 dark:text-slate-200">新增模型（自动同步至统一模型资源库）</div>
          <div class="grid sm:grid-cols-2 gap-2.5">
            <select v-model="quickModel.source" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <option value="OpenAI 兼容">OpenAI 兼容 API</option>
              <option value="Ollama">Ollama</option>
              <option value="llama.cpp">llama.cpp</option>
            </select>
            <input v-model="quickModel.name" placeholder="展示名称，如 Qwen3-32B" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
            <input v-model="quickModel.endpoint" placeholder="Base URL，如 https://api.openai.com/v1" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
            <input v-model="quickModel.apiKey" type="password" placeholder="API Key（本地服务可留空）" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="quickModel.modelId"
              list="discovered-model-ids"
              placeholder="Model ID，如 qwen3:32b 或 gpt-4o-mini"
              class="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
            />
            <datalist id="discovered-model-ids">
              <option v-for="id in discoveredModelIds" :key="id" :value="id" />
            </datalist>
            <button
              type="button"
              @click="discoverQuickModels"
              class="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500"
            >
              自动获取列表
            </button>
            <button
              type="button"
              @click="submitQuickModel"
              class="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
            >
              保存并绑定
            </button>
          </div>
        </div>
      </div>

      <!-- B3. Skills Management -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-sm">Skills 技能</div>
            <p class="text-slate-500 mt-0.5">系统仅在匹配当前任务意图时按需加载对应 Skill 正文，不盲目占用上下文</p>
          </div>
          <button
            type="button"
            @click="showSkillModal = true"
            class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium"
          >
            + 导入 / 新建 Skill
          </button>
        </div>

        <div class="grid sm:grid-cols-2 gap-2.5">
          <div
            v-for="sk in store.skills"
            :key="sk.id"
            class="p-3 rounded-xl border transition-colors space-y-1.5"
            :class="
              draft.skillIds.includes(sk.id)
                ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30'
            "
          >
            <div class="flex items-start justify-between gap-2">
              <label class="flex items-center gap-2 cursor-pointer font-semibold">
                <input type="checkbox" :value="sk.id" v-model="draft.skillIds" class="accent-indigo-600" />
                <span>{{ sk.name }}</span>
                <span class="text-[10px] font-normal text-slate-400">v{{ sk.version }}</span>
              </label>
              <button @click="removeSkill(sk.id)" class="text-slate-400 hover:text-rose-500 text-[11px]">删除</button>
            </div>
            <p class="text-slate-500 leading-relaxed">{{ sk.description || '无描述' }}</p>
            <div class="flex flex-wrap items-center gap-1.5">
              <span
                v-for="h in sk.triggerHints.slice(0, 4)"
                :key="h"
                class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] text-slate-500"
              >
                {{ h }}
              </span>
              <span
                v-if="sk.references?.length"
                class="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 text-[10px]"
              >
                📎 {{ sk.references.length }} 份参考资料
              </span>
            </div>
            <div
              v-if="sk.hasScripts"
              class="p-2 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 text-[11px] leading-relaxed"
            >
              🛡 检测到脚本文件（{{ sk.scriptFiles.slice(0, 3).join(', ') }}{{ sk.scriptFiles.length > 3 ? ' 等' : '' }}）：当前未接入容器隔离沙箱，脚本执行已安全禁用，仅注入工作流 / SOP 指导文本。
            </div>
          </div>
          <div v-if="!store.skills.length" class="sm:col-span-2 py-6 text-center text-slate-400">
            暂无技能，可点击右上角导入 Skill 文件夹 / ZIP 包或新建 SKILL.md
          </div>
        </div>
      </div>

      <!-- B4. MCP Tools & Server Management -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-sm">MCP 工具接入</div>
            <p class="text-slate-500 mt-0.5">
              支持粘贴标准 MCP JSON 自动识别、Streamable HTTP / SSE / Stdio 协议与工具级启用/审批保护
            </p>
          </div>
          <button
            v-if="store.effectiveUser?.role !== 'viewer'"
            type="button"
            @click="openAddMcpModal"
            class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium whitespace-nowrap"
          >
            + 连接 MCP Server
          </button>
        </div>

        <!-- Connected MCP Servers -->
        <div v-if="store.mcpServers.length" class="space-y-2.5">
          <div
            v-for="srv in store.mcpServers"
            :key="srv.id"
            class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 space-y-2.5"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold">{{ srv.name }}</span>
                <span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                  {{ mcpTransportLabel(srv.transport) }}
                </span>
                <span
                  class="px-1.5 py-0.5 rounded-full text-[10px]"
                  :class="
                    srv.status === 'online'
                      ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                      : srv.status === 'error'
                        ? 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  "
                >
                  {{ srv.status === 'online' ? '● 已连接' : srv.status === 'error' ? '✕ 连接异常' : '○ 未连接' }}
                </span>
                <span
                  v-if="srv.envKeys?.length"
                  class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 text-[10px] font-mono"
                >
                  {{ srv.transport === 'stdio' ? `Env: ${srv.envKeys.length} 项` : `Headers: ${srv.envKeys.length} 项` }}
                </span>
              </div>
              <div class="flex flex-wrap items-center gap-2.5 whitespace-nowrap">
                <button
                  v-if="store.isSuperAdmin && disabledToolsCount(srv.id) > 0"
                  type="button"
                  @click="enableAllServerTools(srv.id)"
                  class="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-500"
                >
                  一键启用全部 ({{ disabledToolsCount(srv.id) }})
                </button>
                <button
                  v-if="canEditMcpServer(srv)"
                  type="button"
                  @click="openEditMcpModal(srv)"
                  class="text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400"
                >
                  编辑
                </button>
                <button
                  type="button"
                  :disabled="discoveringServerId === srv.id"
                  @click="discoverServer(srv.id)"
                  class="text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
                >
                  {{ discoveringServerId === srv.id ? '探测中...' : '刷新工具' }}
                </button>
                <button
                  v-if="store.isSuperAdmin"
                  type="button"
                  @click="removeMcpServer(srv.id)"
                  class="text-slate-400 hover:text-rose-500"
                >
                  移除
                </button>
              </div>
            </div>

            <!-- Tools under this server -->
            <div class="space-y-1.5">
              <div
                v-for="tool in toolsForServer(srv.id)"
                :key="tool.id"
                class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border"
                :class="
                  tool.enabled
                    ? 'border-slate-200/80 dark:border-slate-800'
                    : 'border-amber-200/80 dark:border-amber-900/60 bg-amber-50/20 dark:bg-amber-950/10'
                "
              >
                <label
                  class="flex items-center gap-2 min-w-0 flex-1"
                  :class="tool.enabled ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'"
                  :title="tool.enabled ? '勾选绑定到当前智能体' : '需管理员先点击右侧「启用」开关后方可绑定执行'"
                >
                  <input
                    type="checkbox"
                    :value="tool.id"
                    v-model="draft.mcpToolIds"
                    :disabled="!tool.enabled"
                    class="accent-indigo-600 flex-shrink-0"
                  />
                  <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="font-mono font-medium">{{ tool.name }}</span>
                      <span
                        v-if="!tool.enabled"
                        class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px]"
                      >
                        待管理员启用
                      </span>
                    </div>
                    <div v-if="tool.description" class="text-slate-400 truncate text-[11px]">{{ tool.description }}</div>
                  </div>
                </label>

                <div class="flex items-center gap-2 flex-shrink-0 whitespace-nowrap">
                  <template v-if="store.isSuperAdmin">
                    <button
                      type="button"
                      @click="toggleToolEnabled(tool)"
                      class="px-2 py-0.5 rounded text-[11px] font-medium border transition-colors"
                      :class="
                        tool.enabled
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100'
                          : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-100'
                      "
                    >
                      {{ tool.enabled ? '✓ 已启用' : '启用工具' }}
                    </button>
                    <select
                      :value="tool.riskLevel"
                      @change="updateToolRisk(tool, ($event.target as HTMLSelectElement).value as any)"
                      class="px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]"
                    >
                      <option value="read">只读</option>
                      <option value="write">写入</option>
                      <option value="egress">外发</option>
                      <option value="high_risk">高风险</option>
                    </select>
                    <label class="flex items-center gap-1 text-[11px] text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        :checked="tool.requireApproval"
                        @change="toggleToolApproval(tool, ($event.target as HTMLInputElement).checked)"
                        class="accent-amber-600"
                      />
                      <span>需审批</span>
                    </label>
                  </template>
                  <template v-else>
                    <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px]">
                      {{ riskLabel(tool.riskLevel) }}
                    </span>
                    <span
                      v-if="tool.requireApproval"
                      class="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[10px]"
                    >
                      需审批
                    </span>
                  </template>
                </div>
              </div>
              <div v-if="!toolsForServer(srv.id).length" class="text-[11px] text-slate-400 pl-1">
                未发现可用工具{{ srv.lastError ? `（${srv.lastError}）` : '' }}
              </div>
            </div>
          </div>
        </div>
        <div v-else class="py-5 text-center text-slate-400">暂未连接 MCP Server</div>
      </div>

      <!-- B5. Knowledge Bases & Long-term Memory -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3.5 text-xs">
        <div class="font-semibold text-sm">知识库与长期记忆</div>

        <div class="grid sm:grid-cols-3 gap-2.5">
          <label class="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input type="checkbox" v-model="draft.ragEnabled" class="accent-indigo-600" />
            <span>启用知识库检索</span>
          </label>
          <label class="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input type="checkbox" v-model="draft.agenticRagEnabled" :disabled="!draft.ragEnabled" class="accent-indigo-600" />
            <span>启用 Agentic RAG 多步检核</span>
          </label>
          <label class="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
            <input type="checkbox" v-model="draft.memoryEnabled" class="accent-indigo-600" />
            <span>启用个人长期记忆</span>
          </label>
        </div>

        <div v-if="draft.ragEnabled" class="space-y-2">
          <div class="text-slate-500">默认关联知识库（留空则检索当前用户所有已授权文档，对话中仍可用 @ 动态覆盖）：</div>
          <div class="flex flex-wrap gap-2">
            <label
              v-for="kb in store.kbs"
              :key="kb.id"
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer"
              :class="
                draft.kbIds.includes(kb.id)
                  ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700'
              "
            >
              <input type="checkbox" :value="kb.id" v-model="draft.kbIds" class="accent-indigo-600" />
              <span>{{ kb.name }}</span>
            </label>
            <label
              class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border cursor-pointer"
              :class="
                draft.includeSharedSpace
                  ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                  : 'border-slate-200 dark:border-slate-700'
              "
            >
              <input type="checkbox" v-model="draft.includeSharedSpace" class="accent-sky-600" />
              <span>包含跨部门共享空间</span>
            </label>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== RIGHT COLUMN: LIVE CHAT TEST PREVIEW (OPTION C) ==================== -->
    <aside class="hidden lg:flex w-80 xl:w-96 flex-shrink-0 border-l border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex-col">
      <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
        <div>
          <div class="text-xs font-semibold text-slate-800 dark:text-slate-100">实时对话预览</div>
          <div class="text-[11px] text-slate-400">独立沙箱测试，不污染左侧历史对话</div>
        </div>
        <button
          v-if="previewMessages.length"
          @click="previewMessages = []"
          class="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          清空
        </button>
      </div>

      <div class="flex-1 overflow-y-auto subtle-scroll p-4 space-y-3 text-xs">
        <div v-if="!previewMessages.length" class="h-full flex flex-col items-center justify-center text-center text-slate-400 space-y-2 px-4">
          <div class="text-2xl">{{ draft.icon || '✦' }}</div>
          <div class="font-medium text-slate-600 dark:text-slate-300">{{ draft.name || '未命名智能体' }}</div>
          <p class="leading-relaxed">保存配置后，在这里直接输入问题测试回复效果、知识库引用与工具调用</p>
        </div>

        <div
          v-for="pm in previewMessages"
          :key="pm.id"
          class="space-y-1.5"
          :class="pm.role === 'user' ? 'flex flex-col items-end' : ''"
        >
          <div
            class="px-3 py-2 rounded-xl leading-relaxed whitespace-pre-wrap max-w-[92%]"
            :class="
              pm.role === 'user'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
            "
          >
            {{ pm.text }}
          </div>
          <details v-if="pm.steps?.length" class="text-[11px] text-slate-500">
            <summary class="cursor-pointer select-none">查看执行步骤 ({{ pm.steps.length }})</summary>
            <div class="mt-1 space-y-1 pl-2 border-l border-slate-200 dark:border-slate-700">
              <div v-for="(s, i) in pm.steps" :key="i">{{ s.label }} {{ s.detail }}</div>
            </div>
          </details>
        </div>
      </div>

      <div class="p-3 border-t border-slate-100 dark:border-slate-800">
        <div class="flex gap-1.5">
          <input
            v-model="previewInput"
            :disabled="previewLoading || isCreating"
            @keydown.enter.prevent="sendPreview"
            :placeholder="isCreating ? '请先创建智能体再测试' : '输入测试问题...'"
            class="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-400 disabled:opacity-60"
          />
          <button
            @click="sendPreview"
            :disabled="previewLoading || isCreating || !previewInput.trim()"
            class="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 disabled:opacity-40"
          >
            {{ previewLoading ? '...' : '测试' }}
          </button>
        </div>
      </div>
    </aside>

    <!-- ==================== MODAL: IMPORT / CREATE SKILL ==================== -->
    <div v-if="showSkillModal" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden text-xs max-h-[90vh] flex flex-col">
        <div class="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <span class="text-sm font-semibold">导入 Skill（文件夹 / ZIP 包 / SKILL.md）</span>
            <p class="text-[11px] text-slate-500 mt-0.5">自动识别标准 YAML Frontmatter（含多行描述与列表）及 references/ 参考资料</p>
          </div>
          <button @click="showSkillModal = false" class="text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>

        <div class="p-5 overflow-y-auto subtle-scroll space-y-3.5">
          <!-- 3 Native Import Options -->
          <div class="flex flex-wrap items-center gap-2">
            <label class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium cursor-pointer hover:bg-indigo-500">
              <span>📁 选择 Skill 文件夹</span>
              <input type="file" webkitdirectory directory multiple class="hidden" @change="onSkillFolderPicked" />
            </label>
            <label class="px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-medium cursor-pointer hover:bg-indigo-100">
              <span>📦 导入 Skill ZIP 包</span>
              <input type="file" accept=".zip" class="hidden" @change="onSkillZipPicked" />
            </label>
            <label class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-indigo-500">
              <span>📄 读取单个 SKILL.md</span>
              <input type="file" accept=".md,.txt" class="hidden" @change="onSkillFilePicked" />
            </label>
          </div>

          <!-- Auto-Detected Preview Strip -->
          <div
            v-if="skillPreview.name || skillDraft.references.length || skillDraft.scriptFiles.length"
            class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold text-slate-700 dark:text-slate-200">自动识别结果：</span>
              <span v-if="skillPreview.name" class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-medium">
                名称：{{ skillPreview.name }}
              </span>
              <span v-if="skillPreview.triggers.length" class="text-slate-500">
                触发词：{{ skillPreview.triggers.join(' / ') }}
              </span>
              <span v-if="skillDraft.references.length" class="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300">
                📎 已识别 {{ skillDraft.references.length }} 份 references 参考资料
              </span>
            </div>
            <div
              v-if="skillDraft.scriptFiles.length"
              class="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300"
            >
              🛡 检测到 {{ skillDraft.scriptFiles.length }} 个脚本文件（{{ skillDraft.scriptFiles.slice(0, 3).join(', ') }}）：出于宿主机安全策略，当前未部署容器隔离沙箱，导入后脚本不会执行，仅注入工作流 / SOP 指导文本。
            </div>
          </div>

          <div class="grid sm:grid-cols-2 gap-2.5">
            <input
              v-model="skillDraft.name"
              placeholder="覆盖 Skill 名称（留空则自动使用 Frontmatter 名称）"
              class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
            <input
              v-model="skillDraft.triggerHints"
              placeholder="覆盖触发关键词，逗号分隔（留空则沿用 Frontmatter）"
              class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <textarea
            v-model="skillDraft.rawMarkdown"
            rows="8"
            placeholder="---&#10;name: 周报生成&#10;description: |&#10;  按企业标准格式汇总项目进展与风险&#10;triggers:&#10;  - 周报&#10;  - 汇报&#10;---&#10;# 执行步骤&#10;1. 先检索本周相关知识库文档..."
            class="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
          />
        </div>

        <div class="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/60 dark:bg-slate-800/40">
          <button @click="showSkillModal = false" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
          <button
            @click="submitSkill"
            :disabled="skillSubmitting"
            class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50"
          >
            {{ skillSubmitting ? '导入中...' : '保存 Skill' }}
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== MODAL: ADD / EDIT MCP SERVER ==================== -->
    <div v-if="showMcpModal" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden text-xs max-h-[90vh] flex flex-col">
        <div class="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div>
            <span class="text-sm font-semibold">{{ editingMcpId ? '编辑 MCP Server' : '连接 MCP Server' }}</span>
            <p class="text-[11px] text-slate-500 mt-0.5">支持直接粘贴标准 Claude / Cursor / WeKnora MCP JSON 配置自动识别</p>
          </div>
          <button @click="showMcpModal = false" class="text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>

        <div class="p-5 overflow-y-auto subtle-scroll space-y-3.5">
          <!-- Smart JSON Paste & Auto-Recognize (Create Mode) -->
          <div v-if="!editingMcpId" class="p-3 rounded-xl bg-indigo-50/40 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/70 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-indigo-800 dark:text-indigo-200">⚡ 一键粘贴 MCP JSON 自动识别</span>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  @click="applyMcpJson"
                  class="px-2.5 py-1 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-500"
                >
                  识别并填充
                </button>
              </div>
            </div>
            <textarea
              v-model="mcpJsonText"
              rows="3"
              placeholder='粘贴 { "mcpServers": { "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "..." } } } } 或含 "url" 的配置...'
              class="w-full p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px]"
            />
            <div v-if="parsedMcpBatch.length > 1" class="flex items-center justify-between gap-2 pt-1 text-indigo-700 dark:text-indigo-300">
              <span>已识别 <strong>{{ parsedMcpBatch.length }}</strong> 个 MCP 服务：{{ parsedMcpBatch.map((x) => x.name).join('、') }}</span>
              <button
                type="button"
                :disabled="mcpSubmitting"
                @click="batchImportMcpJson"
                class="px-3 py-1 rounded-md bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
              >
                {{ mcpSubmitting ? '导入中...' : `一键批量接入 ${parsedMcpBatch.length} 个` }}
              </button>
            </div>
          </div>

          <div class="grid sm:grid-cols-2 gap-2.5">
            <div class="space-y-1">
              <label class="font-medium">服务名称</label>
              <input v-model="mcpDraft.name" placeholder="如 Jira / GitHub / 内网检索" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
            </div>
            <div class="space-y-1">
              <label class="font-medium">传输协议</label>
              <select v-model="mcpDraft.transport" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <option value="streamable_http">Streamable HTTP（推荐）</option>
                <option value="sse">SSE（兼容旧版 /sse 端点）</option>
                <option v-if="store.isSuperAdmin" value="stdio">本地 Stdio（仅管理员）</option>
              </select>
            </div>
          </div>

          <template v-if="mcpDraft.transport === 'streamable_http' || mcpDraft.transport === 'sse'">
            <div class="space-y-1">
              <label class="font-medium">Endpoint URL</label>
              <input
                v-model="mcpDraft.endpoint"
                :placeholder="mcpDraft.transport === 'sse' ? '如 http://127.0.0.1:8090/sse' : '如 http://127.0.0.1:8090/mcp'"
                class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div class="space-y-1">
              <label class="font-medium">Bearer Token（可选{{ editingMcpId ? '，留空保持原凭据不变' : '，加密存储' }}）</label>
              <input
                v-model="mcpDraft.authToken"
                type="password"
                placeholder="Bearer Token 或 API Key"
                class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
              />
            </div>
            <div class="space-y-1">
              <label class="font-medium">自定义 HTTP Headers（可选，每行一条 KEY: VALUE）</label>
              <textarea
                v-model="mcpDraft.headersText"
                rows="2"
                placeholder="X-API-Key: your-key&#10;X-Tenant-Id: dept-rd"
                class="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]"
              />
            </div>
          </template>
          <template v-else>
            <div class="space-y-1">
              <label class="font-medium">可执行命令（白名单：node / npx / python / python3 / uvx / deno）</label>
              <input v-model="mcpDraft.command" placeholder="如 npx 或 uvx" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium">命令参数（支持用双引号包裹含空格路径）</label>
              <input v-model="mcpDraft.argsText" placeholder='如 -y @modelcontextprotocol/server-filesystem "D:\My Docs"' class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
            </div>
            <div class="space-y-1">
              <label class="font-medium">环境变量 Env（每行一条 KEY=VALUE，加密持久化存储）</label>
              <textarea
                v-model="mcpDraft.envText"
                rows="3"
                placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_xxx&#10;WEKNORA_API_KEY=xxx"
                class="w-full p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]"
              />
            </div>
          </template>

          <div
            v-if="mcpModalError"
            class="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-[11px]"
          >
            {{ mcpModalError }}
          </div>
        </div>

        <div class="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/60 dark:bg-slate-800/40">
          <button type="button" @click="showMcpModal = false" :disabled="mcpSubmitting" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-50">取消</button>
          <button
            type="button"
            @click="submitMcpServer"
            :disabled="mcpSubmitting"
            class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50"
          >
            {{ mcpSubmitting ? '连接并探测工具中...' : editingMcpId ? '保存并重新探测' : '连接并发现工具' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { Plus, X } from 'lucide-vue-next'
import {
  waiApi,
  type AgentConfigRecord,
  type AgentVisibility,
  type McpServerRecord,
  type McpToolRecord,
  type ToolRiskLevel,
} from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const searchQuery = ref('')
const selectedId = ref('')
const isCreating = ref(false)
const saving = ref(false)
const probingModel = ref(false)
const showQuickModel = ref(false)
const showSkillModal = ref(false)
const skillSubmitting = ref(false)
const showMcpModal = ref(false)
const editingMcpId = ref('')
const mcpSubmitting = ref(false)
const mcpModalError = ref('')
const mcpJsonText = ref('')
const discoveringServerId = ref('')
const discoveredModelIds = ref<string[]>([])

interface ParsedMcpCandidate {
  name: string
  transport: 'streamable_http' | 'sse' | 'stdio'
  endpoint?: string
  authToken?: string
  headers?: Record<string, string>
  command?: string
  args?: string[]
  env?: Record<string, string>
}
const parsedMcpBatch = ref<ParsedMcpCandidate[]>([])

const previewInput = ref('')
const previewLoading = ref(false)
const previewMessages = ref<Array<{ id: string; role: 'user' | 'assistant'; text: string; steps?: any[] }>>([])

const iconPresets = ['✦', '🧭', '📚', '💻', '📊', '🛡', '⚖️', '🧪', '📝', '🔍']

const draft = reactive({
  name: '',
  icon: '✦',
  description: '',
  systemPrompt: '',
  primaryModelId: '',
  visibility: 'private' as AgentVisibility,
  ragEnabled: true,
  agenticRagEnabled: true,
  kbIds: [] as string[],
  includeSharedSpace: true,
  memoryEnabled: true,
  skillIds: [] as string[],
  mcpToolIds: [] as string[],
  isDefault: false,
  enabled: true,
})

const quickModel = reactive({
  source: 'OpenAI 兼容' as 'OpenAI 兼容' | 'Ollama' | 'llama.cpp',
  name: '',
  endpoint: 'https://api.openai.com/v1',
  apiKey: '',
  modelId: '',
})

const skillDraft = reactive({
  name: '',
  triggerHints: '',
  rawMarkdown: '',
  references: [] as Array<{ name: string; content: string }>,
  scriptFiles: [] as string[],
})

const mcpDraft = reactive({
  name: '',
  transport: 'streamable_http' as 'streamable_http' | 'sse' | 'stdio',
  endpoint: '',
  authToken: '',
  headersText: '',
  command: '',
  argsText: '',
  envText: '',
})

const skillPreview = computed(() => {
  const raw = skillDraft.rawMarkdown.replace(/^\uFEFF/, '').trim()
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  let name = ''
  const triggers: string[] = []
  if (fmMatch) {
    const lines = fmMatch[1].split(/\r?\n/)
    let inTriggers = false
    for (const l of lines) {
      if (inTriggers) {
        const mItem = l.match(/^\s*-\s+(.*)$/)
        if (mItem) {
          triggers.push(mItem[1].trim().replace(/^["']|["']$/g, ''))
          continue
        }
        if (l.trim() && !/^\s+/.test(l)) inTriggers = false
      }
      const m = l.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/)
      if (!m) continue
      const k = m[1].toLowerCase()
      const v = m[2].trim().replace(/^["']|["']$/g, '')
      if (k === 'name' && v) name = v
      else if (k === 'triggers' || k === 'trigger_hints' || k === 'keywords') {
        if (!v) inTriggers = true
        else {
          v.replace(/^\[|\]$/g, '')
            .split(/[,，]/)
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean)
            .forEach((t) => triggers.push(t))
        }
      }
    }
  }
  return { name, triggers }
})

function mcpTransportLabel(t: McpServerRecord['transport']) {
  if (t === 'stdio') return 'Stdio'
  if (t === 'sse') return 'SSE'
  return 'Streamable HTTP'
}

function riskLabel(r: ToolRiskLevel) {
  if (r === 'high_risk') return '高风险'
  if (r === 'egress') return '外发'
  if (r === 'write') return '写入'
  return '只读'
}

function disabledToolsCount(serverId: string) {
  return toolsForServer(serverId).filter((t) => !t.enabled).length
}

function canEditMcpServer(srv: McpServerRecord) {
  return store.isSuperAdmin || srv.createdBy === store.effectiveUser?.username
}

/** Shell-quote-aware argument parser so paths with spaces like "D:\My Docs\srv.js" stay intact */
function parseShellArgs(input: string): string[] {
  const args: string[] = []
  let cur = ''
  let quote: '"' | "'" | '' = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) {
        args.push(cur)
        cur = ''
      }
    } else {
      cur += ch
    }
  }
  if (cur) args.push(cur)
  return args
}

function formatShellArgs(args?: string[]): string {
  if (!args?.length) return ''
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
}

function parseKeyValueLines(raw: string, sep: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf(sep)
    if (idx <= 0) continue
    const k = trimmed.slice(0, idx).trim()
    const v = trimmed.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

function formatKeyValueLines(obj: Record<string, string> | undefined, sep: '=' | ':'): string {
  if (!obj) return ''
  return Object.entries(obj)
    .map(([k, v]) => (sep === ':' ? `${k}: ${v}` : `${k}=${v}`))
    .join('\n')
}

const chatModels = computed(() => store.models.filter((m) => m.type === 'Chat' || m.type === 'VLM'))
const selectedPrimaryModel = computed(() => chatModels.value.find((m) => m.id === draft.primaryModelId))

const filteredAgents = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return store.agents.filter(
    (a) => !q || a.name.toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q),
  )
})

function modelName(id: string) {
  return store.models.find((m) => m.id === id)?.name || '默认模型'
}

function toolsForServer(serverId: string) {
  return store.mcpTools.filter((t) => t.serverId === serverId)
}

function loadAgentIntoDraft(ag: AgentConfigRecord) {
  isCreating.value = false
  selectedId.value = ag.id
  draft.name = ag.name
  draft.icon = ag.icon || '✦'
  draft.description = ag.description || ''
  draft.systemPrompt = ag.systemPrompt || ''
  draft.primaryModelId = ag.primaryModelId || chatModels.value[0]?.id || ''
  draft.visibility = ag.visibility || 'private'
  draft.ragEnabled = ag.ragEnabled
  draft.agenticRagEnabled = ag.agenticRagEnabled
  draft.kbIds = [...(ag.kbIds || [])]
  draft.includeSharedSpace = ag.includeSharedSpace
  draft.memoryEnabled = ag.memoryEnabled
  draft.skillIds = [...(ag.skillIds || [])]
  draft.mcpToolIds = [...(ag.mcpToolIds || [])]
  draft.isDefault = ag.isDefault
  draft.enabled = ag.enabled
  previewMessages.value = []
}

function selectAgentForEdit(ag: AgentConfigRecord) {
  loadAgentIntoDraft(ag)
}

function startCreateAgent() {
  isCreating.value = true
  selectedId.value = ''
  draft.name = ''
  draft.icon = '✦'
  draft.description = ''
  draft.systemPrompt = '你是 wAi 企业智能体，请严谨、清晰、简洁地回答用户问题。'
  draft.primaryModelId = chatModels.value.find((m) => m.isDefault)?.id || chatModels.value[0]?.id || ''
  draft.visibility = 'private'
  draft.ragEnabled = true
  draft.agenticRagEnabled = true
  draft.kbIds = []
  draft.includeSharedSpace = true
  draft.memoryEnabled = true
  draft.skillIds = []
  draft.mcpToolIds = []
  draft.isDefault = false
  draft.enabled = true
  previewMessages.value = []
}

onMounted(() => {
  if (store.agents.length) {
    const initial = store.agents.find((a) => a.id === store.activeAgentId) || store.agents[0]
    loadAgentIntoDraft(initial)
  }
})

watch(
  () => store.agents.length,
  () => {
    if (!selectedId.value && !isCreating.value && store.agents.length) {
      loadAgentIntoDraft(store.agents[0])
    }
  },
)

async function saveAgent() {
  if (!draft.name.trim()) {
    store.showToast('请输入智能体名称')
    return
  }
  saving.value = true
  try {
    if (isCreating.value) {
      const res = await waiApi.createAgent({ ...draft })
      await store.refreshAgentsAndTools()
      loadAgentIntoDraft(res.agent)
      store.showToast(`已创建智能体「${res.agent.name}」`)
    } else if (selectedId.value) {
      const res = await waiApi.updateAgent(selectedId.value, { ...draft })
      await store.refreshAgentsAndTools()
      loadAgentIntoDraft(res.agent)
      store.showToast('智能体配置已保存')
    }
  } catch (err: any) {
    store.showToast(err?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

async function duplicateAgent(id: string) {
  try {
    const res = await waiApi.duplicateAgent(id)
    await store.refreshAgentsAndTools()
    loadAgentIntoDraft(res.agent)
    store.showToast(`已复制为「${res.agent.name}」`)
  } catch (err: any) {
    store.showToast(err?.message || '复制失败')
  }
}

async function removeAgent(id: string, name: string) {
  try {
    await waiApi.deleteAgent(id)
    await store.refreshAgentsAndTools()
    if (store.agents.length) loadAgentIntoDraft(store.agents[0])
    store.showToast(`已删除「${name}」`)
  } catch (err: any) {
    store.showToast(err?.message || '删除失败')
  }
}

function startChatWithAgent(id: string) {
  store.createSession(id)
}

async function probeSelectedModel() {
  if (!selectedPrimaryModel.value) return
  probingModel.value = true
  try {
    const res = await waiApi.probeModel(selectedPrimaryModel.value.id)
    await store.refreshAgentsAndTools()
    store.showToast(res.capabilities.online ? '模型连接正常，能力已实测更新' : `模型探测失败：${res.capabilities.error || '不可达'}`)
  } catch (err: any) {
    store.showToast(err?.message || '探测失败')
  } finally {
    probingModel.value = false
  }
}

async function discoverQuickModels() {
  if (!quickModel.endpoint.trim()) return
  try {
    const res = await waiApi.discoverRemoteModels(quickModel.endpoint.trim(), quickModel.apiKey.trim())
    discoveredModelIds.value = res.modelIds || []
    if (discoveredModelIds.value.length && !quickModel.modelId) {
      quickModel.modelId = discoveredModelIds.value[0]
    }
    store.showToast(`发现 ${discoveredModelIds.value.length} 个可用模型`)
  } catch (err: any) {
    store.showToast(err?.message || '拉取模型列表失败')
  }
}

async function submitQuickModel() {
  if (!quickModel.name.trim() || !quickModel.endpoint.trim()) {
    store.showToast('请填写名称和 Base URL')
    return
  }
  try {
    const res = await waiApi.addModel({
      name: quickModel.name.trim(),
      type: 'Chat',
      source: quickModel.source,
      endpoint: quickModel.endpoint.trim(),
      apiKey: quickModel.apiKey.trim(),
      modelId: quickModel.modelId.trim() || quickModel.name.trim(),
      autoProbe: true,
    })
    await store.refreshAgentsAndTools()
    draft.primaryModelId = res.model.id
    showQuickModel.value = false
    quickModel.name = ''
    quickModel.apiKey = ''
    quickModel.modelId = ''
    store.showToast('已同步至统一模型资源库并绑定为当前主模型')
  } catch (err: any) {
    store.showToast(err?.message || '添加模型失败')
  }
}

const SKILL_REF_EXTS = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.csv'])
const SKILL_SCRIPT_EXTS = new Set(['.py', '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.js', '.mjs', '.ts', '.rb'])

function fileExtLower(name: string) {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i).toLowerCase() : ''
}

async function onSkillFilePicked(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  skillDraft.rawMarkdown = await file.text()
  skillDraft.references = []
  skillDraft.scriptFiles = []
  // Do NOT overwrite name with generic "SKILL" — let Frontmatter name take precedence!
  const stem = file.name.replace(/\.(md|txt)$/i, '')
  if (!skillDraft.name && stem.toLowerCase() !== 'skill') {
    skillDraft.name = stem
  }
  input.value = ''
}

async function onSkillFolderPicked(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return

  let skillMdFile: File | null = null
  let bestDepth = Infinity
  const refs: Array<{ name: string; content: string }> = []
  const scripts: string[] = []

  for (const f of files) {
    const rel = ((f as any).webkitRelativePath || f.name).replace(/\\/g, '/')
    const base = f.name
    if (base.startsWith('.') || rel.includes('/__MACOSX/')) continue
    const lowerBase = base.toLowerCase()
    const ext = fileExtLower(lowerBase)
    const segs = rel.toLowerCase().split('/')

    if (lowerBase === 'skill.md') {
      if (segs.length < bestDepth) {
        bestDepth = segs.length
        skillMdFile = f
      }
      continue
    }
    if (segs.includes('scripts') || SKILL_SCRIPT_EXTS.has(ext)) {
      scripts.push(rel)
      continue
    }
    if (
      (segs.includes('references') || segs.includes('resources') || segs.includes('examples')) &&
      SKILL_REF_EXTS.has(ext) &&
      refs.length < 20
    ) {
      const txt = (await f.text()).trim()
      if (txt) refs.push({ name: base, content: txt.slice(0, 24000) })
    }
  }

  if (!skillMdFile) {
    store.showToast('所选文件夹中未找到 SKILL.md，请确认选择了正确的 Skill 目录')
    return
  }

  skillDraft.rawMarkdown = await skillMdFile.text()
  skillDraft.references = refs
  skillDraft.scriptFiles = scripts
  skillDraft.name = ''
  skillDraft.triggerHints = ''
  store.showToast(
    `已读取 SKILL.md${refs.length ? ` 与 ${refs.length} 份参考资料` : ''}${scripts.length ? `（检测到 ${scripts.length} 个脚本已安全禁用）` : ''}`,
  )
}

async function onSkillZipPicked(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  skillSubmitting.value = true
  try {
    const res = await waiApi.importSkillZip(file)
    await store.refreshAgentsAndTools()
    if (!draft.skillIds.includes(res.skill.id)) {
      draft.skillIds.push(res.skill.id)
    }
    showSkillModal.value = false
    store.showToast(
      `已导入 Skill 包「${res.skill.name}」${res.skill.references?.length ? `（含 ${res.skill.references.length} 份参考资料）` : ''}`,
    )
  } catch (err: any) {
    store.showToast(err?.message || '导入 Skill ZIP 失败')
  } finally {
    skillSubmitting.value = false
  }
}

async function submitSkill() {
  if (!skillDraft.rawMarkdown.trim()) {
    store.showToast('请填写或导入 SKILL.md 内容')
    return
  }
  skillSubmitting.value = true
  try {
    const explicitTriggers = skillDraft.triggerHints
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)

    const payload: Record<string, unknown> = {
      rawMarkdown: skillDraft.rawMarkdown,
      references: skillDraft.references,
      scriptFiles: skillDraft.scriptFiles,
      hasScripts: skillDraft.scriptFiles.length > 0,
    }
    // Only send explicit overrides when user actually filled them in (never wipe Frontmatter!)
    if (skillDraft.name.trim()) payload.name = skillDraft.name.trim()
    if (explicitTriggers.length) payload.triggerHints = explicitTriggers

    const res = await waiApi.createSkill(payload)
    await store.refreshAgentsAndTools()
    if (!draft.skillIds.includes(res.skill.id)) {
      draft.skillIds.push(res.skill.id)
    }
    skillDraft.name = ''
    skillDraft.triggerHints = ''
    skillDraft.rawMarkdown = ''
    skillDraft.references = []
    skillDraft.scriptFiles = []
    showSkillModal.value = false
    store.showToast(`已导入技能「${res.skill.name}」`)
  } catch (err: any) {
    store.showToast(err?.message || '导入 Skill 失败')
  } finally {
    skillSubmitting.value = false
  }
}

async function removeSkill(id: string) {
  await waiApi.deleteSkill(id)
  draft.skillIds = draft.skillIds.filter((x) => x !== id)
  await store.refreshAgentsAndTools()
}

function resetMcpDraft() {
  editingMcpId.value = ''
  mcpModalError.value = ''
  mcpJsonText.value = ''
  parsedMcpBatch.value = []
  mcpDraft.name = ''
  mcpDraft.transport = 'streamable_http'
  mcpDraft.endpoint = ''
  mcpDraft.authToken = ''
  mcpDraft.headersText = ''
  mcpDraft.command = ''
  mcpDraft.argsText = ''
  mcpDraft.envText = ''
}

function openAddMcpModal() {
  resetMcpDraft()
  showMcpModal.value = true
}

function openEditMcpModal(srv: McpServerRecord) {
  resetMcpDraft()
  editingMcpId.value = srv.id
  mcpDraft.name = srv.name
  mcpDraft.transport = srv.transport
  mcpDraft.endpoint = srv.endpoint || ''
  mcpDraft.command = srv.command || ''
  mcpDraft.argsText = formatShellArgs(srv.args)
  showMcpModal.value = true
}

function extractMcpCandidatesFromJson(rawText: string): ParsedMcpCandidate[] {
  const parsed = JSON.parse(rawText)
  if (!parsed || typeof parsed !== 'object') throw new Error('JSON 必须是对象')

  const toCandidate = (name: string, cfg: any): ParsedMcpCandidate => {
    const url = String(cfg?.url || cfg?.endpoint || cfg?.serverUrl || '').trim()
    const command = String(cfg?.command || '').trim()
    const rawType = String(cfg?.type || cfg?.transport || '').toLowerCase()
    const headersObj: Record<string, string> = {}
    if (cfg?.headers && typeof cfg.headers === 'object') {
      for (const [k, v] of Object.entries(cfg.headers)) {
        if (k && v !== undefined && v !== null) headersObj[k] = String(v)
      }
    }
    let authToken = ''
    for (const k of Object.keys(headersObj)) {
      if (k.toLowerCase() === 'authorization') {
        authToken = headersObj[k].replace(/^Bearer\s+/i, '').trim()
        delete headersObj[k]
      }
    }
    const envObj: Record<string, string> = {}
    if (cfg?.env && typeof cfg.env === 'object') {
      for (const [k, v] of Object.entries(cfg.env)) {
        if (k && v !== undefined && v !== null) envObj[k] = String(v)
      }
    }

    if (command && !url) {
      return {
        name,
        transport: 'stdio',
        command,
        args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
        env: envObj,
      }
    }
    const isSse = rawType === 'sse' || /\/sse(\?|$)/i.test(url)
    return {
      name,
      transport: isSse ? 'sse' : 'streamable_http',
      endpoint: url,
      authToken,
      headers: headersObj,
    }
  }

  const mapNode = (parsed as any).mcpServers || (parsed as any).servers
  if (mapNode && typeof mapNode === 'object' && !Array.isArray(mapNode)) {
    return Object.entries(mapNode).map(([name, cfg]) => toCandidate(name, cfg))
  }
  if ((parsed as any).command || (parsed as any).url || (parsed as any).endpoint) {
    return [toCandidate(String((parsed as any).name || '自定义 MCP'), parsed)]
  }
  // Support top-level `{ "github": { "command": ... } }` format
  const entries = Object.entries(parsed as Record<string, any>).filter(
    ([, v]) => v && typeof v === 'object' && (v.command || v.url || v.endpoint),
  )
  if (entries.length) {
    return entries.map(([name, cfg]) => toCandidate(name, cfg))
  }
  throw new Error('未在 JSON 中找到 mcpServers、command 或 url 字段')
}

function fillMcpFormFromCandidate(c: ParsedMcpCandidate) {
  mcpDraft.name = c.name
  mcpDraft.transport = c.transport === 'stdio' && !store.isSuperAdmin ? 'streamable_http' : c.transport
  mcpDraft.endpoint = c.endpoint || ''
  mcpDraft.authToken = c.authToken || ''
  mcpDraft.headersText = formatKeyValueLines(c.headers, ':')
  mcpDraft.command = c.command || ''
  mcpDraft.argsText = formatShellArgs(c.args)
  mcpDraft.envText = formatKeyValueLines(c.env, '=')
}

function applyMcpJson() {
  mcpModalError.value = ''
  if (!mcpJsonText.value.trim()) {
    mcpModalError.value = '请先粘贴标准 MCP JSON 配置'
    return
  }
  try {
    const list = extractMcpCandidatesFromJson(mcpJsonText.value.trim())
    parsedMcpBatch.value = list
    if (list.length) {
      if (list[0].transport === 'stdio' && !store.isSuperAdmin) {
        mcpModalError.value = '识别到本地 Stdio MCP 命令，但仅 L4 系统管理员可配置本地 Stdio MCP'
        return
      }
      fillMcpFormFromCandidate(list[0])
      store.showToast(
        list.length > 1
          ? `已识别 ${list.length} 个 MCP 服务，已预填首个，也可点击「一键批量接入」`
          : `已自动识别「${list[0].name}」(${mcpTransportLabel(list[0].transport)})`,
      )
    }
  } catch (err: any) {
    parsedMcpBatch.value = []
    mcpModalError.value = `JSON 解析失败：${err?.message || err}`
  }
}

async function batchImportMcpJson() {
  if (!parsedMcpBatch.value.length || mcpSubmitting.value) return
  mcpSubmitting.value = true
  mcpModalError.value = ''
  let okCount = 0
  const errs: string[] = []
  try {
    for (const c of parsedMcpBatch.value) {
      try {
        const res = await waiApi.createMcpServer({
          name: c.name,
          transport: c.transport,
          endpoint: c.endpoint,
          authToken: c.authToken,
          headers: c.headers,
          command: c.command,
          args: c.args,
          env: c.env,
        })
        okCount++
        if (res.error) errs.push(`${c.name}: ${res.error}`)
      } catch (err: any) {
        errs.push(`${c.name}: ${err?.message || err}`)
      }
    }
    await store.refreshAgentsAndTools()
    if (!errs.length) {
      showMcpModal.value = false
      resetMcpDraft()
      store.showToast(`已成功批量接入 ${okCount} 个 MCP Server`)
    } else {
      mcpModalError.value = `已接入 ${okCount} 个，部分异常：${errs.join('；')}`
    }
  } finally {
    mcpSubmitting.value = false
  }
}

async function submitMcpServer() {
  mcpModalError.value = ''
  if (!mcpDraft.name.trim()) {
    mcpModalError.value = '请输入 MCP Server 名称'
    return
  }
  const isRemote = mcpDraft.transport === 'streamable_http' || mcpDraft.transport === 'sse'
  if (isRemote && !mcpDraft.endpoint.trim()) {
    mcpModalError.value = '请填写 Endpoint URL'
    return
  }
  if (!isRemote && !mcpDraft.command.trim()) {
    mcpModalError.value = '请填写 Stdio 可执行命令（如 npx / node / uvx）'
    return
  }

  mcpSubmitting.value = true
  try {
    const payload: Record<string, unknown> = {
      name: mcpDraft.name.trim(),
      transport: mcpDraft.transport,
    }
    if (isRemote) {
      payload.endpoint = mcpDraft.endpoint.trim()
      if (mcpDraft.authToken.trim()) payload.authToken = mcpDraft.authToken.trim()
      const headers = parseKeyValueLines(mcpDraft.headersText, ':')
      if (Object.keys(headers).length || !editingMcpId.value) {
        if (Object.keys(headers).length) payload.headers = headers
      }
    } else {
      payload.command = mcpDraft.command.trim()
      payload.args = parseShellArgs(mcpDraft.argsText)
      const env = parseKeyValueLines(mcpDraft.envText, '=')
      if (Object.keys(env).length) payload.env = env
    }

    const res = editingMcpId.value
      ? await waiApi.updateMcpServer(editingMcpId.value, payload)
      : await waiApi.createMcpServer(payload)

    await store.refreshAgentsAndTools()
    if (res.error) {
      mcpModalError.value = `服务已保存，但工具探测失败：${res.error}`
      store.showToast(`已保存「${res.server.name}」，连接探测异常`)
    } else {
      showMcpModal.value = false
      resetMcpDraft()
      store.showToast(
        res.tools.length
          ? `已连接「${res.server.name}」并发现 ${res.tools.length} 个工具（请启用后勾选绑定）`
          : `已保存「${res.server.name}」`,
      )
    }
  } catch (err: any) {
    mcpModalError.value = err?.message || '保存 MCP Server 失败'
  } finally {
    mcpSubmitting.value = false
  }
}

async function discoverServer(id: string) {
  discoveringServerId.value = id
  try {
    const res = await waiApi.discoverMcpServer(id)
    await store.refreshAgentsAndTools()
    store.showToast(res.server.status === 'online' ? `发现 ${res.tools.length} 个工具` : `连接失败：${res.error || '不可达'}`)
  } catch (err: any) {
    store.showToast(err?.message || '刷新失败')
  } finally {
    discoveringServerId.value = ''
  }
}

async function removeMcpServer(id: string) {
  try {
    await waiApi.deleteMcpServer(id)
    await store.refreshAgentsAndTools()
    store.showToast('已移除 MCP Server')
  } catch (err: any) {
    store.showToast(err?.message || '移除失败')
  }
}

async function toggleToolEnabled(tool: McpToolRecord) {
  try {
    const nextEnabled = !tool.enabled
    await waiApi.updateMcpTool(tool.id, { enabled: nextEnabled })
    if (!nextEnabled) {
      draft.mcpToolIds = draft.mcpToolIds.filter((id) => id !== tool.id)
    }
    await store.refreshAgentsAndTools()
    store.showToast(nextEnabled ? `已启用工具「${tool.name}」` : `已停用工具「${tool.name}」`)
  } catch (err: any) {
    store.showToast(err?.message || '更新工具状态失败')
  }
}

async function enableAllServerTools(serverId: string) {
  const disabled = toolsForServer(serverId).filter((t) => !t.enabled)
  if (!disabled.length) return
  try {
    await Promise.all(disabled.map((t) => waiApi.updateMcpTool(t.id, { enabled: true })))
    await store.refreshAgentsAndTools()
    store.showToast(`已一键启用 ${disabled.length} 个 MCP 工具`)
  } catch (err: any) {
    store.showToast(err?.message || '批量启用失败')
  }
}

async function updateToolRisk(tool: McpToolRecord, riskLevel: ToolRiskLevel) {
  try {
    await waiApi.updateMcpTool(tool.id, { riskLevel, requireApproval: riskLevel !== 'read' })
    await store.refreshAgentsAndTools()
  } catch (err: any) {
    store.showToast(err?.message || '更新风险等级失败')
  }
}

async function toggleToolApproval(tool: McpToolRecord, requireApproval: boolean) {
  try {
    await waiApi.updateMcpTool(tool.id, { requireApproval })
    await store.refreshAgentsAndTools()
  } catch (err: any) {
    store.showToast(err?.message || '更新审批策略失败')
  }
}

async function sendPreview() {
  const text = previewInput.value.trim()
  if (!text || !selectedId.value || previewLoading.value) return
  previewInput.value = ''
  previewMessages.value.push({ id: `pu-${Date.now()}`, role: 'user', text })
  previewLoading.value = true
  try {
    const res = await waiApi.chat({
      agentId: selectedId.value,
      prompt: text,
      reasoningEffort: store.reasoningEffort,
    })
    previewMessages.value.push({
      id: `pa-${Date.now()}`,
      role: 'assistant',
      text: res.answer || '（无输出）',
      steps: res.steps,
    })
  } catch (err: any) {
    previewMessages.value.push({
      id: `pe-${Date.now()}`,
      role: 'assistant',
      text: `测试失败：${err?.message || '异常'}`,
    })
  } finally {
    previewLoading.value = false
  }
}
</script>
