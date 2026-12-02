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
                v-if="sk.hasScripts"
                class="px-1.5 py-0.5 rounded text-[10px] border"
                :class="
                  sk.scriptApproved
                    ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                "
              >
                {{ sk.scriptApproved ? '脚本已审批' : '含脚本·待审批' }}
              </span>
              <button
                v-if="sk.hasScripts && store.isSuperAdmin"
                type="button"
                @click="toggleSkillScriptApproval(sk)"
                class="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                {{ sk.scriptApproved ? '撤回脚本授权' : '批准脚本' }}
              </button>
            </div>
          </div>
          <div v-if="!store.skills.length" class="sm:col-span-2 py-6 text-center text-slate-400">
            暂无技能，可点击右上角导入 SKILL.md 或新建自定义 Skill
          </div>
        </div>
      </div>

      <!-- B4. MCP Tools & Server Management -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-sm">MCP 工具接入</div>
            <p class="text-slate-500 mt-0.5">支持工具级风险分级与人工审批保护，写入/外发/高风险操作等待用户明确批准</p>
          </div>
          <button
            type="button"
            @click="showMcpModal = true"
            class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium"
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
              <div class="flex items-center gap-2">
                <span class="font-semibold">{{ srv.name }}</span>
                <span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                  {{ srv.transport }}
                </span>
                <span
                  class="px-1.5 py-0.5 rounded-full text-[10px]"
                  :class="
                    srv.status === 'online'
                      ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  "
                >
                  {{ srv.status === 'online' ? '已连接' : '未连接' }}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <button @click="discoverServer(srv.id)" class="text-indigo-600 dark:text-indigo-400 hover:underline">刷新工具</button>
                <button @click="removeMcpServer(srv.id)" class="text-slate-400 hover:text-rose-500">移除</button>
              </div>
            </div>

            <!-- Tools under this server -->
            <div class="space-y-1.5">
              <div
                v-for="tool in toolsForServer(srv.id)"
                :key="tool.id"
                class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
              >
                <label class="flex items-center gap-2 cursor-pointer min-w-0">
                  <input type="checkbox" :value="tool.id" v-model="draft.mcpToolIds" class="accent-indigo-600" />
                  <div class="min-w-0">
                    <span class="font-mono font-medium">{{ tool.name }}</span>
                    <span class="text-slate-400 ml-2 truncate">{{ tool.description }}</span>
                  </div>
                </label>
                <div class="flex items-center gap-2">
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
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-xl w-full shadow-2xl overflow-hidden text-xs">
        <div class="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span class="text-sm font-semibold">导入 SKILL.md 或新建技能</span>
          <button @click="showSkillModal = false" class="text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>
        <div class="p-5 space-y-3">
          <div class="flex items-center justify-between">
            <span class="text-slate-500">支持直接选择本地 SKILL.md 文件或手动粘贴标准 Markdown 内容</span>
            <label class="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-indigo-500">
              <span>读取本地 SKILL.md</span>
              <input type="file" accept=".md,.txt" class="hidden" @change="onSkillFilePicked" />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <input v-model="skillDraft.name" placeholder="Skill 名称（也可从 Frontmatter 自动解析）" class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
            <input v-model="skillDraft.triggerHints" placeholder="触发关键词（逗号分隔）" class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
          </div>
          <textarea
            v-model="skillDraft.rawMarkdown"
            rows="8"
            placeholder="---&#10;name: 周报生成&#10;description: 按企业标准格式汇总项目进展与风险&#10;triggers: 周报, 汇报, 总结&#10;---&#10;# 执行步骤&#10;1. 先检索本周相关知识库文档..."
            class="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
          />
          <div class="flex justify-end gap-2">
            <button @click="showSkillModal = false" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="submitSkill" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium">保存 Skill</button>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== MODAL: ADD MCP SERVER ==================== -->
    <div v-if="showMcpModal" class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden text-xs">
        <div class="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span class="text-sm font-semibold">连接 MCP Server</span>
          <button @click="showMcpModal = false" class="text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>
        <div class="p-5 space-y-3">
          <div class="grid grid-cols-2 gap-2.5">
            <input v-model="mcpDraft.name" placeholder="服务名称，如 Jira / 内网检索" class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
            <select v-model="mcpDraft.transport" class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <option value="streamable_http">Streamable HTTP</option>
              <option v-if="store.isSuperAdmin" value="stdio">本地 Stdio（仅管理员）</option>
            </select>
          </div>

          <template v-if="mcpDraft.transport === 'streamable_http'">
            <input v-model="mcpDraft.endpoint" placeholder="MCP Endpoint URL，如 http://127.0.0.1:8090/mcp" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
            <input v-model="mcpDraft.authToken" type="password" placeholder="Bearer Token / 认证凭据（可选，加密存储）" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
          </template>
          <template v-else>
            <input v-model="mcpDraft.command" placeholder="可执行命令（仅限白名单：node / npx / python / uvx）" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
            <input v-model="mcpDraft.argsText" placeholder="命令参数（空格分隔）" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
          </template>

          <div class="flex justify-end gap-2 pt-1">
            <button @click="showMcpModal = false" class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="submitMcpServer" class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium">连接并发现工具</button>
          </div>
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
  type McpToolRecord,
  type SkillRecord,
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
const showMcpModal = ref(false)
const discoveredModelIds = ref<string[]>([])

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
})

const mcpDraft = reactive({
  name: '',
  transport: 'streamable_http' as 'streamable_http' | 'stdio',
  endpoint: '',
  authToken: '',
  command: '',
  argsText: '',
})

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

async function onSkillFilePicked(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  skillDraft.rawMarkdown = await file.text()
  if (!skillDraft.name) {
    skillDraft.name = file.name.replace(/\.md$/i, '')
  }
}

async function submitSkill() {
  if (!skillDraft.rawMarkdown.trim()) {
    store.showToast('请填写或导入 SKILL.md 内容')
    return
  }
  try {
    const res = await waiApi.createSkill({
      name: skillDraft.name.trim(),
      triggerHints: skillDraft.triggerHints
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean),
      rawMarkdown: skillDraft.rawMarkdown,
    })
    await store.refreshAgentsAndTools()
    if (!draft.skillIds.includes(res.skill.id)) {
      draft.skillIds.push(res.skill.id)
    }
    skillDraft.name = ''
    skillDraft.triggerHints = ''
    skillDraft.rawMarkdown = ''
    showSkillModal.value = false
    store.showToast(`已导入技能「${res.skill.name}」`)
  } catch (err: any) {
    store.showToast(err?.message || '导入 Skill 失败')
  }
}

async function toggleSkillScriptApproval(sk: SkillRecord) {
  await waiApi.approveSkillScripts(sk.id, !sk.scriptApproved)
  await store.refreshAgentsAndTools()
  store.showToast(sk.scriptApproved ? '已撤回脚本授权' : '已批准该 Skill 的脚本执行')
}

async function removeSkill(id: string) {
  await waiApi.deleteSkill(id)
  draft.skillIds = draft.skillIds.filter((x) => x !== id)
  await store.refreshAgentsAndTools()
}

async function submitMcpServer() {
  if (!mcpDraft.name.trim()) {
    store.showToast('请输入 MCP Server 名称')
    return
  }
  try {
    const res = await waiApi.createMcpServer({
      name: mcpDraft.name.trim(),
      transport: mcpDraft.transport,
      endpoint: mcpDraft.endpoint.trim(),
      authToken: mcpDraft.authToken.trim(),
      command: mcpDraft.command.trim(),
      args: mcpDraft.argsText.trim() ? mcpDraft.argsText.trim().split(/\s+/) : [],
    })
    await store.refreshAgentsAndTools()
    showMcpModal.value = false
    mcpDraft.name = ''
    mcpDraft.endpoint = ''
    mcpDraft.authToken = ''
    mcpDraft.command = ''
    mcpDraft.argsText = ''
    store.showToast(
      res.tools.length
        ? `已连接「${res.server.name}」并发现 ${res.tools.length} 个工具`
        : `已添加「${res.server.name}」${res.error ? `（${res.error}）` : ''}`,
    )
  } catch (err: any) {
    store.showToast(err?.message || '添加 MCP Server 失败')
  }
}

async function discoverServer(id: string) {
  const res = await waiApi.discoverMcpServer(id)
  await store.refreshAgentsAndTools()
  store.showToast(res.server.status === 'online' ? `发现 ${res.tools.length} 个工具` : `连接失败：${res.error || '不可达'}`)
}

async function removeMcpServer(id: string) {
  await waiApi.deleteMcpServer(id)
  await store.refreshAgentsAndTools()
}

async function updateToolRisk(tool: McpToolRecord, riskLevel: ToolRiskLevel) {
  await waiApi.updateMcpTool(tool.id, { riskLevel, requireApproval: riskLevel !== 'read' })
  await store.refreshAgentsAndTools()
}

async function toggleToolApproval(tool: McpToolRecord, requireApproval: boolean) {
  await waiApi.updateMcpTool(tool.id, { requireApproval })
  await store.refreshAgentsAndTools()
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
