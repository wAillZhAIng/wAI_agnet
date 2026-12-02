<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
    <div>
      <h2 class="text-base font-semibold">常规设置与持久化引擎</h2>
      <p class="text-slate-500 mt-0.5">配置工作台名称、外观主题，并查看当前关系型数据库与安全治理状态</p>
    </div>

    <div class="space-y-3">
      <div class="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">界面品牌名称</div>
          <div class="text-slate-500 mt-0.5">显示在左侧 Logo 与浏览器标题栏</div>
        </div>
        <input
          v-model="brandName"
          :disabled="!store.isSuperAdmin"
          class="w-44 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold disabled:opacity-60"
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

      <!-- Standalone Relational Database Engine Card -->
      <div class="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-semibold">独立关系型持久化数据库</div>
            <div class="text-slate-500 mt-0.5">
              全量账号、部门 ACL、向量切片、SQL 持久化 DLP 计数、异步任务队列与审计日志均已落地事务型数据库
            </div>
          </div>
          <span class="px-2.5 py-0.5 rounded-full border bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800 font-mono">
            ● {{ store.systemStatus.dbLabel }}
          </span>
        </div>

        <div class="grid sm:grid-cols-3 gap-2.5 pt-1 text-[11px]">
          <div class="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
            <div class="text-slate-400">默认鉴权策略</div>
            <div class="font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">Default-Deny 全局拦截</div>
          </div>
          <div class="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
            <div class="text-slate-400">Tokenizer 在线校准系数</div>
            <div class="font-mono font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">×{{ store.systemStatus.tokenScale }}</div>
          </div>
          <div class="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80">
            <div class="text-slate-400">切换至 PostgreSQL 集群</div>
            <div class="font-mono text-slate-600 dark:text-slate-300 mt-0.5">配置 env DATABASE_URL</div>
          </div>
        </div>
      </div>
    </div>

    <div v-if="store.isSuperAdmin" class="flex justify-end">
      <button
        @click="save"
        class="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
      >
        保存常规配置
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const brandName = ref(store.generalConfig.brandName)

watch(
  () => store.generalConfig.brandName,
  (v) => {
    brandName.value = v
  },
)

async function save() {
  await store.saveGeneralConfig({ brandName: brandName.value })
  await store.refreshAll()
}
</script>
