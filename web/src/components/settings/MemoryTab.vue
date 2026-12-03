<template>
  <div class="space-y-4 text-xs">
    <!-- 1. Master Long-Term Memory Toggle + Provenance & Revocation Controls -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
      <div class="flex items-start justify-between gap-4">
        <div class="space-y-1 min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-semibold whitespace-nowrap">长期记忆</h2>
            <span
              class="px-2 py-0.5 rounded-full border text-[11px] whitespace-nowrap"
              :class="
                store.longTermMemory.enabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              "
            >
              {{ store.longTermMemory.enabled ? '● 开启：共享本人已校验记忆' : '○ 关闭：历史信息互不干扰' }}
            </span>
          </div>
          <p class="text-slate-500 leading-relaxed">
            按当前账号隔离；读取注入前自动校验来源文档 ACL 权限，来源撤权时立即停用。
          </p>
        </div>

        <button
          type="button"
          role="switch"
          :aria-checked="store.longTermMemory.enabled"
          @click="toggleMaster"
          class="relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200"
          :class="store.longTermMemory.enabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'"
        >
          <span
            class="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200"
            :class="store.longTermMemory.enabled ? 'translate-x-5' : 'translate-x-0'"
          />
        </button>
      </div>

      <!-- Conservative Policy for Untracked Sensitive Summaries (Requirement #3!) -->
      <div class="grid sm:grid-cols-2 gap-3">
        <label class="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/20 flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <div class="font-semibold text-amber-900 dark:text-amber-200">无可靠来源敏感摘要保守失效（推荐开启）</div>
            <div class="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
              无法可靠追踪来源文档的敏感摘要，按保守 Fail-Closed 策略自动停用，禁止注入对话上下文。
            </div>
          </div>
          <input
            type="checkbox"
            :checked="store.longTermMemory.blockUntrackedSensitive"
            @change="store.saveLongTermMemory({ blockUntrackedSensitive: !store.longTermMemory.blockUntrackedSensitive })"
            class="accent-amber-600 w-4 h-4 mt-0.5"
          />
        </label>

        <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex items-center justify-between gap-3">
          <div>
            <div class="font-medium">单次最多注入有效记忆条数</div>
            <div class="text-slate-500 mt-0.5">仅计入实时校验状态为「有效」的条目</div>
          </div>
          <input
            type="number"
            min="1"
            max="50"
            :value="store.longTermMemory.maxInjectItems"
            @change="onMaxInjectChange"
            class="w-20 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center"
          />
        </div>
      </div>

      <!-- Current Account's Memory Items with Live Revocation Status -->
      <div class="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-semibold">
            当前账号（{{ store.effectiveUser?.displayName }}）记忆列表（有效 {{ activeCount }} / 共 {{ store.longTermMemory.items.length }} 条）
          </span>
        </div>

        <!-- Add Memory with Optional Provenance & Sensitivity -->
        <div class="flex flex-wrap gap-2">
          <select v-model="newCategory" class="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <option value="preference">偏好</option>
            <option value="project">项目</option>
            <option value="fact">事实</option>
            <option value="decision">决策</option>
          </select>
          <select v-model="newSensitivity" class="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <option value="normal">常规记忆</option>
            <option value="sensitive">敏感摘要</option>
          </select>
          <select v-model="newSourceDocId" class="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 max-w-[180px]">
            <option value="">不绑定来源文档</option>
            <option v-for="doc in store.documents" :key="doc.id" :value="doc.id">来源：{{ doc.name }}</option>
          </select>
          <input
            v-model="newContent"
            placeholder="添加一条记忆..."
            @keydown.enter="addNewMemory"
            class="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          />
          <button @click="addNewMemory" class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">
            添加
          </button>
        </div>

        <div class="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div
            v-for="item in store.longTermMemory.items"
            :key="item.id"
            class="px-3.5 py-3 flex items-start justify-between gap-3"
            :class="item.effectiveStatus !== 'active' ? 'bg-rose-50/40 dark:bg-rose-950/15 opacity-80' : 'bg-slate-50/40 dark:bg-slate-800/20'"
          >
            <div class="space-y-1.5 min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px]">
                  {{ categoryLabel(item.category) }}
                </span>
                <span class="px-1.5 py-0.5 rounded border text-[11px]" :class="statusClass(item.effectiveStatus)">
                  {{ statusLabel(item.effectiveStatus) }}
                </span>
                <span v-if="item.sourceDocIds?.length" class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]">
                  来源追踪: {{ item.sourceDocIds.join(', ') }}
                </span>
                <span v-else class="text-[11px] text-slate-400">
                  {{ item.sourceConfidence === 'untracked' ? '来源未追踪' : '个人偏好' }}
                </span>
              </div>
              <div class="text-slate-800 dark:text-slate-200 leading-relaxed">{{ item.content }}</div>
              <div class="text-[11px]" :class="item.effectiveStatus === 'active' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'">
                {{ item.statusReason }}
              </div>
            </div>
            <button @click="store.deleteMemoryItem(item.id)" class="p-1 text-slate-400 hover:text-rose-500 flex-shrink-0">
              <Trash2 class="w-3.5 h-3.5" />
            </button>
          </div>
          <div v-if="!store.longTermMemory.items.length" class="py-6 text-center text-slate-400">
            当前账号暂无长期记忆条目
          </div>
        </div>
      </div>
    </div>

    <!-- 2. Context Auto-Compaction Policy -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 class="text-sm font-semibold">上下文自动压缩策略</h3>
          <p class="text-slate-500 mt-0.5">超过单槽有效输入阈值时自动执行微压缩 + 结构化滚动检查点摘要</p>
        </div>
        <input
          type="checkbox"
          :checked="store.contextPolicy.autoCompactEnabled"
          @change="store.saveContextPolicy({ autoCompactEnabled: !store.contextPolicy.autoCompactEnabled })"
          class="accent-indigo-600 w-4 h-4 cursor-pointer"
        />
      </div>

      <div class="grid sm:grid-cols-3 gap-3">
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-1.5">
          <div class="flex justify-between">
            <span class="text-slate-500">自动压缩阈值</span>
            <span class="font-mono font-semibold text-indigo-600">{{ Math.round(store.contextPolicy.autoCompactThreshold * 100) }}%</span>
          </div>
          <input
            type="range"
            min="50"
            max="95"
            step="5"
            :value="Math.round(store.contextPolicy.autoCompactThreshold * 100)"
            @change="onThresholdChange"
            class="w-full accent-indigo-600"
          />
        </div>
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div class="font-medium">保留最近原话</div>
            <div class="text-slate-500 text-[11px]">压缩后保留条数</div>
          </div>
          <input
            type="number"
            min="2"
            max="12"
            :value="store.contextPolicy.keepRecentMessages"
            @change="onKeepRecentChange"
            class="w-16 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center"
          />
        </div>
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <div class="font-medium">输出预留 Token</div>
            <div class="text-slate-500 text-[11px]">确保回答完整</div>
          </div>
          <input
            type="number"
            min="512"
            max="16384"
            step="512"
            :value="store.contextPolicy.outputReserveTokens"
            @change="onOutputReserveChange"
            class="w-20 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-center"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import type { MemoryItem } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const newCategory = ref<MemoryItem['category']>('fact')
const newSensitivity = ref<'normal' | 'sensitive'>('normal')
const newSourceDocId = ref('')
const newContent = ref('')

const activeCount = computed(() => store.longTermMemory.items.filter((i) => i.effectiveStatus === 'active').length)

function toggleMaster() {
  void store.saveLongTermMemory({ enabled: !store.longTermMemory.enabled })
}

function categoryLabel(cat: MemoryItem['category']) {
  const map: Record<MemoryItem['category'], string> = {
    preference: '偏好',
    project: '项目',
    fact: '事实',
    decision: '决策',
  }
  return map[cat] || '事实'
}

function statusLabel(st: MemoryItem['effectiveStatus']) {
  if (st === 'active') return '✓ 校验有效'
  if (st === 'revoked') return '⚠ 来源已撤权 · 已停用'
  if (st === 'blocked_untracked') return '🔒 无可靠来源 · 保守停用'
  return '⏱ 已过期'
}

function statusClass(st: MemoryItem['effectiveStatus']) {
  if (st === 'active') return 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  if (st === 'revoked') return 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
  return 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
}

function addNewMemory() {
  if (!newContent.value.trim()) return
  const sourceDocIds = newSourceDocId.value ? [newSourceDocId.value] : []
  void store.addMemoryItem({
    content: newContent.value.trim(),
    category: newCategory.value,
    sourceSession: '设置中心',
    sourceDocIds,
    sourceConfidence: sourceDocIds.length ? 'verified' : newSensitivity.value === 'sensitive' ? 'untracked' : 'verified',
    sensitivity: newSensitivity.value,
  })
  newContent.value = ''
}

function onMaxInjectChange(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(v) && v >= 1) void store.saveLongTermMemory({ maxInjectItems: v })
}

function onThresholdChange(e: Event) {
  const pct = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(pct)) void store.saveContextPolicy({ autoCompactThreshold: pct / 100 })
}

function onKeepRecentChange(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(v) && v >= 2) void store.saveContextPolicy({ keepRecentMessages: v })
}

function onOutputReserveChange(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  if (Number.isFinite(v) && v >= 512) void store.saveContextPolicy({ outputReserveTokens: v })
}
</script>
