<template>
  <div class="space-y-4 text-xs">
    <!-- 1. Circuit Breaker Live Dashboard -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-semibold">三态故障熔断器 (Circuit Breakers)</h2>
          <p class="text-slate-500 mt-0.5">
            保护 Embedding、Rerank、Chat 推理与云端连接器调用，连续故障自动触发 OPEN 熔断并在冷却期后 HALF_OPEN 探测恢复
          </p>
        </div>
        <button
          @click="refresh"
          :disabled="loading"
          class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 flex items-center gap-1.5"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin': loading }" />
          <span>刷新状态</span>
        </button>
      </div>

      <div v-if="store.breakers.length" class="grid sm:grid-cols-3 gap-3">
        <div
          v-for="b in store.breakers"
          :key="b.service"
          class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono font-semibold truncate">{{ b.service }}</span>
            <span class="px-2 py-0.5 rounded-full border font-mono text-[10px]" :class="breakerClass(b.state)">
              {{ b.state }}
            </span>
          </div>
          <div class="text-slate-500 font-mono text-[11px] flex justify-between">
            <span>失败 {{ b.failures }}/{{ b.failureThreshold }}</span>
            <span>调用 {{ b.totalCalls }} · 拒绝 {{ b.totalRejected }}</span>
          </div>
        </div>
      </div>
      <div v-else class="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-slate-400">
        当前所有上游服务均未触发熔断（按需惰性注册，首次发起 Embedding / Rerank / Chat / 云端同步调用后显示）
      </div>
    </div>

    <!-- 2. Persistent SQL Async Job Queue -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-semibold">持久化异步任务队列 (SQL Worker Pool)</h2>
          <p class="text-slate-500 mt-0.5">
            支持幂等键去重 (idempotency_key)、3 并发 Worker 消费、指数退避重试与死信队列 (dead)，服务重启后自动恢复未完成任务
          </p>
        </div>
        <div class="flex items-center gap-2 font-mono text-[11px]">
          <span class="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300">
            队列 {{ store.systemStatus.jobSummary.queued }}
          </span>
          <span class="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300">
            执行中 {{ store.systemStatus.jobSummary.running }}
          </span>
          <span class="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
            已完成 {{ store.systemStatus.jobSummary.completed }}
          </span>
          <span class="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300">
            死信 {{ store.systemStatus.jobSummary.dead }}
          </span>
        </div>
      </div>

      <div class="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-slate-100 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-slate-800/40">
              <th class="py-2.5 px-3.5 font-medium">任务 ID / 类型</th>
              <th class="py-2.5 px-3.5 font-medium">状态与进度</th>
              <th class="py-2.5 px-3.5 font-medium">重试 / 幂等键</th>
              <th class="py-2.5 px-3.5 font-medium">结果 / 错误</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
            <tr v-for="j in store.jobs" :key="j.id" class="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
              <td class="py-2.5 px-3.5">
                <div class="font-mono font-semibold">{{ j.type }}</div>
                <div class="font-mono text-[10px] text-slate-400">{{ j.id }} · by {{ j.createdBy }}</div>
              </td>
              <td class="py-2.5 px-3.5">
                <div class="flex items-center gap-2">
                  <span class="px-2 py-0.5 rounded-full border text-[10px] font-mono" :class="jobBadge(j.status)">
                    {{ j.status }}
                  </span>
                  <span class="font-mono text-[11px]">{{ j.progress }}%</span>
                </div>
              </td>
              <td class="py-2.5 px-3.5 font-mono text-[11px] text-slate-500">
                <div>{{ j.attempts }}/{{ j.maxAttempts }} 次</div>
                <div class="truncate max-w-[180px] text-[10px] text-slate-400" :title="j.idempotencyKey">
                  {{ j.idempotencyKey }}
                </div>
              </td>
              <td class="py-2.5 px-3.5 text-[11px]">
                <div v-if="j.error" class="text-rose-600 dark:text-rose-400 break-all">{{ j.error }}</div>
                <div v-else-if="j.result" class="font-mono text-emerald-700 dark:text-emerald-300 truncate max-w-[260px]" :title="JSON.stringify(j.result)">
                  {{ JSON.stringify(j.result) }}
                </div>
                <span v-else class="text-slate-400">—</span>
              </td>
            </tr>
            <tr v-if="!store.jobs.length">
              <td colspan="4" class="py-8 text-center text-slate-400">暂无异步任务记录，导入文档或执行云端同步后自动显示</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RefreshCw } from 'lucide-vue-next'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const loading = ref(false)

function breakerClass(state: string) {
  if (state === 'CLOSED') return 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  if (state === 'HALF_OPEN') return 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  return 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
}

function jobBadge(status: string) {
  if (status === 'completed') return 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  if (status === 'running') return 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  if (status === 'queued') return 'bg-sky-50 dark:bg-sky-950 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
  return 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
}

async function refresh() {
  loading.value = true
  try {
    await store.refreshJobsAndHealth()
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void refresh()
})
</script>
