<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">模型管理</h2>
        <p class="text-xs text-slate-500 mt-0.5">
          统一管理 Chat / Embedding / Rerank / VLM 模型（持久化存储于数据库），原生支持 llama.cpp / Ollama / OpenAI 兼容接口
        </p>
      </div>
      <div class="flex gap-2 text-xs">
        <button
          v-if="store.isSuperAdmin"
          @click="store.settingsTab = 'llama'"
          class="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
        >
          前往 llama.cpp 引擎
        </button>
        <button
          v-if="store.isSuperAdmin"
          @click="showAdd = !showAdd"
          class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
        >
          + 添加 API 模型
        </button>
      </div>
    </div>

    <!-- Quick Add OpenAI-Compatible API Model -->
    <div v-if="showAdd && store.isSuperAdmin" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 grid sm:grid-cols-5 gap-2.5 text-xs">
      <input v-model="draft.name" placeholder="模型名称，如 deepseek-chat" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
      <select v-model="draft.type" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
        <option value="Chat">Chat</option>
        <option value="Embedding">Embedding</option>
        <option value="Rerank">Rerank</option>
        <option value="VLM">VLM</option>
      </select>
      <input v-model="draft.endpoint" placeholder="Base URL (https://.../v1)" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
      <input v-model="draft.apiKey" type="password" placeholder="API Key (可选)" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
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

        <div v-if="store.isSuperAdmin" class="flex items-center gap-2">
          <button
            v-if="!m.isDefault"
            @click="makeDefault(m.id)"
            class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
          >
            设为默认
          </button>
          <button
            @click="removeModel(m.id)"
            class="px-2 py-1 rounded-md text-slate-400 hover:text-rose-500"
          >
            删除
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { waiApi, type ModelConfigRecord } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const showAdd = ref(false)
const draft = reactive<{ name: string; type: ModelConfigRecord['type']; endpoint: string; apiKey: string }>({
  name: '',
  type: 'Chat',
  endpoint: 'https://api.openai.com/v1',
  apiKey: '',
})

async function addModel() {
  if (!draft.name.trim()) return
  try {
    await waiApi.addModel({
      name: draft.name.trim(),
      type: draft.type,
      source: 'OpenAI 兼容',
      endpoint: draft.endpoint.trim(),
      apiKey: draft.apiKey.trim(),
    })
    const list = await waiApi.listModels()
    store.models = list.models
    draft.name = ''
    draft.apiKey = ''
    showAdd.value = false
    store.showToast('模型已持久化保存至数据库')
  } catch (err: any) {
    store.showToast(err?.message || '添加失败')
  }
}

async function makeDefault(id: string) {
  await waiApi.setDefaultModel(id)
  const list = await waiApi.listModels()
  store.models = list.models
  store.showToast('已更新默认模型')
}

async function removeModel(id: string) {
  await waiApi.deleteModel(id)
  const list = await waiApi.listModels()
  store.models = list.models
  store.showToast('已删除模型配置')
}
</script>
