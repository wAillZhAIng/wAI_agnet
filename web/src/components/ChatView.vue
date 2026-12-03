<template>
  <div class="h-full flex flex-col relative">
    <!-- Messages Area (Widened max-w-5xl) -->
    <div ref="scrollBox" class="flex-1 overflow-y-auto subtle-scroll">
      <!-- Pure Minimal Empty State (Zero Status Clutter) -->
      <div
        v-if="!activeMessages.length"
        class="min-h-full max-w-5xl mx-auto px-4 sm:px-8 flex flex-col items-center justify-center py-12"
      >
        <div class="text-center mb-8 space-y-2">
          <div class="text-3xl mb-2">{{ currentAgent?.icon || '✦' }}</div>
          <h1 class="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {{ greetingText }}
          </h1>
          <p v-if="currentAgent?.description" class="text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
            {{ currentAgent.description }}
          </p>
        </div>

        <!-- Centered Widened Composer in Empty State -->
        <div class="w-full max-w-4xl">
          <div
            class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm focus-within:border-indigo-400 dark:focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/10 transition-all"
          >
            <!-- Selected @ Scope Chips + Uploaded Attachment Chips -->
            <div v-if="scopeChips.length || pendingAttachments.length" class="px-4 pt-3 flex flex-wrap gap-1.5">
              <span
                v-for="chip in scopeChips"
                :key="chip.key"
                class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800"
              >
                <span>@{{ chip.label }}</span>
                <button @click="removeScopeChip(chip)" class="hover:text-rose-500 ml-0.5">×</button>
              </span>
              <span
                v-for="att in pendingAttachments"
                :key="att.id"
                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
              >
                <Paperclip class="w-3 h-3 text-slate-400" />
                <span class="max-w-[180px] truncate">{{ att.filename }}</span>
                <button @click="removeAttachment(att.id)" class="hover:text-rose-500">×</button>
              </span>
            </div>

            <textarea
              v-model="inputText"
              rows="3"
              placeholder="输入问题，或使用 @ 指定查询范围..."
              @keydown.enter.exact.prevent="sendMessage"
              class="w-full px-4 pt-3.5 pb-2 bg-transparent resize-none focus:outline-none text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />

            <!-- Composer Bottom Bar: Left [✦ 智能体 ▾] [📎 上传附件] [@] | Right [Thinking ▾] [发送] -->
            <div class="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2 relative">
              <div class="flex items-center gap-1.5 flex-wrap">
                <!-- 1. Agent Selector (Left of Attachment) -->
                <div class="relative">
                  <button
                    type="button"
                    @click.stop="togglePopover('agent')"
                    class="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 hover:border-indigo-400 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors"
                  >
                    <span>{{ currentAgent?.icon || '✦' }}</span>
                    <span class="max-w-[140px] truncate">{{ currentAgent?.name || '通用助手' }}</span>
                    <ChevronDown class="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>

                <!-- 2. Upload Attachment -->
                <button
                  type="button"
                  @click="triggerFilePicker"
                  :disabled="uploadingFile"
                  class="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  title="支持 PDF / DOCX / XLSX / PPTX / MD / TXT / CSV / JSON / PNG / JPG"
                >
                  <Paperclip class="w-3.5 h-3.5" />
                  <span>{{ uploadingFile ? '解析中...' : '上传附件' }}</span>
                </button>

                <!-- 3. Strictly '@' Button (Right of Attachment, NO '范围' text!) -->
                <button
                  type="button"
                  @click.stop="togglePopover('scope')"
                  class="h-8 w-8 rounded-lg border text-sm font-semibold flex items-center justify-center transition-colors"
                  :class="
                    scopeChips.length || openPopover === 'scope'
                      ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 text-slate-600 dark:text-slate-300'
                  "
                  title="选择共享空间 / 知识库 / 文件夹 / 文件"
                >
                  @
                </button>
              </div>

              <div class="flex items-center gap-1.5">
                <!-- Thinking Level Selector -->
                <select
                  :value="store.reasoningEffort"
                  @change="onEffortChange"
                  class="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-indigo-400"
                  title="思考深度"
                >
                  <option value="none">Thinking: 关闭</option>
                  <option value="auto">Thinking: 自动</option>
                  <option value="minimal">Thinking: 极简</option>
                  <option value="low">Thinking: 轻量</option>
                  <option value="medium">Thinking: 均衡</option>
                  <option value="high">Thinking: 深度</option>
                  <option value="max">Thinking: 极致</option>
                </select>

                <!-- Send / Stop -->
                <button
                  v-if="isStreaming"
                  type="button"
                  @click="stopGeneration"
                  class="h-8 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
                >
                  <Square class="w-3 h-3 fill-current" />
                  <span>停止</span>
                </button>
                <button
                  v-else
                  type="button"
                  @click="sendMessage"
                  :disabled="!inputText.trim() && !pendingAttachments.length"
                  class="h-8 px-3.5 rounded-lg bg-indigo-600 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-indigo-500 disabled:opacity-40 transition-colors"
                >
                  <ArrowUp class="w-3.5 h-3.5" />
                  <span>发送</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Active Conversation Thread (Widened max-w-5xl) -->
      <div v-else class="max-w-5xl mx-auto px-4 sm:px-8 py-6 space-y-6 pb-8">
        <template v-for="msg in activeMessages" :key="msg.id">
          <!-- Compaction Divider -->
          <div v-if="msg.role === 'compaction'" class="flex items-center gap-3 py-1">
            <div class="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            <span class="text-[11px] text-slate-400 px-2">
              已归档 {{ msg.compactionMeta?.compactedCount || 0 }} 条历史消息并生成上下文摘要
            </span>
            <div class="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
          </div>

          <!-- User Message -->
          <div v-else-if="msg.role === 'user'" class="flex justify-end">
            <div class="max-w-[82%] space-y-2">
              <div v-if="msg.attachments?.length" class="flex flex-wrap justify-end gap-1.5">
                <span
                  v-for="att in msg.attachments"
                  :key="att.id"
                  class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                >
                  <Paperclip class="w-3 h-3" />
                  <span class="max-w-[180px] truncate">{{ att.filename }}</span>
                </span>
              </div>
              <div class="px-4 py-3 rounded-2xl rounded-tr-sm bg-indigo-600 text-white text-sm leading-relaxed whitespace-pre-wrap shadow-xs">
                {{ msg.text }}
              </div>
            </div>
          </div>

          <!-- Assistant Message -->
          <div v-else class="flex items-start gap-3">
            <div
              class="w-7 h-7 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm flex-shrink-0 mt-0.5"
            >
              {{ currentAgent?.icon || '✦' }}
            </div>
            <div class="flex-1 min-w-0 space-y-2.5">
              <!-- Collapsible Thinking Block -->
              <details
                v-if="msg.thinking"
                class="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-xs"
              >
                <summary class="px-3 py-2 cursor-pointer text-slate-500 dark:text-slate-400 select-none flex items-center gap-1.5">
                  <Sparkles class="w-3.5 h-3.5 text-indigo-500" />
                  <span>思考过程</span>
                </summary>
                <div class="px-3 pb-3 pt-1 text-slate-500 dark:text-slate-400 whitespace-pre-wrap leading-relaxed border-t border-slate-100 dark:border-slate-800/80">
                  {{ msg.thinking }}
                </div>
              </details>

              <!-- Collapsible Execution Steps (Calm, minimal) -->
              <details
                v-if="msg.steps?.length"
                class="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-xs"
              >
                <summary class="px-3 py-2 cursor-pointer text-slate-500 dark:text-slate-400 select-none flex items-center gap-1.5">
                  <Wrench class="w-3.5 h-3.5 text-slate-400" />
                  <span>执行过程（{{ msg.steps.length }} 步）</span>
                </summary>
                <div class="px-3 pb-2.5 pt-1 space-y-1.5 border-t border-slate-100 dark:border-slate-800/80">
                  <div v-for="(s, idx) in msg.steps" :key="idx" class="flex items-start gap-2 text-slate-600 dark:text-slate-300">
                    <span class="text-indigo-500 font-mono text-[11px] mt-0.5">{{ idx + 1 }}.</span>
                    <div class="min-w-0">
                      <span class="font-medium">{{ s.label }}</span>
                      <span v-if="s.detail" class="text-slate-400 ml-1.5">{{ s.detail }}</span>
                    </div>
                  </div>
                </div>
              </details>

              <!-- Main Answer Text -->
              <div class="text-sm leading-7 text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words">
                {{ msg.text || (isStreaming && msg.id === streamingMsgId ? '...' : '') }}
              </div>

              <!-- Gentle Degradation / Notice Banner (only if triggered) -->
              <div
                v-if="msg.degradedReason"
                class="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-200"
              >
                {{ msg.degradedReason }}
              </div>

              <!-- Pending Approval Inline Card (Persisted, No Auto-Timeout) -->
              <div
                v-if="msg.pendingApproval && msg.pendingApproval.status === 'waiting_approval'"
                class="p-4 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 space-y-3 text-xs"
              >
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="font-semibold text-sm text-amber-900 dark:text-amber-200">
                      需要您的确认才能继续执行工具
                    </div>
                    <div class="text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                      工具：<strong>{{ msg.pendingApproval.serverName }} / {{ msg.pendingApproval.toolName }}</strong>
                      · 风险等级：{{ riskLabel(msg.pendingApproval.riskLevel) }}
                    </div>
                  </div>
                </div>
                <pre class="p-2.5 rounded-lg bg-white/90 dark:bg-slate-900/80 border border-amber-200/80 dark:border-amber-900 font-mono text-[11px] overflow-x-auto text-slate-700 dark:text-slate-300">{{ JSON.stringify(msg.pendingApproval.sanitizedArgs, null, 2) }}</pre>
                <div class="flex items-center gap-2">
                  <button
                    @click="handleApproval(msg.pendingApproval!, 'approved')"
                    :disabled="resolvingApprovalId === msg.pendingApproval.id"
                    class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50"
                  >
                    批准执行
                  </button>
                  <button
                    @click="handleApproval(msg.pendingApproval!, 'rejected')"
                    :disabled="resolvingApprovalId === msg.pendingApproval.id"
                    class="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-rose-400 disabled:opacity-50"
                  >
                    拒绝
                  </button>
                </div>
              </div>

              <!-- Clean Citations -->
              <div v-if="msg.citations?.length" class="pt-1 space-y-1.5">
                <div class="flex flex-wrap gap-1.5">
                  <button
                    v-for="c in msg.citations"
                    :key="c.idx"
                    type="button"
                    @click="toggleCitation(msg.id, c.idx)"
                    class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors"
                    :class="
                      expandedCitationKey === `${msg.id}-${c.idx}`
                        ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                    "
                  >
                    <span class="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">[{{ c.idx }}]</span>
                    <span class="max-w-[200px] truncate">{{ c.title }}</span>
                  </button>
                </div>
                <div
                  v-for="c in msg.citations"
                  :key="`exp-${c.idx}`"
                  v-show="expandedCitationKey === `${msg.id}-${c.idx}`"
                  class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-xs space-y-1"
                >
                  <div class="flex items-center justify-between gap-2 text-slate-500">
                    <span class="font-medium text-slate-700 dark:text-slate-200">{{ c.title }} · {{ c.page }}</span>
                    <span>{{ c.source }}</span>
                  </div>
                  <p class="text-slate-600 dark:text-slate-300 leading-relaxed">{{ c.snippet }}</p>
                  <div v-if="c.dlpNotice" class="text-[11px] text-amber-600 dark:text-amber-400">{{ c.dlpNotice }}</div>
                </div>
              </div>

              <!-- Subtle Message Actions -->
              <div v-if="msg.text && msg.id !== streamingMsgId" class="flex items-center gap-3 pt-0.5 text-[11px] text-slate-400">
                <button @click="copyText(msg.text)" class="hover:text-slate-600 dark:hover:text-slate-200">复制</button>
                <button
                  v-if="store.activeSession?.persisted"
                  @click="pinMessageFact(msg.text)"
                  class="hover:text-indigo-600 dark:hover:text-indigo-400"
                >
                  固定为事实
                </button>
                <button @click="saveToMemory(msg)" class="hover:text-indigo-600 dark:hover:text-indigo-400">
                  存入记忆
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>

    <!-- Bottom Docked Composer (when conversation has messages) -->
    <div v-if="activeMessages.length" class="flex-shrink-0 px-4 sm:px-8 pb-4 pt-2 bg-gradient-to-t from-slate-50 via-slate-50/95 to-transparent dark:from-slate-950 dark:via-slate-950/95">
      <div class="max-w-5xl mx-auto">
        <div
          class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm focus-within:border-indigo-400 dark:focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/10 transition-all"
        >
          <!-- Selected @ Scope Chips + Attachment Chips -->
          <div v-if="scopeChips.length || pendingAttachments.length" class="px-4 pt-2.5 flex flex-wrap gap-1.5">
            <span
              v-for="chip in scopeChips"
              :key="chip.key"
              class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800"
            >
              <span>@{{ chip.label }}</span>
              <button @click="removeScopeChip(chip)" class="hover:text-rose-500 ml-0.5">×</button>
            </span>
            <span
              v-for="att in pendingAttachments"
              :key="att.id"
              class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
            >
              <Paperclip class="w-3 h-3 text-slate-400" />
              <span class="max-w-[180px] truncate">{{ att.filename }}</span>
              <button @click="removeAttachment(att.id)" class="hover:text-rose-500">×</button>
            </span>
          </div>

          <textarea
            v-model="inputText"
            rows="2"
            placeholder="继续提问，或点击 @ 指定查询范围..."
            @keydown.enter.exact.prevent="sendMessage"
            class="w-full px-4 pt-3 pb-1.5 bg-transparent resize-none focus:outline-none text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />

          <!-- Bottom Bar -->
          <div class="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 flex-wrap">
              <!-- 1. Agent Selector -->
              <button
                type="button"
                @click.stop="togglePopover('agent')"
                class="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 hover:border-indigo-400 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5 transition-colors"
              >
                <span>{{ currentAgent?.icon || '✦' }}</span>
                <span class="max-w-[140px] truncate">{{ currentAgent?.name || '通用助手' }}</span>
                <ChevronDown class="w-3.5 h-3.5 text-slate-400" />
              </button>

              <!-- 2. Upload Attachment -->
              <button
                type="button"
                @click="triggerFilePicker"
                :disabled="uploadingFile"
                class="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <Paperclip class="w-3.5 h-3.5" />
                <span>{{ uploadingFile ? '解析中...' : '上传附件' }}</span>
              </button>

              <!-- 3. Strictly '@' Button (NO '范围' text!) -->
              <button
                type="button"
                @click.stop="togglePopover('scope')"
                class="h-8 w-8 rounded-lg border text-sm font-semibold flex items-center justify-center transition-colors"
                :class="
                  scopeChips.length || openPopover === 'scope'
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 text-slate-600 dark:text-slate-300'
                "
                title="选择共享空间 / 知识库 / 文件夹 / 文件"
              >
                @
              </button>

              <!-- Quiet Session Facts & Compact Drawer Trigger -->
              <button
                v-if="store.activeSession?.persisted"
                type="button"
                @click.stop="togglePopover('session')"
                class="h-8 px-2 rounded-lg text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                title="会话固定事实与整理上下文"
              >
                <Pin class="w-3.5 h-3.5" />
                <span v-if="store.activeSession.pinnedFacts.length">{{ store.activeSession.pinnedFacts.length }}</span>
              </button>
            </div>

            <div class="flex items-center gap-1.5">
              <select
                :value="store.reasoningEffort"
                @change="onEffortChange"
                class="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs text-slate-600 dark:text-slate-300 focus:outline-none focus:border-indigo-400"
              >
                <option value="none">Thinking: 关闭</option>
                <option value="auto">Thinking: 自动</option>
                <option value="minimal">Thinking: 极简</option>
                <option value="low">Thinking: 轻量</option>
                <option value="medium">Thinking: 均衡</option>
                <option value="high">Thinking: 深度</option>
                <option value="max">Thinking: 极致</option>
              </select>

              <button
                v-if="isStreaming"
                type="button"
                @click="stopGeneration"
                class="h-8 px-3.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 hover:opacity-90"
              >
                <Square class="w-3 h-3 fill-current" />
                <span>停止</span>
              </button>
              <button
                v-else
                type="button"
                @click="sendMessage"
                :disabled="!inputText.trim() && !pendingAttachments.length"
                class="h-8 px-3.5 rounded-lg bg-indigo-600 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-indigo-500 disabled:opacity-40 transition-colors"
              >
                <ArrowUp class="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Hidden File Input for Multi-Format Attachments -->
    <input
      ref="fileInputRef"
      type="file"
      multiple
      accept=".pdf,.docx,.xlsx,.pptx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.webp"
      class="hidden"
      @change="onFilesSelected"
    />

    <!-- ==================== FLOATING POPOVER: AGENT SELECTOR ==================== -->
    <div
      v-if="openPopover === 'agent'"
      @click.stop
      class="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-4 bg-black/20"
      @mousedown.self="openPopover = null"
    >
      <div class="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span class="text-sm font-semibold">选择智能体</span>
          <button
            @click="goManageAgents"
            class="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            管理智能体 →
          </button>
        </div>
        <div class="max-h-80 overflow-y-auto subtle-scroll p-2 space-y-1">
          <button
            v-for="ag in enabledAgents"
            :key="ag.id"
            @click="selectAgent(ag.id)"
            class="w-full text-left px-3 py-2.5 rounded-xl transition-colors flex items-start gap-2.5"
            :class="
              ag.id === store.activeAgentId
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-200'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
            "
          >
            <span class="text-lg leading-none mt-0.5">{{ ag.icon || '✦' }}</span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5">
                <span class="text-xs font-semibold truncate">{{ ag.name }}</span>
                <span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                  {{ ag.visibility === 'private' ? '仅本人' : '本部门' }}
                </span>
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {{ ag.description || '企业知识与工具智能体' }}
              </div>
            </div>
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== FLOATING POPOVER: '@' SCOPE PICKER ==================== -->
    <div
      v-if="openPopover === 'scope'"
      @click.stop
      class="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-4 bg-black/20"
      @mousedown.self="openPopover = null"
    >
      <div class="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div class="flex items-center gap-1 text-xs">
            <button
              v-for="t in scopeTabs"
              :key="t.key"
              @click="scopeTab = t.key"
              class="px-2.5 py-1 rounded-lg font-medium transition-colors"
              :class="scopeTab === t.key ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'"
            >
              {{ t.label }}
            </button>
          </div>
          <button v-if="scopeChips.length" @click="clearScope" class="text-xs text-slate-400 hover:text-rose-500">清空</button>
        </div>

        <div class="p-3 border-b border-slate-100 dark:border-slate-800">
          <input
            v-model="scopeSearch"
            placeholder="搜索名称..."
            class="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
          />
        </div>

        <div class="max-h-72 overflow-y-auto subtle-scroll p-2 space-y-1 text-xs">
          <!-- Tab: Shared Space -->
          <template v-if="scopeTab === 'shared'">
            <label class="flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer">
              <div class="flex items-center gap-2">
                <input type="checkbox" v-model="scopeSelection.includeSharedSpace" class="accent-indigo-600" />
                <span class="font-medium">全部跨部门共享空间</span>
              </div>
              <span class="text-slate-400">{{ store.scopeOptions.sharedDocs.length }} 份文档</span>
            </label>
            <label
              v-for="sd in filteredSharedDocs"
              :key="sd.id"
              class="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              <div class="flex items-center gap-2 min-w-0">
                <input type="checkbox" :value="sd.id" v-model="scopeSelection.docIds" class="accent-indigo-600" />
                <span class="truncate">{{ sd.name }}</span>
              </div>
              <span class="text-[11px] text-slate-400 flex-shrink-0">{{ store.deptName(sd.ownerDeptId) }}</span>
            </label>
            <div v-if="!filteredSharedDocs.length" class="py-6 text-center text-slate-400">暂无跨部门共享文档</div>
          </template>

          <!-- Tab: Knowledge Bases -->
          <template v-else-if="scopeTab === 'kb'">
            <label
              v-for="kb in filteredKbs"
              :key="kb.id"
              class="flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              <div class="flex items-center gap-2 min-w-0">
                <input type="checkbox" :value="kb.id" v-model="scopeSelection.kbIds" class="accent-indigo-600" />
                <div class="min-w-0">
                  <div class="font-medium truncate">{{ kb.name }}</div>
                  <div class="text-[11px] text-slate-400 truncate">{{ kb.desc }}</div>
                </div>
              </div>
              <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500">{{ kb.type }}</span>
            </label>
          </template>

          <!-- Tab: Folders -->
          <template v-else-if="scopeTab === 'folder'">
            <label
              v-for="f in filteredFolders"
              :key="f.path"
              class="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              <div class="flex items-center gap-2 min-w-0">
                <input type="checkbox" :value="f.path" v-model="scopeSelection.folderPaths" class="accent-indigo-600" />
                <span class="font-mono truncate">{{ f.path }}</span>
              </div>
              <span class="text-slate-400">{{ f.count }} 篇</span>
            </label>
            <div v-if="!filteredFolders.length" class="py-6 text-center text-slate-400">暂无文件夹分组</div>
          </template>

          <!-- Tab: Files -->
          <template v-else>
            <label
              v-for="file in filteredFiles"
              :key="file.id"
              class="flex items-center justify-between px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              <div class="flex items-center gap-2 min-w-0">
                <input type="checkbox" :value="file.id" v-model="scopeSelection.docIds" class="accent-indigo-600" />
                <span class="truncate">{{ file.name }}</span>
              </div>
              <span class="text-[11px] text-slate-400 font-mono flex-shrink-0">{{ file.folderPath || '/' }}</span>
            </label>
            <div v-if="!filteredFiles.length" class="py-6 text-center text-slate-400">暂无匹配文档</div>
          </template>
        </div>

        <div class="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
          <button
            @click="openPopover = null"
            class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500"
          >
            完成
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== FLOATING POPOVER: SESSION PINNED FACTS & COMPACT ==================== -->
    <div
      v-if="openPopover === 'session' && store.activeSession?.persisted"
      @click.stop
      class="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-4 bg-black/20"
      @mousedown.self="openPopover = null"
    >
      <div class="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden text-xs">
        <div class="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span class="text-sm font-semibold">会话上下文与固定事实</span>
          <button @click="openPopover = null" class="text-slate-400 hover:text-slate-600"><X class="w-4 h-4" /></button>
        </div>
        <div class="p-4 space-y-4 max-h-96 overflow-y-auto subtle-scroll">
          <div class="space-y-2">
            <div class="font-medium text-slate-700 dark:text-slate-200">固定事实（压缩上下文时永不丢失）</div>
            <div class="flex gap-1.5">
              <input
                v-model="newFactText"
                placeholder="输入关键约束或结论..."
                @keydown.enter.prevent="addPinnedFact"
                class="flex-1 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <button @click="addPinnedFact" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium">添加</button>
            </div>
            <div class="space-y-1.5">
              <div
                v-for="f in store.activeSession.pinnedFacts"
                :key="f.id"
                class="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 flex items-start justify-between gap-2"
              >
                <span class="text-slate-700 dark:text-slate-200 leading-relaxed">{{ f.content }}</span>
                <button @click="removePinnedFact(f.id)" class="text-slate-400 hover:text-rose-500">×</button>
              </div>
              <div v-if="!store.activeSession.pinnedFacts.length" class="text-slate-400">暂无固定事实</div>
            </div>
          </div>

          <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span class="text-slate-500">整理过长历史为摘要并归档</span>
            <button
              @click="manualCompact"
              :disabled="compacting"
              class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium disabled:opacity-50"
            >
              {{ compacting ? '整理中...' : '压缩历史' }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ArrowUp, ChevronDown, Paperclip, Pin, Sparkles, Square, Wrench, X } from 'lucide-vue-next'
import {
  waiApi,
  type PendingApproval,
  type ReasoningEffort,
  type ToolRiskLevel,
  type UploadedAttachment,
} from '@/api/wai'
import { useWaiStore, type ChatMessage } from '@/stores/wai'

const store = useWaiStore()
const scrollBox = ref<HTMLElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

const inputText = ref('')
const isStreaming = ref(false)
const streamingMsgId = ref('')
const activeRunId = ref('')
const abortController = ref<AbortController | null>(null)
const uploadingFile = ref(false)
const compacting = ref(false)
const resolvingApprovalId = ref('')
const expandedCitationKey = ref('')
const newFactText = ref('')

const openPopover = ref<'agent' | 'scope' | 'session' | null>(null)
const scopeTab = ref<'shared' | 'kb' | 'folder' | 'file'>('kb')
const scopeSearch = ref('')

const pendingAttachments = ref<UploadedAttachment[]>([])
const scopeSelection = reactive({
  includeSharedSpace: false,
  kbIds: [] as string[],
  folderPaths: [] as string[],
  docIds: [] as string[],
})

const scopeTabs = [
  { key: 'shared' as const, label: '共享空间' },
  { key: 'kb' as const, label: '知识库' },
  { key: 'folder' as const, label: '文件夹' },
  { key: 'file' as const, label: '文件' },
]

const activeMessages = computed(() => store.activeSession?.messages || [])
const enabledAgents = computed(() => store.agents.filter((a) => a.enabled))
const currentAgent = computed(() => store.activeAgent)

const greetingText = computed(() => {
  const hour = new Date().getHours()
  const name = store.effectiveUser?.displayName || ''
  if (hour < 12) return `上午好${name ? '，' + name : ''}`
  if (hour < 18) return `下午好${name ? '，' + name : ''}`
  return `晚上好${name ? '，' + name : ''}`
})

interface ScopeChip {
  key: string
  kind: 'shared' | 'kb' | 'folder' | 'doc'
  value: string
  label: string
}

const scopeChips = computed<ScopeChip[]>(() => {
  const list: ScopeChip[] = []
  if (scopeSelection.includeSharedSpace) {
    list.push({ key: 'shared', kind: 'shared', value: 'shared', label: '共享空间' })
  }
  for (const id of scopeSelection.kbIds) {
    const kb = store.kbs.find((k) => k.id === id)
    list.push({ key: `kb:${id}`, kind: 'kb', value: id, label: kb?.name || id })
  }
  for (const path of scopeSelection.folderPaths) {
    list.push({ key: `folder:${path}`, kind: 'folder', value: path, label: path })
  }
  for (const id of scopeSelection.docIds) {
    const f =
      store.scopeOptions.files.find((x) => x.id === id) ||
      store.scopeOptions.sharedDocs.find((x) => x.id === id)
    list.push({ key: `doc:${id}`, kind: 'doc', value: id, label: f?.name || id })
  }
  return list
})

const filteredSharedDocs = computed(() => {
  const q = scopeSearch.value.trim().toLowerCase()
  return store.scopeOptions.sharedDocs.filter((d) => !q || d.name.toLowerCase().includes(q))
})
const filteredKbs = computed(() => {
  const q = scopeSearch.value.trim().toLowerCase()
  return store.kbs.filter((k) => !q || k.name.toLowerCase().includes(q))
})
const filteredFolders = computed(() => {
  const q = scopeSearch.value.trim().toLowerCase()
  return store.scopeOptions.folders.filter((f) => !q || f.path.toLowerCase().includes(q))
})
const filteredFiles = computed(() => {
  const q = scopeSearch.value.trim().toLowerCase()
  return store.scopeOptions.files.filter((f) => !q || f.name.toLowerCase().includes(q))
})

function togglePopover(kind: 'agent' | 'scope' | 'session') {
  openPopover.value = openPopover.value === kind ? null : kind
}

function selectAgent(id: string) {
  store.activeAgentId = id
  if (store.activeSession) {
    store.activeSession.agentId = id
  }
  openPopover.value = null
}

function goManageAgents() {
  openPopover.value = null
  store.currentView = 'agents'
}

function removeScopeChip(chip: ScopeChip) {
  if (chip.kind === 'shared') scopeSelection.includeSharedSpace = false
  else if (chip.kind === 'kb') scopeSelection.kbIds = scopeSelection.kbIds.filter((x) => x !== chip.value)
  else if (chip.kind === 'folder') scopeSelection.folderPaths = scopeSelection.folderPaths.filter((x) => x !== chip.value)
  else if (chip.kind === 'doc') scopeSelection.docIds = scopeSelection.docIds.filter((x) => x !== chip.value)
}

function clearScope() {
  scopeSelection.includeSharedSpace = false
  scopeSelection.kbIds = []
  scopeSelection.folderPaths = []
  scopeSelection.docIds = []
}

function triggerFilePicker() {
  fileInputRef.value?.click()
}

async function onFilesSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!files.length) return
  uploadingFile.value = true
  try {
    const sid = store.activeSession?.persisted ? store.activeSession.id : undefined
    for (const file of files) {
      const uploaded = await waiApi.uploadAttachment(file, sid)
      pendingAttachments.value.push(uploaded)
    }
  } catch (err: any) {
    store.showToast(err?.message || '附件上传失败')
  } finally {
    uploadingFile.value = false
  }
}

function removeAttachment(id: string) {
  pendingAttachments.value = pendingAttachments.value.filter((a) => a.id !== id)
}

function onEffortChange(e: Event) {
  store.setReasoningEffort((e.target as HTMLSelectElement).value as ReasoningEffort)
}

function toggleCitation(msgId: string, idx: number) {
  const key = `${msgId}-${idx}`
  expandedCitationKey.value = expandedCitationKey.value === key ? '' : key
}

function riskLabel(r: ToolRiskLevel) {
  if (r === 'high_risk') return '高风险操作'
  if (r === 'egress') return '外发操作'
  if (r === 'write') return '写入操作'
  return '只读操作'
}

function scrollToBottom() {
  void nextTick(() => {
    if (scrollBox.value) {
      scrollBox.value.scrollTop = scrollBox.value.scrollHeight
    }
  })
}

watch(
  () => activeMessages.value.length,
  () => scrollToBottom(),
)

async function ensurePersistedSession(): Promise<string> {
  const cur = store.activeSession
  if (cur?.persisted) return cur.id
  const created = await waiApi.createSession({
    agentId: store.activeAgentId,
    title: inputText.value.trim().slice(0, 28) || '新对话',
  })
  if (cur) {
    cur.id = created.session.id
    cur.persisted = true
    cur.title = created.session.title
    cur.agentId = created.session.agentId
    store.activeSessionId = cur.id
  }
  return created.session.id
}

async function sendMessage() {
  const prompt = inputText.value.trim()
  if ((!prompt && !pendingAttachments.value.length) || isStreaming.value) return

  const session = store.activeSession
  if (!session) return

  const attachmentsToSend = [...pendingAttachments.value]
  const scopeToSend = scopeChips.value.length
    ? {
        includeSharedSpace: scopeSelection.includeSharedSpace || undefined,
        kbIds: scopeSelection.kbIds.length ? [...scopeSelection.kbIds] : undefined,
        folderPaths: scopeSelection.folderPaths.length ? [...scopeSelection.folderPaths] : undefined,
        docIds: scopeSelection.docIds.length ? [...scopeSelection.docIds] : undefined,
      }
    : undefined

  inputText.value = ''
  pendingAttachments.value = []

  const userMsg: ChatMessage = {
    id: `u-${Date.now()}`,
    role: 'user',
    text: prompt || `请分析附件：${attachmentsToSend.map((a) => a.filename).join('、')}`,
    attachments: attachmentsToSend,
  }
  session.messages.push(userMsg)
  if (!session.persisted || session.title === '新对话') {
    session.title = userMsg.text.slice(0, 28)
  }

  const assistantMsg: ChatMessage = {
    id: `a-${Date.now() + 1}`,
    role: 'assistant',
    text: '',
    thinking: '',
    steps: [],
    citations: [],
  }
  session.messages.push(assistantMsg)
  streamingMsgId.value = assistantMsg.id
  isStreaming.value = true
  scrollToBottom()

  try {
    const sessionId = await ensurePersistedSession()
    const ctrl = new AbortController()
    abortController.value = ctrl

    await waiApi.chatStream(
      {
        sessionId,
        agentId: store.activeAgentId,
        prompt: userMsg.text,
        reasoningEffort: store.reasoningEffort,
        attachmentIds: attachmentsToSend.map((a) => a.id),
        scope: scopeToSend,
      },
      {
        onRun(info) {
          if (info?.runId) activeRunId.value = info.runId
        },
        onStep(step) {
          if (step?.runId) activeRunId.value = step.runId
          assistantMsg.steps = [...(assistantMsg.steps || []), step]
          scrollToBottom()
        },
        onThinking(delta) {
          assistantMsg.thinking = (assistantMsg.thinking || '') + delta
          scrollToBottom()
        },
        onToken(delta) {
          assistantMsg.text += delta
          scrollToBottom()
        },
        onApproval(approval) {
          assistantMsg.pendingApproval = approval
          store.pendingApprovals = [
            approval,
            ...store.pendingApprovals.filter((a) => a.id !== approval.id),
          ]
          scrollToBottom()
        },
        onDone(outcome) {
          if (outcome?.runId) activeRunId.value = outcome.runId
          if (outcome?.answer && !assistantMsg.text) {
            assistantMsg.text = outcome.answer
          }
          if (outcome?.thinking && !assistantMsg.thinking) {
            assistantMsg.thinking = outcome.thinking
          }
          if (Array.isArray(outcome?.steps) && outcome.steps.length) {
            assistantMsg.steps = outcome.steps
          }
          if (outcome?.degradedReason) {
            assistantMsg.degradedReason = outcome.degradedReason
          }
          if (outcome?.pendingApproval) {
            assistantMsg.pendingApproval = outcome.pendingApproval
          }
          if (Array.isArray(outcome?.citations)) {
            assistantMsg.citations = outcome.citations.map((c: any, idx: number) => ({
              idx: idx + 1,
              docId: c.docId,
              title: c.docName || c.title,
              source: c.sourceLabel || c.source || '',
              page: c.page || '',
              snippet: c.snippet || '',
              isCrossDeptShare: c.isCrossDeptShare,
              dlpNotice: c.dlpNotice,
            }))
          }
          scrollToBottom()
        },
        onError(msg) {
          assistantMsg.text = assistantMsg.text || `执行异常：${msg}`
        },
      },
      ctrl.signal,
    )
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      assistantMsg.text = assistantMsg.text || `请求失败：${err?.message || '网络异常'}`
    }
  } finally {
    isStreaming.value = false
    streamingMsgId.value = ''
    activeRunId.value = ''
    abortController.value = null
  }
}

async function stopGeneration() {
  if (activeRunId.value) {
    void waiApi.cancelRun(activeRunId.value).catch(() => {})
  }
  abortController.value?.abort()
  isStreaming.value = false
}

async function handleApproval(approval: PendingApproval, decision: 'approved' | 'rejected') {
  resolvingApprovalId.value = approval.id
  try {
    const res = await waiApi.resolveApproval(approval.id, decision)
    approval.status = decision
    store.pendingApprovals = store.pendingApprovals.filter((a) => a.id !== approval.id)
    const session = store.activeSession
    if (session && res?.answer) {
      session.messages.push({
        id: `a-resume-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        thinking: res.thinking,
        steps: res.steps,
        degradedReason: res.degradedReason,
        pendingApproval: res.pendingApproval,
        citations: (res.citations || []).map((c: any, idx: number) => ({
          idx: idx + 1,
          docId: c.docId,
          title: c.docName || c.title,
          source: c.sourceLabel || c.source || '',
          page: c.page || '',
          snippet: c.snippet || '',
          isCrossDeptShare: c.isCrossDeptShare,
          dlpNotice: c.dlpNotice,
        })),
      })
      scrollToBottom()
    }
  } catch (err: any) {
    store.showToast(err?.message || '处理审批失败')
  } finally {
    resolvingApprovalId.value = ''
  }
}

async function addPinnedFact() {
  const content = newFactText.value.trim()
  if (!content || !store.activeSession?.persisted) return
  try {
    const res = await waiApi.addPinnedFact(store.activeSession.id, content)
    store.activeSession.pinnedFacts.unshift(res.fact)
    newFactText.value = ''
    store.showToast('已添加固定事实')
  } catch (err: any) {
    store.showToast(err?.message || '添加失败')
  }
}

async function pinMessageFact(text: string) {
  if (!store.activeSession?.persisted) return
  const snippet = text.replace(/\s+/g, ' ').slice(0, 160)
  const res = await waiApi.addPinnedFact(store.activeSession.id, snippet)
  store.activeSession.pinnedFacts.unshift(res.fact)
  store.showToast('已固定至本会话事实')
}

async function removePinnedFact(factId: string) {
  if (!store.activeSession?.persisted) return
  await waiApi.deletePinnedFact(store.activeSession.id, factId)
  store.activeSession.pinnedFacts = store.activeSession.pinnedFacts.filter((f) => f.id !== factId)
}

async function manualCompact() {
  const session = store.activeSession
  if (!session?.persisted) return
  compacting.value = true
  try {
    const payloadMessages = session.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.text }))
    const res = await waiApi.compactContext({
      sessionId: session.id,
      messages: payloadMessages,
      previousSummary: session.compactedSummary,
    })
    session.compactedSummary = res.summary
    session.messages.push({
      id: `cmp-${Date.now()}`,
      role: 'compaction',
      text: res.summary,
      compactionMeta: {
        compactedCount: res.compactedCount,
        tokensBefore: res.tokensBefore,
        tokensAfter: res.tokensAfter,
        savedTokens: res.savedTokens,
        method: res.method,
        summary: res.summary,
      },
    })
    openPopover.value = null
    store.showToast(`已归档 ${res.compactedCount} 条历史消息`)
  } catch (err: any) {
    store.showToast(err?.message || '压缩失败')
  } finally {
    compacting.value = false
  }
}

async function saveToMemory(msg: ChatMessage) {
  const sourceDocIds = (msg.citations || []).map((c) => c.docId).filter(Boolean) as string[]
  await store.addMemoryItem({
    content: msg.text.replace(/\s+/g, ' ').slice(0, 220),
    category: 'fact',
    sourceSession: store.activeSession?.title,
    sourceDocIds,
    sourceConfidence: sourceDocIds.length ? 'verified' : 'untracked',
  })
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    store.showToast('已复制到剪贴板')
  } catch {}
}
</script>
