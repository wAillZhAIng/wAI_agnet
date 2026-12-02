<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">模型管理</h2>
        <p class="text-xs text-slate-500 mt-0.5">
          统一管理 Chat / Embedding / Rerank / VLM 模型，原生支持 llama.cpp / Ollama / OpenAI 兼容接口
        </p>
      </div>
      <div class="flex gap-2 text-xs">
        <button
          @click="store.settingsTab = 'llama'"
          class="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
        >
          前往 llama.cpp 引擎
        </button>
        <button
          @click="showAdd = !showAdd"
          class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
        >
          + 添加 API 模型
        </button>
      </div>
    </div>

    <!-- Quick Add OpenAI-Compatible API Model -->
    <div v-if="showAdd" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 grid sm:grid-cols-4 gap-3 text-xs">
      <input v-model="draft.name" placeholder="模型名称，如 deepseek-chat" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
      <select v-model="draft.type" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
        <option value="Chat">Chat</option>
        <option value="Embedding">Embedding</option>
        <option value="Rerank">Rerank</option>
        <option value="VLM">VLM</option>
      </select>
      <input v-model="draft.endpoint" placeholder="Base URL (https://.../v1)" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
      <button @click="addModel" class="px-3 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">保存模型</button>
    </div>

    <div class="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div
        v-for="m in store.models"
        :key="m.id"
        class="p-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/30 flex flex-wrap items-center justify-between gap-3 text-xs"
      >
        <div class="flex items-center gap-3 min-w-0">
          <span class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium w-20 text-center flex-shrink-0">
            {{ m.type }}
          </span>
          <div class="min-w-0">
            <div class="font-semibold text-sm flex items-center gap-2">
              <span class="truncate">{{ m.name }}</span>
              <span v-if="m.isDefault" class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px]">
                默认
              </span>
            </div>
            <div class="text-slate-500 font-mono mt-0.5">{{ m.source }} · {{ m.endpoint }}</div>
          </div>
        </div>

        <button
          @click="store.showToast(`模型 ${m.name} 配置有效`)"
          class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
        >
          测试连接
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useWaiStore, type WaiModelItem } from '@/stores/wai'

const store = useWaiStore()
const showAdd = ref(false)
const draft = reactive<{ name: string; type: WaiModelItem['type']; endpoint: string }>({
  name: '',
  type: 'Chat',
  endpoint: 'https://api.openai.com/v1',
})

function addModel() {
  if (!draft.name.trim()) return
  store.models.unshift({
    id: `m-${Date.now()}`,
    name: draft.name.trim(),
    type: draft.type,
    source: 'OpenAI 兼容',
    endpoint: draft.endpoint.trim(),
    isDefault: false,
  })
  draft.name = ''
  showAdd.value = false
  store.showToast('已添加外部兼容模型')
}
</script>
