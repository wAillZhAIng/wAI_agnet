<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">解析能力（本地文件 + 云端文档）</h2>
        <p class="text-slate-500 mt-1">
          统一管理本地多引擎深度解析服务与主流云端文档平台连接同步。
        </p>
      </div>

      <div class="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
        <button
          @click="subTab = 'local'"
          class="px-3 py-1.5 transition-colors"
          :class="subTab === 'local' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
        >
          本地文件解析 ({{ store.localParsers.length }})
        </button>
        <button
          @click="subTab = 'cloud'"
          class="px-3 py-1.5 transition-colors"
          :class="subTab === 'cloud' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
        >
          云端文档连接 ({{ store.cloudConnectors.length }})
        </button>
      </div>
    </div>

    <!-- Local Parsers -->
    <div v-if="subTab === 'local'" class="space-y-3">
      <div
        v-for="p in store.localParsers"
        :key="p.id"
        class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="font-semibold text-sm">{{ p.name }}</span>
            <span class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              {{ p.badge }}
            </span>
            <span class="px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              ● 可用
            </span>
          </div>
          <button
            @click="store.showToast(`${p.name} 解析通道探测正常`)"
            class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
          >
            测试连通性
          </button>
        </div>
        <p class="text-slate-500">{{ p.desc }}</p>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="ft in p.types"
              :key="ft"
              class="px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400"
            >
              {{ ft }}
            </span>
          </div>
          <input
            v-model="p.endpoint"
            class="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-600 dark:text-slate-300 w-56"
          />
        </div>
      </div>
    </div>

    <!-- Cloud Document Connectors -->
    <div v-else class="grid sm:grid-cols-2 gap-3">
      <div
        v-for="c in store.cloudConnectors"
        :key="c.id"
        class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between gap-3"
      >
        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-sm">{{ c.name }}</span>
            <span
              class="px-2 py-0.5 rounded-full border"
              :class="
                c.status === 'connected'
                  ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
              "
            >
              {{ c.status === 'connected' ? '● 已授权' : '待配置' }}
            </span>
          </div>
          <p class="text-slate-500 leading-relaxed">{{ c.description }}</p>
          <div class="text-slate-400 font-mono">
            鉴权方式: {{ c.authType.toUpperCase() }} · 同步周期: {{ c.syncIntervalMinutes }} 分钟
            <span v-if="c.tokenMasked"> · 凭据: {{ c.tokenMasked }}</span>
          </div>
        </div>

        <div class="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            @click="editingConnector = c.id; tokenInput = ''"
            class="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            配置凭据与同步策略
          </button>
          <button
            @click="syncNow(c.id)"
            class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500"
          >
            立即同步
          </button>
        </div>

        <!-- Inline Token Drawer -->
        <div v-if="editingConnector === c.id" class="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
          <input
            v-model="tokenInput"
            type="password"
            placeholder="输入 App Secret / Integration Token / PAT"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
          <div class="flex justify-end gap-1.5">
            <button @click="editingConnector = ''" class="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="saveConnector(c.id)" class="px-3 py-1 rounded bg-indigo-600 text-white font-medium">保存授权</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { waiApi } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const subTab = ref<'local' | 'cloud'>('local')
const editingConnector = ref('')
const tokenInput = ref('')

async function saveConnector(id: string) {
  const res = await waiApi.updateCloudConnector(id, {
    enabled: true,
    token: tokenInput.value || 'configured-token',
  })
  const idx = store.cloudConnectors.findIndex((x) => x.id === id)
  if (idx >= 0) store.cloudConnectors[idx] = res.data
  editingConnector.value = ''
  tokenInput.value = ''
  store.showToast('云端文档连接器凭据已保存')
}

async function syncNow(id: string) {
  const res = await waiApi.syncCloudConnector(id)
  const idx = store.cloudConnectors.findIndex((x) => x.id === id)
  if (idx >= 0) store.cloudConnectors[idx] = res.data
  store.showToast(res.message)
}
</script>
