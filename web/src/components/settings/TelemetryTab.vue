<template>
  <div class="space-y-5 text-xs">
    <!-- Top Telemetry Summary (Super Admin Only) -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0 flex-1">
          <h2 class="text-base font-semibold">系统监控、性能遥测与检索评测</h2>
          <p class="text-slate-500 mt-0.5 leading-relaxed">
            实时观测 TTFT、推理引擎 Prompt Cache 命中率、数据库索引能力、熔断器与并发治理状态。
          </p>
        </div>
        <button
          @click="loadTelemetry"
          :disabled="loading"
          class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-medium whitespace-nowrap flex-shrink-0"
        >
          {{ loading ? '刷新中...' : '刷新遥测' }}
        </button>
      </div>

      <div v-if="telemetry" class="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
          <div class="text-slate-400">TTFT P50 / P95</div>
          <div class="text-lg font-semibold mt-1 font-mono">
            {{ telemetry.ttft.p50Ms !== null ? `${telemetry.ttft.p50Ms}ms` : '暂无样本' }}
            <span v-if="telemetry.ttft.p95Ms !== null" class="text-xs font-normal text-slate-400">
              / {{ telemetry.ttft.p95Ms }}ms
            </span>
          </div>
          <div class="text-[11px] text-slate-400 mt-0.5">样本数：{{ telemetry.ttft.sampleCount }}</div>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
          <div class="text-slate-400">Prompt Cache 命中率</div>
          <div class="text-lg font-semibold mt-1 font-mono">
            {{ telemetry.promptCache.avgHitRate !== null ? `${(telemetry.promptCache.avgHitRate * 100).toFixed(1)}%` : '未上报' }}
          </div>
          <div class="text-[11px] text-slate-400 mt-0.5">仅统计推理引擎真实回报 ({{ telemetry.promptCache.reportedCount }})</div>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
          <div class="text-slate-400">数据库与检索索引</div>
          <div class="text-sm font-semibold mt-1.5">{{ telemetry.db.label }}</div>
          <div class="text-[11px] text-slate-400 mt-0.5">
            {{ telemetry.db.hasPgVector ? 'pgvector HNSW + GIN' : telemetry.db.hasSqliteFts5 ? 'SQLite FTS5 + 向量' : '基础检索' }}
          </div>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800">
          <div class="text-slate-400">历史冷归档批次</div>
          <div class="text-lg font-semibold mt-1 font-mono">{{ telemetry.archivesCount }}</div>
          <div class="text-[11px] text-slate-400 mt-0.5">近 50 次执行记录</div>
        </div>
      </div>

      <!-- Concurrency Governors & Circuit Breakers -->
      <div v-if="telemetry" class="grid sm:grid-cols-2 gap-3 pt-1">
        <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
          <div class="font-semibold">有界并发队列状态</div>
          <div
            v-for="(val, key) in telemetry.governors"
            :key="key"
            class="flex items-center justify-between text-[11px] py-1 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
          >
            <span class="font-mono">{{ key }}</span>
            <span class="text-slate-500">
              运行 {{ val.active }}/{{ val.maxConcurrent }} · 排队 {{ val.queued }}/{{ val.maxQueueDepth }} · 拒绝 {{ val.rejected }}
            </span>
          </div>
        </div>

        <div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
          <div class="font-semibold">依赖熔断器状态</div>
          <div
            v-for="(val, key) in telemetry.breakers"
            :key="key"
            class="flex items-center justify-between text-[11px] py-1 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
          >
            <span class="font-mono">{{ key }}</span>
            <span
              class="px-2 py-0.5 rounded-full"
              :class="
                val.state === 'CLOSED'
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
              "
            >
              {{ val.state }} (失败 {{ val.failures }})
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- Retrieval Quality Eval & Load Benchmark -->
    <div class="grid md:grid-cols-2 gap-5">
      <!-- Quality Eval -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="font-semibold text-sm">RAG 检索质量评估</div>
          <button
            @click="runEval"
            :disabled="evalLoading"
            class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap flex-shrink-0"
          >
            {{ evalLoading ? '评测中...' : '运行评测' }}
          </button>
        </div>
        <p class="text-slate-500">基于当前已授权文档统计 Recall@K / MRR / NDCG 真实检索召回质量。</p>
        <div v-if="evalResult" class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-1.5 font-mono">
          <div>Recall@{{ evalResult.topK }}: <strong>{{ (evalResult.recallAtK * 100).toFixed(1) }}%</strong></div>
          <div>MRR: <strong>{{ evalResult.mrr.toFixed(3) }}</strong></div>
          <div>NDCG@{{ evalResult.topK }}: <strong>{{ evalResult.ndcgAtK.toFixed(3) }}</strong></div>
          <div>延迟 P50 / P95 / P99: {{ evalResult.latencyP50Ms }}ms / {{ evalResult.latencyP95Ms }}ms / {{ evalResult.latencyP99Ms }}ms</div>
        </div>
      </div>

      <!-- Load Benchmark -->
      <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div class="font-semibold text-sm">RAG 并发性能压测</div>
          <button
            @click="runBench"
            :disabled="benchLoading"
            class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 disabled:opacity-50 whitespace-nowrap flex-shrink-0"
          >
            {{ benchLoading ? '压测中...' : '启动压测 (8×32)' }}
          </button>
        </div>
        <p class="text-slate-500">实测混合检索（全文索引 + 向量 + ACL 硬过滤 + 事务 DLP）并发吞吐与尾延迟。</p>
        <div v-if="benchResult" class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-1.5 font-mono">
          <div>QPS: <strong>{{ benchResult.qps }}</strong> req/s（总耗时 {{ benchResult.totalDurationMs }}ms）</div>
          <div>延迟 P50 / P95 / P99: {{ benchResult.p50Ms }}ms / {{ benchResult.p95Ms }}ms / {{ benchResult.p99Ms }}ms</div>
          <div>异常次数: {{ benchResult.errors }} / {{ benchResult.iterations }}</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { waiApi } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const loading = ref(false)
const telemetry = ref<any>(null)
const evalLoading = ref(false)
const evalResult = ref<any>(null)
const benchLoading = ref(false)
const benchResult = ref<any>(null)

async function loadTelemetry() {
  loading.value = true
  try {
    telemetry.value = await waiApi.getAdminTelemetry()
  } catch (err: any) {
    store.showToast(err?.message || '获取遥测失败')
  } finally {
    loading.value = false
  }
}

async function runEval() {
  evalLoading.value = true
  try {
    const samples = store.documents.slice(0, 6).map((d) => ({
      query: d.name.replace(/\.[^.]+$/, ''),
      expectedDocIds: [d.id],
    }))
    if (!samples.length) {
      store.showToast('暂无已授权文档可供评测')
      return
    }
    const res = await waiApi.runRetrievalEval(samples, 5)
    evalResult.value = res.report
  } catch (err: any) {
    store.showToast(err?.message || '评测失败')
  } finally {
    evalLoading.value = false
  }
}

async function runBench() {
  benchLoading.value = true
  try {
    const queries = store.documents.slice(0, 4).map((d) => d.name.replace(/\.[^.]+$/, ''))
    const res = await waiApi.runLoadBenchmark(queries.length ? queries : ['企业安全规范', '架构设计'], 8, 32)
    benchResult.value = res.report
  } catch (err: any) {
    store.showToast(err?.message || '压测失败')
  } finally {
    benchLoading.value = false
  }
}

onMounted(() => {
  void loadTelemetry()
})
</script>
