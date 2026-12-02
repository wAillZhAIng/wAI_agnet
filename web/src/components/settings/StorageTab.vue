<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-base font-semibold">存储能力</h2>
        <p class="text-slate-500 mt-0.5">管理原始本地上传文件、云文档快照与提取图片的持久化存储后端（已持久化至数据库）</p>
      </div>
      <button
        v-if="store.isSuperAdmin"
        @click="showAdd = !showAdd"
        class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
      >
        + 添加存储后端
      </button>
    </div>

    <div v-if="showAdd && store.isSuperAdmin" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 grid sm:grid-cols-4 gap-3">
      <input v-model="draft.name" placeholder="名称，如 生产 S3 桶" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700" />
      <select v-model="draft.provider" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
        <option value="LOCAL">LOCAL (本地磁盘)</option>
        <option value="MINIO">MINIO</option>
        <option value="S3">Amazon S3</option>
        <option value="OSS">阿里云 OSS</option>
        <option value="COS">腾讯云 COS</option>
      </select>
      <input v-model="draft.meta" placeholder="Endpoint / Bucket 或路径" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
      <button @click="addStorage" class="px-3 py-2 rounded-lg bg-indigo-600 text-white font-medium">保存</button>
    </div>

    <div class="grid sm:grid-cols-3 gap-3">
      <div
        v-for="s in store.storages"
        :key="s.id"
        class="p-4 rounded-xl border bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between gap-3"
        :class="s.isDefault ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200 dark:border-slate-800'"
      >
        <div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-sm">{{ s.name }}</span>
            <span v-if="s.isDefault" class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              默认
            </span>
          </div>
          <div class="font-mono text-slate-500">{{ s.provider }}</div>
          <div class="text-slate-500 truncate">{{ s.meta }}</div>
        </div>

        <div class="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
          <span class="text-slate-400 font-mono">{{ s.id }}</span>
          <button
            v-if="!s.isDefault && store.isSuperAdmin"
            @click="setDefault(s.id)"
            class="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            设为默认
          </button>
          <span v-else-if="s.isDefault" class="text-emerald-600 dark:text-emerald-400 font-medium">当前使用中</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { waiApi, type StorageBackendRecord } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const showAdd = ref(false)
const draft = reactive<{ name: string; provider: StorageBackendRecord['provider']; meta: string }>({
  name: '',
  provider: 'MINIO',
  meta: '127.0.0.1:9000 · bucket: wai',
})

async function setDefault(id: string) {
  await waiApi.setDefaultStorage(id)
  const list = await waiApi.listStorages()
  store.storages = list.storages
  store.showToast('默认存储后端已持久化更新')
}

async function addStorage() {
  if (!draft.name.trim()) return
  await waiApi.addStorage({
    name: draft.name.trim(),
    provider: draft.provider,
    meta: draft.meta.trim() || 'default',
  })
  const list = await waiApi.listStorages()
  store.storages = list.storages
  draft.name = ''
  showAdd.value = false
  store.showToast('已新增存储后端')
}
</script>
