<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
    <div>
      <h2 class="text-base font-semibold">常规与核心服务</h2>
      <p class="text-slate-500 mt-0.5">配置工作台名称、外观主题以及知识库核心检索后端服务地址</p>
    </div>

    <div class="space-y-3">
      <div class="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">界面品牌名称</div>
          <div class="text-slate-500 mt-0.5">显示在左侧 Logo 与浏览器标题栏</div>
        </div>
        <input
          v-model="brandName"
          class="w-44 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold"
        />
      </div>

      <div class="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">界面主题外观</div>
          <div class="text-slate-500 mt-0.5">支持清爽浅色与护眼深色模式</div>
        </div>
        <button
          @click="store.toggleTheme()"
          class="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500"
        >
          当前：{{ store.darkMode ? '深色模式' : '浅色模式' }}（点击切换）
        </button>
      </div>

      <div class="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 space-y-3">
        <div class="flex items-center justify-between">
          <div>
            <div class="font-semibold">知识库核心引擎服务</div>
            <div class="text-slate-500 mt-0.5">配置底层文档索引、混合检索与对象存储 API 服务地址</div>
          </div>
          <span
            class="px-2.5 py-0.5 rounded-full border"
            :class="
              store.systemStatus.weknora.connected
                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
            "
          >
            {{ store.systemStatus.weknora.connected ? `● 已连接 (${store.systemStatus.weknora.latencyMs}ms)` : '○ 未连接' }}
          </span>
        </div>

        <div class="grid sm:grid-cols-2 gap-3">
          <div class="space-y-1">
            <label class="font-medium">核心服务 API 地址</label>
            <input
              v-model="weknoraUrl"
              placeholder="http://127.0.0.1:8080"
              class="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
            />
          </div>
          <div class="space-y-1">
            <label class="font-medium">API Key / Bearer Token（可选）</label>
            <input
              v-model="weknoraKey"
              type="password"
              placeholder="sk-... 或留空"
              class="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
            />
          </div>
        </div>
      </div>
    </div>

    <div class="flex justify-end">
      <button
        @click="save"
        class="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
      >
        保存并刷新连接状态
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const brandName = ref(store.generalConfig.brandName)
const weknoraUrl = ref(store.generalConfig.weknoraApiUrl)
const weknoraKey = ref(store.generalConfig.weknoraApiKey)

watch(
  () => store.generalConfig,
  (cfg) => {
    brandName.value = cfg.brandName
    weknoraUrl.value = cfg.weknoraApiUrl
    weknoraKey.value = cfg.weknoraApiKey
  },
  { deep: true },
)

async function save() {
  await store.saveGeneralConfig({
    brandName: brandName.value,
    weknoraApiUrl: weknoraUrl.value,
    weknoraApiKey: weknoraKey.value,
  })
  await store.refreshAll()
}
</script>
