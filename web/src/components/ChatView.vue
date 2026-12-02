<template>
  <div class="h-full flex flex-col max-w-4xl mx-auto px-4 py-4">
    <!-- ==================== PLAN C: ULTRA-MINIMAL CENTERED EMPTY STATE ==================== -->
    <div v-if="!activeMessages.length" class="flex-1 flex flex-col items-center justify-center px-2 pb-12">
      <div class="w-full max-w-2xl space-y-6">
        <h2 class="text-center text-2xl font-semibold tracking-tight text-slate-800 dark:text-slate-100">
          {{ greetingText }}
        </h2>

        <!-- Centered Composer -->
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-sm focus-within:border-indigo-500 transition-colors space-y-3">
          <textarea
            v-model="draft"
            rows="3"
            placeholder="问点什么吧..."
            @keydown.enter.exact.prevent="send"
            class="w-full bg-transparent text-sm text-slate-800 dark:text-slate-100 resize-none focus:outline-none placeholder:text-slate-400"
          />

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
            <!-- Scope Pills -->
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="kb in store.kbs"
                :key="kb.id"
                type="button"
                @click="toggleKb(kb.id)"
                class="px-2 py-0.5 rounded-full text-xs border transition-colors"
                :class="
                  selectedKbIds.includes(kb.id)
                    ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 text-indigo-700 dark:text-indigo-300 font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
                "
              >
                @{{ kb.name }}
              </button>
              <button
                type="button"
                @click="includeSharedSpace = !includeSharedSpace"
                class="px-2 py-0.5 rounded-full text-xs border transition-colors"
                :class="
                  includeSharedSpace
                    ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-400 text-sky-700 dark:text-sky-300 font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                "
              >
                @共享空间
              </button>
            </div>

            <!-- Thinking Dropdown + Send -->
            <div class="flex items-center gap-2 relative">
              <button
                type="button"
                @click="showThinkingMenu = !showThinkingMenu"
                class="px-3 py-1.5 rounded-lg border text-xs font-medium transition-all flex items-center gap-1.5"
                :class="
                  store.reasoningEffort !== 'none'
                    ? 'bg-violet-50 dark:bg-violet-950/60 border-violet-400 dark:border-violet-600 text-violet-700 dark:text-violet-300'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
                "
              >
                <Brain class="w-3.5 h-3.5" />
                <span>Thinking: {{ effortLabel(store.reasoningEffort) }}</span>
                <ChevronDown class="w-3.5 h-3.5 opacity-70" />
              </button>

              <div
                v-if="showThinkingMenu"
                class="absolute right-16 bottom-11 z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5 text-xs"
              >
                <div class="px-2.5 py-1 text-[11px] font-semibold text-slate-400">自主推理 Thinking 强度</div>
                <button
                  v-for="opt in thinkingOptions"
                  :key="opt.value"
                  type="button"
                  @click="selectEffort(opt.value)"
                  class="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between transition-colors"
                  :class="
                    store.reasoningEffort === opt.value
                      ? 'bg-violet-50 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 font-semibold'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                  "
                >
                  <div>
                    <div>{{ opt.label }}</div>
                    <div class="text-[10px] text-slate-400 font-normal">{{ opt.desc }}</div>
                  </div>
                  <span v-if="store.reasoningEffort === opt.value" class="text-violet-600">✓</span>
                </button>
              </div>

              <button
                :disabled="sending || !draft.trim()"
                @click="send"
                class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 disabled:opacity-45 transition-colors flex items-center gap-1.5"
              >
                <Send class="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ==================== ACTIVE CONVERSATION VIEW ==================== -->
    <template v-else>
      <!-- Minimal Context & Memory Status Bar (Only shown once chatting begins) -->
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200 dark:border-slate-800 relative">
        <button
          @click="goSettings('memory')"
          class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors"
          :class="
            store.longTermMemory.enabled
              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          "
        >
          <Database class="w-3.5 h-3.5" />
          <span>
            {{
              store.longTermMemory.enabled
                ? `长期记忆: 有效 ${activeMemories.length} 条`
                : '记忆隔离: 互不干扰'
            }}
          </span>
        </button>

        <!-- Right: Context Budget Meter -->
        <div class="flex items-center gap-2 relative">
          <button
            @click="toggleContextPopover"
            class="flex items-center gap-2 px-2.5 py-1 rounded-lg border bg-white dark:bg-slate-900 text-xs transition-colors"
            :class="
              ctxBudget.status === 'critical'
                ? 'border-rose-400 text-rose-600 dark:text-rose-400'
                : ctxBudget.status === 'warning'
                  ? 'border-amber-400 text-amber-600 dark:text-amber-400'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-500'
            "
          >
            <Gauge class="w-3.5 h-3.5" />
            <span class="font-mono">
              {{ formatTokenCount(calibratedUsedTokens) }} / {{ formatTokenCount(ctxBudget.effectiveInputLimit) }}
            </span>
            <div class="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-300"
                :class="
                  ctxBudget.status === 'critical'
                    ? 'bg-rose-500'
                    : ctxBudget.status === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-indigo-500'
                "
                :style="{ width: `${Math.min(100, ctxBudget.percentDisplay)}%` }"
              />
            </div>
            <span class="font-mono text-[11px]">{{ ctxBudget.percentDisplay }}%</span>
          </button>

          <!-- Context Breakdown Popover -->
          <div
            v-if="showContextPopover"
            class="absolute right-0 top-10 z-30 w-80 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-4 space-y-3 text-xs"
          >
            <div class="flex items-center justify-between">
              <span class="font-semibold text-sm">单槽上下文窗口预算</span>
              <span class="font-mono text-slate-500">{{ formatTokenCount(ctxBudget.totalContextWindow) }}/slot</span>
            </div>

            <div class="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div class="bg-slate-400 h-full" :style="{ width: barPct(ctxBudget.systemTokens) }" />
              <div class="bg-emerald-500 h-full" :style="{ width: barPct(ctxBudget.memoryTokens) }" />
              <div class="bg-purple-500 h-full" :style="{ width: barPct(ctxBudget.compactedSummaryTokens) }" />
              <div class="bg-sky-500 h-full" :style="{ width: barPct(ctxBudget.ragTokens) }" />
              <div class="bg-indigo-500 h-full" :style="{ width: barPct(ctxBudget.historyTokens + ctxBudget.draftTokens) }" />
              <div class="bg-amber-400/70 h-full ml-auto" :style="{ width: barPct(ctxBudget.outputReserveTokens + ctxBudget.thinkingReserveTokens) }" />
            </div>

            <div class="space-y-1.5 text-[11px]">
              <div class="flex justify-between">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-slate-400" />系统提示词</span>
                <span class="font-mono">{{ ctxBudget.systemTokens }} tok</span>
              </div>
              <div class="flex justify-between">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-emerald-500" />已校验长期记忆</span>
                <span class="font-mono">{{ ctxBudget.memoryTokens }} tok</span>
              </div>
              <div class="flex justify-between">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-purple-500" />上下文压缩检查点</span>
                <span class="font-mono">{{ ctxBudget.compactedSummaryTokens }} tok</span>
              </div>
              <div class="flex justify-between">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-sky-500" />已授权引用片段</span>
                <span class="font-mono">{{ ctxBudget.ragTokens }} tok</span>
              </div>
              <div class="flex justify-between">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-indigo-500" />历史对话 + 待发送</span>
                <span class="font-mono">{{ ctxBudget.historyTokens + ctxBudget.draftTokens }} tok</span>
              </div>
              <div class="flex justify-between pt-1 border-t border-slate-100 dark:border-slate-800">
                <span class="flex items-center gap-1.5 text-slate-500"><i class="w-2 h-2 rounded-full bg-amber-400" />输出 + Thinking 预留</span>
                <span class="font-mono">{{ ctxBudget.outputReserveTokens }} + {{ ctxBudget.thinkingReserveTokens }} tok</span>
              </div>
              <div v-if="exactServerTokens !== null" class="flex justify-between text-sky-600 dark:text-sky-400 pt-1">
                <span>服务端精确计数</span>
                <span class="font-mono">{{ exactServerTokens }} tok ({{ exactMethod }})</span>
              </div>
            </div>

            <div class="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <span class="text-[11px] text-slate-500">
                自动压缩阈值：{{ Math.round(store.contextPolicy.autoCompactThreshold * 100) }}%
              </span>
              <button
                :disabled="compacting"
                @click="runCompaction(false)"
                class="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50 flex items-center gap-1"
              >
                <Minimize2 class="w-3 h-3" />
                <span>{{ compacting ? '压缩中...' : '立即压缩上下文' }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Messages Feed -->
      <div ref="scrollBox" class="flex-1 overflow-y-auto subtle-scroll space-y-5 pr-1 pb-4">
        <div v-for="(m, idx) in activeMessages" :key="m.id">
          <!-- Compaction Banner -->
          <div v-if="m.role === 'compaction' && m.compactionMeta" class="my-2">
            <details class="rounded-xl border border-purple-200 dark:border-purple-800/80 bg-purple-50/60 dark:bg-purple-950/30 text-xs overflow-hidden">
              <summary class="px-3.5 py-2 cursor-pointer flex items-center justify-between text-purple-700 dark:text-purple-300 font-medium select-none">
                <span class="flex items-center gap-1.5">
                  <Minimize2 class="w-3.5 h-3.5" />
                  <span>
                    上下文已压缩：归档 {{ m.compactionMeta.compactedCount }} 条早期消息，节省 {{ m.compactionMeta.savedTokens }} tokens
                  </span>
                </span>
                <span class="text-[11px] opacity-80">查看检查点摘要</span>
              </summary>
              <div class="px-3.5 py-2.5 border-t border-purple-200/70 dark:border-purple-800/60 whitespace-pre-wrap text-slate-700 dark:text-slate-300 leading-relaxed">
                {{ m.compactionMeta.summary }}
              </div>
            </details>
          </div>

          <!-- User -->
          <div v-else-if="m.role === 'user'" class="flex justify-end">
            <div class="max-w-[82%] px-4 py-2.5 rounded-2xl rounded-tr-sm bg-indigo-600 text-white text-sm leading-relaxed shadow-sm">
              {{ m.text }}
            </div>
          </div>

          <!-- Assistant -->
          <div v-else class="flex items-start gap-3">
            <div class="w-7 h-7 rounded-lg bg-indigo-600/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">
              w
            </div>
            <div class="flex-1 min-w-0 space-y-2">
              <!-- Collapsible Thinking -->
              <details
                v-if="m.thinking"
                class="rounded-xl border border-violet-200 dark:border-violet-800/70 bg-violet-50/50 dark:bg-violet-950/25 text-xs overflow-hidden"
              >
                <summary class="px-3.5 py-2 cursor-pointer font-medium text-violet-700 dark:text-violet-300 flex items-center justify-between select-none">
                  <span class="flex items-center gap-1.5">
                    <Brain class="w-3.5 h-3.5" />
                    <span>自主推理过程 (Thinking)</span>
                  </span>
                  <span class="text-[11px] opacity-80">展开/收起</span>
                </summary>
                <div class="px-3.5 pb-2.5 pt-1.5 border-t border-violet-200/60 dark:border-violet-800/50 whitespace-pre-wrap text-slate-600 dark:text-slate-300 leading-relaxed font-mono text-[11px]">
                  {{ m.thinking }}
                </div>
              </details>

              <!-- Retrieval Steps -->
              <details
                v-if="m.steps?.length"
                class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs overflow-hidden"
              >
                <summary class="px-3.5 py-2 cursor-pointer font-medium text-slate-500 flex items-center justify-between select-none">
                  <span>✓ 已完成 {{ m.steps.length }} 步权限校验与知识检索</span>
                  <span class="text-indigo-600 dark:text-indigo-400">查看链路</span>
                </summary>
                <div class="px-3.5 pb-2.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div v-for="(s, si) in m.steps" :key="si" class="flex items-start gap-2">
                    <span class="text-emerald-500">●</span>
                    <div>
                      <span class="font-medium text-slate-800 dark:text-slate-200">{{ s.label }}：</span>
                      <span class="text-slate-500 dark:text-slate-400">{{ s.detail }}</span>
                    </div>
                  </div>
                </div>
              </details>

              <!-- Answer Body -->
              <div class="p-4 rounded-2xl rounded-tl-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm leading-relaxed shadow-xs">
                <div class="whitespace-pre-wrap text-slate-800 dark:text-slate-100">{{ m.text }}</div>

                <!-- Citations -->
                <div v-if="m.citations?.length" class="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800">
                  <div class="text-xs text-slate-500 mb-2 font-medium">引用来源：</div>
                  <div class="flex flex-wrap gap-2">
                    <button
                      v-for="(c, ci) in m.citations"
                      :key="ci"
                      @click="toggleCitation(`${idx}-${ci}`)"
                      class="px-2.5 py-1 rounded-lg border text-xs transition-colors flex items-center gap-1.5"
                      :class="
                        activeCitation === `${idx}-${ci}`
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                      "
                    >
                      <span class="font-bold">[{{ c.idx }}]</span>
                      <span class="truncate max-w-[190px]">{{ c.title }}</span>
                      <span v-if="c.isCrossDeptShare" class="px-1.5 py-0.2 rounded bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 text-[10px]">
                        跨部门共享
                      </span>
                      <span v-if="c.dlpNotice" class="px-1.5 py-0.2 rounded bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[10px]">
                        DLP
                      </span>
                    </button>
                  </div>

                  <div
                    v-for="(c, ci) in m.citations"
                    :key="`preview-${ci}`"
                    v-show="activeCitation === `${idx}-${ci}`"
                    class="mt-2.5 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-indigo-200 dark:border-indigo-900 text-xs space-y-1.5"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-800 dark:text-slate-200">
                      <span>[{{ c.idx }}] {{ c.title }} ({{ c.page }})</span>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span v-if="c.vectorScore !== undefined" class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          Vec {{ c.vectorScore }} · BM25 {{ c.bm25Score }}{{ c.rerankScore !== undefined ? ` · Rerank ${c.rerankScore}` : '' }}
                        </span>
                        <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300">
                          {{ c.source }}
                        </span>
                        <span v-if="c.dlpNotice" class="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                          🛡 {{ c.dlpNotice }}
                        </span>
                      </div>
                    </div>
                    <p class="text-slate-600 dark:text-slate-400 leading-relaxed">“{{ c.snippet }}”</p>
                  </div>
                </div>

                <!-- Save to Memory -->
                <div v-if="store.longTermMemory.enabled" class="pt-2.5 mt-2.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                  <button
                    @click="saveAnswerToMemory(m)"
                    class="text-[11px] text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center gap-1 transition-colors"
                  >
                    <BookmarkPlus class="w-3.5 h-3.5" />
                    <span>沉淀至个人长期记忆</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-if="sending" class="flex items-center gap-2 text-xs text-slate-500 pl-10">
          <Loader2 class="w-3.5 h-3.5 animate-spin text-indigo-600" />
          <span>正在思考与检索...</span>
        </div>
      </div>

      <!-- Bottom Docked Composer -->
      <div class="pt-2 flex-shrink-0">
        <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-sm focus-within:border-indigo-500 transition-colors space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-for="kb in store.kbs"
                :key="kb.id"
                type="button"
                @click="toggleKb(kb.id)"
                class="px-2 py-0.5 rounded-full text-xs border transition-colors"
                :class="
                  selectedKbIds.includes(kb.id)
                    ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 text-indigo-700 dark:text-indigo-300 font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
                "
              >
                @{{ kb.name }}
              </button>
              <button
                type="button"
                @click="includeSharedSpace = !includeSharedSpace"
                class="px-2 py-0.5 rounded-full text-xs border transition-colors"
                :class="
                  includeSharedSpace
                    ? 'bg-sky-50 dark:bg-sky-950/50 border-sky-400 text-sky-700 dark:text-sky-300 font-medium'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
                "
              >
                @共享空间
              </button>
            </div>
            <span v-if="ctxBudget.status === 'critical'" class="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
              ⚠ 上下文接近上限，发送时自动压缩
            </span>
          </div>

          <textarea
            v-model="draft"
            rows="2"
            placeholder="继续提问..."
            @keydown.enter.exact.prevent="send"
            class="w-full bg-transparent text-sm text-slate-800 dark:text-slate-100 resize-none focus:outline-none placeholder:text-slate-400"
          />

          <!-- Bottom Action Bar -->
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div class="text-[11px] text-slate-400 font-mono flex items-center gap-2">
              <span>+{{ ctxBudget.draftTokens }} tok</span>
              <span v-if="store.activeSession.compactedSummary" class="text-purple-500">· 已含压缩检查点</span>
            </div>

            <div class="flex items-center gap-2 relative">
              <button
                type="button"
                @click="showThinkingMenu = !showThinkingMenu"
                class="px-3 py-1.5 rounded-lg border text-xs font-medium transition-all flex items-center gap-1.5"
                :class="
                  store.reasoningEffort !== 'none'
                    ? 'bg-violet-50 dark:bg-violet-950/60 border-violet-400 dark:border-violet-600 text-violet-700 dark:text-violet-300'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
                "
              >
                <Brain class="w-3.5 h-3.5" />
                <span>Thinking: {{ effortLabel(store.reasoningEffort) }}</span>
                <ChevronDown class="w-3.5 h-3.5 opacity-70" />
              </button>

              <div
                v-if="showThinkingMenu"
                class="absolute right-16 bottom-11 z-40 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5 text-xs"
              >
                <div class="px-2.5 py-1 text-[11px] font-semibold text-slate-400">自主推理 Thinking 强度</div>
                <button
                  v-for="opt in thinkingOptions"
                  :key="opt.value"
                  type="button"
                  @click="selectEffort(opt.value)"
                  class="w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between transition-colors"
                  :class="
                    store.reasoningEffort === opt.value
                      ? 'bg-violet-50 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 font-semibold'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                  "
                >
                  <div>
                    <div>{{ opt.label }}</div>
                    <div class="text-[10px] text-slate-400 font-normal">{{ opt.desc }}</div>
                  </div>
                  <span v-if="store.reasoningEffort === opt.value" class="text-violet-600">✓</span>
                </button>
              </div>

              <button
                :disabled="sending || !draft.trim()"
                @click="send"
                class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 disabled:opacity-45 transition-colors flex items-center gap-1.5"
              >
                <Send class="w-3.5 h-3.5" />
                <span>发送</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import {
  BookmarkPlus,
  Brain,
  ChevronDown,
  Database,
  Gauge,
  Loader2,
  Minimize2,
  Send,
} from 'lucide-vue-next'
import { waiApi, type ReasoningEffort } from '@/api/wai'
import { useWaiStore, type ChatMessage, type SettingsTab } from '@/stores/wai'
import { computeContextBreakdown, formatTokenCount } from '@/utils/contextBudget'

const DEFAULT_SYSTEM_PROMPT =
  '你是 wAi 企业知识库智能助手。请严格基于授权参考资料作答，在结论后标注 [1]、[2] 来源引用；如资料未涉及请诚实说明。'

const store = useWaiStore()
const selectedKbIds = ref<string[]>(store.kbs.map((k) => k.id))
const includeSharedSpace = ref(true)
const draft = ref('')
const sending = ref(false)
const compacting = ref(false)
const activeCitation = ref<string | null>(null)
const showContextPopover = ref(false)
const showThinkingMenu = ref(false)
const exactServerTokens = ref<number | null>(null)
const exactMethod = ref<string>('bpe_calibrated')
const scrollBox = ref<HTMLElement | null>(null)

const greetingText = computed(() => {
  const hour = new Date().getHours()
  const period = hour < 12 ? '上午好' : hour < 18 ? '下午好' : '晚上好'
  const name = store.effectiveUser?.displayName
  return name ? `${period}，${name}` : `${period}`
})

const thinkingOptions: Array<{ value: ReasoningEffort; label: string; desc: string }> = [
  { value: 'none', label: 'none · 关闭推理', desc: '快速直答，0 思考预留' },
  { value: 'auto', label: 'auto · 自动', desc: '由模型按问题复杂度自定' },
  { value: 'minimal', label: 'minimal · 极简', desc: '轻量校验 (~512 tok)' },
  { value: 'low', label: 'low · 低强度', desc: '简短推理 (~1.5K tok)' },
  { value: 'medium', label: 'medium · 中等', desc: '平衡速度与深度 (~4K tok)' },
  { value: 'high', label: 'high · 高强度', desc: '复杂分析推理 (~8K tok)' },
  { value: 'max', label: 'max · 极深', desc: '最大深度推理 (~16K tok)' },
]

const activeMessages = computed(() => store.activeSession?.messages || [])
const activeMemories = computed(() =>
  store.longTermMemory.items.filter((m) => m.effectiveStatus === 'active'),
)
const activeChatInstance = computed(
  () => store.runningLlamaChat || store.llamaInstances.find((i) => i.role === 'chat'),
)

const ctxBudget = computed(() => {
  const sharedMemoryTexts = store.longTermMemory.enabled
    ? activeMemories.value.slice(0, store.longTermMemory.maxInjectItems).map((i) => i.content)
    : []
  const chatOnlyMessages = activeMessages.value.filter((m) => m.role !== 'compaction')

  return computeContextBreakdown({
    totalContextWindow: activeChatInstance.value?.ctxSize || 32768,
    parallelSlots: activeChatInstance.value?.parallelSlots || 4,
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    memoryTexts: sharedMemoryTexts,
    compactedSummary: store.activeSession?.compactedSummary || '',
    messages: chatOnlyMessages,
    draftText: draft.value,
    outputReserveTokens: store.contextPolicy.outputReserveTokens,
    reasoningEffort: store.reasoningEffort,
    autoCompactThreshold: store.contextPolicy.autoCompactThreshold,
  })
})

const calibratedUsedTokens = computed(() =>
  Math.ceil(ctxBudget.value.usedInputTokens * (store.systemStatus.tokenScale || 1)),
)

async function toggleContextPopover() {
  showContextPopover.value = !showContextPopover.value
  if (showContextPopover.value) {
    try {
      const msgs = activeMessages.value
        .filter((m) => m.role !== 'compaction')
        .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text }))
      if (draft.value.trim()) msgs.push({ role: 'user', content: draft.value.trim() })
      const res = await waiApi.countContextTokens({
        messages: [{ role: 'system', content: DEFAULT_SYSTEM_PROMPT }, ...msgs],
      })
      exactServerTokens.value = res.tokens
      exactMethod.value = res.method === 'llama_tokenize' ? 'llama /tokenize' : 'BPE cl100k'
    } catch {
      exactServerTokens.value = null
    }
  }
}

function barPct(tokens: number): string {
  const pct = (tokens / Math.max(1, ctxBudget.value.totalContextWindow)) * 100
  return `${Math.min(100, Math.max(0, pct)).toFixed(2)}%`
}

function effortLabel(effort: ReasoningEffort): string {
  const map: Record<ReasoningEffort, string> = {
    none: 'none (关闭)',
    auto: 'auto',
    minimal: 'minimal',
    low: 'low',
    medium: 'medium',
    high: 'high',
    max: 'max',
  }
  return map[effort] || 'auto'
}

function selectEffort(val: ReasoningEffort) {
  store.setReasoningEffort(val)
  showThinkingMenu.value = false
}

function goSettings(tab: SettingsTab) {
  store.settingsTab = tab
  store.currentView = 'settings'
}

function toggleKb(id: string) {
  if (selectedKbIds.value.includes(id)) {
    selectedKbIds.value = selectedKbIds.value.filter((x) => x !== id)
  } else {
    selectedKbIds.value.push(id)
  }
}

function toggleCitation(key: string) {
  activeCitation.value = activeCitation.value === key ? null : key
}

function saveAnswerToMemory(m: ChatMessage) {
  const summary = m.text.replace(/\s+/g, ' ').trim().slice(0, 140)
  const docIds = Array.from(new Set((m.citations || []).map((c) => c.docId).filter(Boolean) as string[]))
  void store.addMemoryItem({
    content: summary,
    category: 'fact',
    sourceSession: store.activeSession.title,
    sourceDocIds: docIds,
    sourceConfidence: docIds.length > 0 ? 'verified' : 'untracked',
    sensitivity: docIds.length > 0 ? 'normal' : 'sensitive',
  })
}

async function scrollToBottom() {
  await nextTick()
  if (scrollBox.value) {
    scrollBox.value.scrollTop = scrollBox.value.scrollHeight
  }
}

async function runCompaction(isAuto: boolean) {
  if (compacting.value) return
  const session = store.activeSession
  const realMessages = session.messages.filter((m) => m.role !== 'compaction')
  if (realMessages.length <= 2) {
    if (!isAuto) store.showToast('当前历史消息较少，暂无需压缩')
    return
  }

  compacting.value = true
  try {
    const data = await waiApi.compactContext({
      messages: realMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.text,
        thinking: m.thinking,
      })),
      previousSummary: session.compactedSummary,
      keepRecent: store.contextPolicy.keepRecentMessages,
    })

    session.compactedSummary = data.summary
    const keptRecentOriginal = realMessages.slice(-Math.max(2, data.keptMessages.length))

    session.messages = [
      {
        id: `compact-${Date.now()}`,
        role: 'compaction',
        text: data.summary,
        compactionMeta: {
          compactedCount: data.compactedCount,
          tokensBefore: data.tokensBefore,
          tokensAfter: data.tokensAfter,
          savedTokens: data.savedTokens,
          method: data.method,
          summary: data.summary,
        },
      },
      ...keptRecentOriginal,
    ]
    showContextPopover.value = false
    store.showToast(
      isAuto
        ? `上下文超限，已自动压缩节省 ${data.savedTokens} tokens`
        : `上下文压缩完成，节省 ${data.savedTokens} tokens`,
    )
  } catch (err: any) {
    store.showToast(`上下文压缩失败：${err?.message || err}`)
  } finally {
    compacting.value = false
  }
}

async function send() {
  const text = draft.value.trim()
  if (!text || sending.value) return
  showThinkingMenu.value = false

  if (
    activeMessages.value.length > 0 &&
    store.contextPolicy.autoCompactEnabled &&
    ctxBudget.value.usageRatio >= store.contextPolicy.autoCompactThreshold
  ) {
    await runCompaction(true)
  }

  draft.value = ''
  const session = store.activeSession
  if (session.messages.length === 0) {
    session.title = text.slice(0, 22) + (text.length > 22 ? '…' : '')
  }

  session.messages.push({ id: `u-${Date.now()}`, role: 'user', text })
  await scrollToBottom()
  sending.value = true

  const userDept = store.deptName(store.effectiveUser?.primaryDeptId || '')
  const userLevel = `L${store.effectiveUser?.clearanceLevel || 1}`

  try {
    const payloadMessages = session.messages
      .filter((m) => m.role !== 'compaction')
      .slice(-12)
      .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.text }))

    const res = await waiApi.chat({
      instanceId: store.runningLlamaChat?.id,
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      reasoningEffort: store.reasoningEffort,
      contextSummary: session.compactedSummary,
      kbIds: selectedKbIds.value,
      includeSharedSpace: includeSharedSpace.value,
      useRag: true,
      useMemory: store.longTermMemory.enabled,
      messages: payloadMessages,
    })

    session.lastPrefixFingerprint = res.promptPrefixFingerprint || ''
    store.systemStatus.tokenScale = res.tokenScale || store.systemStatus.tokenScale

    const hits = res.citations || []
    session.messages.push({
      id: `a-${Date.now()}`,
      role: 'assistant',
      thinking: res.thinking || undefined,
      meta: {
        model: res.model,
        retrievalEngine: res.retrievalEngine,
        rerankEngine: res.rerankEngine,
        promptPrefixFingerprint: res.promptPrefixFingerprint,
        tokenScale: res.tokenScale,
      },
      steps: [
        {
          label: 'ACL 混合检索',
          detail: `[${userDept} · ${userLevel}] ${res.retrievalEngine}${res.rerankEngine ? ` → Rerank(${res.rerankEngine})` : ''}，命中 ${hits.length} 条授权切片`,
        },
        ...(res.dlpTriggeredCount
          ? [{ label: 'DLP 内容保护', detail: `已对 ${res.dlpTriggeredCount} 处跨部门受限引用执行脱敏/披露上限保护` }]
          : []),
        {
          label: '长期记忆校验',
          detail: store.longTermMemory.enabled
            ? `已实时校验来源权限并注入 ${res.injectedMemoryCount} 条有效记忆`
            : '长期记忆已关闭（会话严格隔离）',
        },
      ],
      text: res.reply || '(返回为空)',
      citations: hits.map((h, i) => ({
        idx: i + 1,
        docId: h.docId,
        title: h.docName,
        source: h.sourceLabel,
        page: h.page,
        snippet: h.snippet,
        vectorScore: h.vectorScore,
        bm25Score: h.bm25Score,
        rerankScore: h.rerankScore,
        isCrossDeptShare: h.isCrossDeptShare,
        dlpNotice: h.dlpNotice,
      })),
    })

    if (
      store.contextPolicy.autoCompactEnabled &&
      ctxBudget.value.usageRatio >= store.contextPolicy.autoCompactThreshold
    ) {
      await runCompaction(true)
    }
  } catch (err: any) {
    session.messages.push({
      id: `err-${Date.now()}`,
      role: 'assistant',
      text: `检索或推理失败：${err?.message || err}`,
    })
  } finally {
    sending.value = false
    await scrollToBottom()
  }
}
</script>
