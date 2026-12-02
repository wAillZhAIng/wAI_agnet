<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-base font-semibold">Ollama 本地引擎</h2>
        <p class="text-slate-500 mt-0.5">保留 Ollama 兼容能力，与 llama.cpp 引擎平台并行共存</p>
      </div>
      <span
        class="px-2.5 py-1 rounded-full border"
        :class="
          store.ollamaStatus.connected
            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            : 'border-slate-200 dark:border-slate-700 text-slate-500'
        "
      >
        {{ store.ollamaStatus.connected ? '● 服务可用' : '○ 未检测到本地 Ollama' }}
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <input
        v-model="ollamaUrl"
        class="flex-1 min-w-[220px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
      />
      <button
        @click="saveAndCheck"
        class="px-3.5 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
      >
        保存并检测
      </button>
    </div>

    <div v-if="store.ollamaStatus.models.length" class="space-y-2 pt-2">
      <div class="font-semibold">已安装 Ollama 模型（{{ store.ollamaStatus.models.length }}）</div>
      <div class="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
        <div
          v-for="m in store.ollamaStatus.models"
          :key="m.name"
          class="px-3.5 py-2.5 flex items-center justify-between"
        >
          <span class="font-mono font-medium">{{ m.name }}</span>
          <span class="text-slate-500 font-mono">{{ m.size ? (m.size / 1024 ** 3).toFixed(2) + ' GB' : '' }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const ollamaUrl = ref(store.generalConfig.ollamaBaseUrl)

async function saveAndCheck() {
  await store.saveGeneralConfig({ ollamaBaseUrl: ollamaUrl.value })
  await store.refreshOllama()
}

onMounted(() => {
  ollamaUrl.value = store.generalConfig.ollamaBaseUrl
  void store.refreshOllama()
})
</script>
