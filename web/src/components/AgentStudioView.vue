<template>
  <div class="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">知识库智能体</h2>
        <p class="text-xs text-slate-500 mt-0.5">专注 Prompt、知识库范围、混合检索、模型选择与执行边界管理</p>
      </div>
      <button
        @click="createAgent"
        class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 flex items-center gap-1.5"
      >
        <Plus class="w-3.5 h-3.5" />
        <span>新建智能体</span>
      </button>
    </div>

    <div class="grid lg:grid-cols-12 gap-5 items-start">
      <!-- Agent List -->
      <div class="lg:col-span-4 space-y-2.5">
        <button
          v-for="ag in store.agents"
          :key="ag.id"
          @click="selectedId = ag.id"
          class="w-full text-left p-4 rounded-xl border bg-white dark:bg-slate-900 transition-all"
          :class="
            ag.id === activeAgent.id
              ? 'border-indigo-500 ring-1 ring-indigo-500'
              : 'border-slate-200 dark:border-slate-800 hover:border-indigo-400/70'
          "
        >
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-sm truncate">{{ ag.name }}</span>
            <span class="px-2 py-0.5 rounded-full text-xs bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              {{ ag.badge }}
            </span>
          </div>
          <p class="text-xs text-slate-500 mt-1.5 leading-relaxed">{{ ag.desc }}</p>
          <div class="mt-2.5 flex flex-wrap gap-1.5 text-xs text-slate-500">
            <span class="px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              {{ ag.model }}
            </span>
            <span class="px-2 py-0.5 rounded bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              {{ ag.kbs.length }} 个知识库
            </span>
          </div>
        </button>
      </div>

      <!-- Agent Editor -->
      <div class="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <input
              v-model="activeAgent.name"
              class="text-sm font-semibold bg-transparent border-b border-transparent focus:border-indigo-500 focus:outline-none"
            />
            <p class="text-slate-500 mt-0.5">业务知识库 Agent 配置</p>
          </div>
          <div class="flex items-center gap-2">
            <button
              @click="store.currentView = 'chat'"
              class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
            >
              前往测试对话
            </button>
            <button
              @click="store.showToast('智能体配置已保存')"
              class="px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
            >
              保存配置
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="font-medium">系统提示词 (System Prompt)</label>
          <textarea
            v-model="activeAgent.prompt"
            rows="3"
            class="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 leading-relaxed focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div class="grid sm:grid-cols-2 gap-4">
          <div class="space-y-1.5">
            <label class="font-medium">推理模型 (Chat)</label>
            <select
              v-model="activeAgent.model"
              class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
            >
              <option v-for="m in chatModelOptions" :key="m" :value="m">{{ m }}</option>
            </select>
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">重排模型 (Rerank)</label>
            <select
              v-model="activeAgent.rerank"
              class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
            >
              <option value="向量与重排节点 (llama.cpp)">向量与重排节点 (llama.cpp)</option>
              <option value="bge-reranker-v2-m3">bge-reranker-v2-m3</option>
              <option value="关闭重排">关闭重排</option>
            </select>
          </div>
        </div>

        <!-- Hybrid Retrieval Controls -->
        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 gap-4">
          <div>
            <div class="flex justify-between mb-1">
              <span class="text-slate-500">混合检索权重（向量 / 关键词）</span>
              <span class="font-mono font-medium">{{ Math.round(activeAgent.hybridWeight * 100) }}% 向量</span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              v-model.number="activeAgent.hybridWeight"
              class="w-full accent-indigo-600"
            />
          </div>
          <div>
            <div class="flex justify-between mb-1">
              <span class="text-slate-500">召回 Top-K 切片数</span>
              <span class="font-mono font-medium">Top {{ activeAgent.topK }}</span>
            </div>
            <input type="range" min="1" max="20" v-model.number="activeAgent.topK" class="w-full accent-indigo-600" />
          </div>
        </div>

        <!-- Layer 2: Business Agent Execution Boundary -->
        <div class="space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="font-medium">该业务智能体的执行权限边界（Layer 2）</span>
            <button @click="goAgentPermissions" class="text-indigo-600 dark:text-indigo-400 hover:underline">
              配置全局 Agent 权限 →
            </button>
          </div>

          <div class="grid sm:grid-cols-3 gap-2.5">
            <label class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex items-start justify-between gap-2 cursor-pointer">
              <div>
                <div class="font-medium">严格引用溯源</div>
                <div class="text-slate-500 mt-0.5">仅依据知识库切片回答</div>
              </div>
              <input type="checkbox" v-model="activeAgent.strictCitation" class="accent-indigo-600 mt-0.5" />
            </label>

            <label class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex items-start justify-between gap-2 cursor-pointer">
              <div>
                <div class="font-medium">允许知识回写</div>
                <div class="text-slate-500 mt-0.5">允许生成 FAQ/摘要写入</div>
              </div>
              <input type="checkbox" v-model="activeAgent.allowKbWrite" class="accent-indigo-600 mt-0.5" />
            </label>

            <label class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 flex items-start justify-between gap-2 cursor-pointer">
              <div>
                <div class="font-medium">允许联网补充</div>
                <div class="text-slate-500 mt-0.5">库内无结果时检索网页</div>
              </div>
              <input type="checkbox" v-model="activeAgent.allowWebSearch" class="accent-indigo-600 mt-0.5" />
            </label>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus } from 'lucide-vue-next'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const selectedId = ref(store.agents[0]?.id || 'ag-1')

const activeAgent = computed(() => store.agents.find((a) => a.id === selectedId.value) || store.agents[0])

const chatModelOptions = computed(() => {
  const fromLlama = store.llamaInstances
    .filter((i) => i.role === 'chat' || i.role === 'vlm')
    .map((i) => `${i.name} (llama.cpp)`)
  const fromModels = store.models.filter((m) => m.type === 'Chat').map((m) => `${m.name} (${m.source})`)
  return Array.from(new Set([activeAgent.value.model, ...fromLlama, ...fromModels]))
})

function goAgentPermissions() {
  store.settingsTab = 'agent-perm'
  store.currentView = 'settings'
}

function createAgent() {
  const id = `ag-${Date.now()}`
  store.agents.push({
    id,
    name: `业务知识助手 #${store.agents.length + 1}`,
    badge: '新建',
    desc: '知识库问答与检索智能体',
    model: chatModelOptions.value[0] || '主推理节点 (llama.cpp)',
    rerank: '向量与重排节点 (llama.cpp)',
    kbs: [store.kbs[0]?.name || '核心产品与架构库'],
    strictCitation: true,
    allowKbWrite: false,
    allowWebSearch: false,
    topK: 6,
    hybridWeight: 0.7,
    prompt: '请基于绑定的知识库精准回答用户问题并标注引用出处。',
  })
  selectedId.value = id
  store.showToast('已新建业务知识库智能体')
}
</script>
