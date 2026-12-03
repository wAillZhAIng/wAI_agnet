<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1">
        <h2 class="text-base font-semibold">统一模型资源注册中心</h2>
        <p class="text-slate-500 mt-0.5 leading-relaxed">
          统一管理主语言模型（Chat / VLM）与检索模型（Embedding / Rerank），所有 API Key 加密持久化存储。
        </p>
      </div>
      <div class="flex items-center gap-2 flex-shrink-0">
        <button
          v-if="store.isSuperAdmin"
          @click="store.settingsTab = 'llama'"
          class="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 whitespace-nowrap"
        >
          前往 llama.cpp 引擎
        </button>
        <button
          @click="showAdd = !showAdd"
          class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 whitespace-nowrap"
        >
          {{ showAdd ? '收起' : '+ 添加模型' }}
        </button>
      </div>
    </div>

    <!-- Add Model Form -->
    <div v-if="showAdd" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-3">
      <div class="grid sm:grid-cols-3 gap-2.5">
        <select v-model="draft.source" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <option value="OpenAI 兼容">OpenAI 兼容 API</option>
          <option value="Ollama">Ollama</option>
          <option value="llama.cpp">llama.cpp</option>
        </select>
        <select v-model="draft.type" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
          <option value="Chat">Chat（主语言模型）</option>
          <option value="VLM">VLM（多模态主语言模型）</option>
          <option v-if="store.isSuperAdmin" value="Embedding">Embedding（向量模型）</option>
          <option v-if="store.isSuperAdmin" value="Rerank">Rerank（重排模型）</option>
        </select>
        <input v-model="draft.name" placeholder="展示名称，如 Qwen3-32B" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
      </div>
      <div class="grid sm:grid-cols-2 gap-2.5">
        <input v-model="draft.endpoint" placeholder="Base URL (如 https://api.openai.com/v1)" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
        <input v-model="draft.apiKey" type="password" placeholder="API Key (本地服务可留空)" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <input
          v-model="draft.modelId"
          list="registry-discovered-models"
          placeholder="Model ID（如 gpt-4o-mini / qwen3:32b）"
          class="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
        />
        <datalist id="registry-discovered-models">
          <option v-for="id in discoveredIds" :key="id" :value="id" />
        </datalist>
        <input
          v-model.number="draft.ctxSize"
          type="number"
          min="4096"
          step="4096"
          placeholder="上下文窗口"
          class="w-32 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
        />
        <button @click="discoverRemote" class="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500">
          自动获取列表
        </button>
        <button @click="addModel" class="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500">
          保存并探测
        </button>
      </div>
    </div>

    <!-- Section 1: Primary Chat / VLM Models -->
    <div class="space-y-2">
      <div class="font-semibold text-slate-700 dark:text-slate-200">主语言模型（Chat / VLM · 智能体可直接绑定）</div>
      <div class="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div
          v-for="m in primaryModels"
          :key="m.id"
          class="p-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 flex flex-wrap items-center justify-between gap-3"
        >
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium">
                {{ m.type }}
              </span>
              <span class="font-semibold text-sm">{{ m.name }}</span>
              <span v-if="m.isDefault" class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px]">
                默认
              </span>
              <span
                class="px-1.5 py-0.5 rounded text-[10px] border"
                :class="
                  m.isExternal
                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                "
              >
                {{ m.isExternal ? '外部云端 · 禁L3/L4' : '本地 / 内网' }}
              </span>
            </div>
            <div class="text-slate-500 font-mono text-[11px]">
              {{ m.source }} · {{ m.modelId }} · {{ m.endpoint }}
              <span v-if="m.apiKeyMasked"> · Key: {{ m.apiKeyMasked }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {{ m.capabilities.verified ? (m.capabilities.online ? '✓ 已实测在线' : '✕ 探测离线') : '未实测' }}
              </span>
              <span v-if="m.capabilities.functionCalling" class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">Function Calling</span>
              <span v-if="m.capabilities.structuredOutput" class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">JSON</span>
              <span v-if="m.capabilities.thinking" class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Thinking</span>
              <span v-if="m.capabilities.vision" class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Vision</span>
              <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{{ Math.round((m.ctxSize || 32768) / 1024) }}K ctx</span>
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              @click="probe(m.id)"
              :disabled="probingId === m.id"
              class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 disabled:opacity-50"
            >
              {{ probingId === m.id ? '探测中...' : '探测能力' }}
            </button>
            <button
              v-if="store.isSuperAdmin && !m.isDefault"
              @click="makeDefault(m.id)"
              class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
            >
              设为默认
            </button>
            <button
              v-if="store.isSuperAdmin"
              @click="removeModel(m.id)"
              class="px-2 py-1 rounded-md text-slate-400 hover:text-rose-500"
            >
              删除
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Section 2: Specialized Embedding & Rerank Models -->
    <div class="space-y-2">
      <div class="font-semibold text-slate-700 dark:text-slate-200">专业检索模型（Embedding / Rerank · 独立角色，不与主语言模型混用）</div>
      <div class="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div
          v-for="m in infraModels"
          :key="m.id"
          class="p-3.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 flex flex-wrap items-center justify-between gap-3"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-medium">
                {{ m.type }}
              </span>
              <span class="font-semibold text-sm">{{ m.name }}</span>
              <span v-if="m.isDefault" class="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px]">默认</span>
            </div>
            <div class="text-slate-500 font-mono text-[11px] mt-0.5">{{ m.source }} · {{ m.modelId }} · {{ m.endpoint }}</div>
          </div>
          <div v-if="store.isSuperAdmin" class="flex items-center gap-2">
            <button
              v-if="!m.isDefault"
              @click="makeDefault(m.id)"
              class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
            >
              设为默认
            </button>
            <button @click="removeModel(m.id)" class="px-2 py-1 rounded-md text-slate-400 hover:text-rose-500">删除</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { waiApi, type ModelConfigRecord } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const showAdd = ref(false)
const probingId = ref('')
const discoveredIds = ref<string[]>([])

const draft = reactive<{
  name: string
  type: ModelConfigRecord['type']
  source: ModelConfigRecord['source']
  endpoint: string
  modelId: string
  apiKey: string
  ctxSize: number
}>({
  name: '',
  type: 'Chat',
  source: 'OpenAI 兼容',
  endpoint: 'https://api.openai.com/v1',
  modelId: '',
  apiKey: '',
  ctxSize: 32768,
})

const primaryModels = computed(() => store.models.filter((m) => m.type === 'Chat' || m.type === 'VLM'))
const infraModels = computed(() => store.models.filter((m) => m.type === 'Embedding' || m.type === 'Rerank'))

async function discoverRemote() {
  if (!draft.endpoint.trim()) return
  try {
    const res = await waiApi.discoverRemoteModels(draft.endpoint.trim(), draft.apiKey.trim())
    discoveredIds.value = res.modelIds || []
    if (discoveredIds.value.length && !draft.modelId) draft.modelId = discoveredIds.value[0]
    store.showToast(`获取到 ${discoveredIds.value.length} 个模型`)
  } catch (err: any) {
    store.showToast(err?.message || '拉取模型列表失败')
  }
}

async function addModel() {
  if (!draft.name.trim() || !draft.endpoint.trim()) return
  try {
    await waiApi.addModel({
      name: draft.name.trim(),
      type: draft.type,
      source: draft.source,
      endpoint: draft.endpoint.trim(),
      modelId: draft.modelId.trim() || draft.name.trim(),
      apiKey: draft.apiKey.trim(),
      ctxSize: draft.ctxSize,
      autoProbe: draft.type === 'Chat' || draft.type === 'VLM',
    })
    const list = await waiApi.listModels()
    store.models = list.models
    draft.name = ''
    draft.modelId = ''
    draft.apiKey = ''
    showAdd.value = false
    store.showToast('模型已保存至统一资源库')
  } catch (err: any) {
    store.showToast(err?.message || '添加失败')
  }
}

async function probe(id: string) {
  probingId.value = id
  try {
    const res = await waiApi.probeModel(id)
    const list = await waiApi.listModels()
    store.models = list.models
    store.showToast(res.capabilities.online ? '实测完成：在线' : `实测离线：${res.capabilities.error || '不可达'}`)
  } catch (err: any) {
    store.showToast(err?.message || '探测失败')
  } finally {
    probingId.value = ''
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
