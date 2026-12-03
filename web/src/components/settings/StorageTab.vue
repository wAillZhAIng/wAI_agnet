<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1">
        <h2 class="text-base font-semibold">存储能力</h2>
        <p class="text-slate-500 mt-0.5 leading-relaxed">
          管理本地上传文件与附件的持久化存储后端；支持编辑与删除非默认配置（不破坏已落盘文件）。
        </p>
      </div>
      <button
        v-if="store.isSuperAdmin"
        @click="showAdd = !showAdd"
        class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 whitespace-nowrap flex-shrink-0"
      >
        + 添加存储后端
      </button>
    </div>

    <div v-if="showAdd && store.isSuperAdmin" class="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <input v-model="draft.name" placeholder="名称，如 生产 S3 桶" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 min-w-0" />
      <select v-model="draft.provider" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 min-w-0">
        <option value="LOCAL">LOCAL (本地磁盘)</option>
        <option value="MINIO">MINIO</option>
        <option value="S3">Amazon S3</option>
        <option value="OSS">阿里云 OSS</option>
        <option value="COS">腾讯云 COS</option>
      </select>
      <input v-model="draft.meta" placeholder="Endpoint / Bucket 或路径" class="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono min-w-0" />
      <button @click="addStorage" class="px-3 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 whitespace-nowrap">保存</button>
    </div>

    <div class="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
      <div
        v-for="s in store.storages"
        :key="s.id"
        class="p-4 rounded-xl border bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between gap-3"
        :class="s.isDefault ? 'border-indigo-500 ring-1 ring-indigo-500' : 'border-slate-200 dark:border-slate-800'"
      >
        <!-- Inline Edit Mode -->
        <div v-if="editingId === s.id" class="space-y-2">
          <input
            v-model="editForm.name"
            placeholder="存储名称"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          />
          <select
            v-model="editForm.provider"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
          >
            <option value="LOCAL">LOCAL (本地磁盘)</option>
            <option value="MINIO">MINIO</option>
            <option value="S3">Amazon S3</option>
            <option value="OSS">阿里云 OSS</option>
            <option value="COS">腾讯云 COS</option>
          </select>
          <input
            v-model="editForm.meta"
            placeholder="Endpoint / Bucket 或路径"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
          />
          <div class="flex justify-end gap-1.5 pt-1">
            <button @click="editingId = ''" class="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="saveEdit(s.id)" class="px-3 py-1 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-500">保存</button>
          </div>
        </div>

        <!-- Display Mode -->
        <div v-else class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-semibold text-sm truncate">{{ s.name }}</span>
            <span v-if="s.isDefault" class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 flex-shrink-0">
              默认
            </span>
          </div>
          <div class="font-mono text-slate-500">{{ s.provider }}</div>
          <div class="text-slate-500 truncate" :title="s.meta">{{ s.meta }}</div>
        </div>

        <!-- Inline Two-Step Delete Confirmation -->
        <div
          v-if="confirmDeleteId === s.id"
          class="pt-2 border-t border-rose-200 dark:border-rose-900/60 space-y-2"
        >
          <div class="text-[11px] text-rose-600 dark:text-rose-400">
            确认移除配置「{{ s.name }}」？（仅删配置记录，不删物理文件）
          </div>
          <div class="flex justify-end gap-1.5">
            <button @click="confirmDeleteId = ''" class="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="confirmDelete(s.id)" class="px-2.5 py-1 rounded bg-rose-600 text-white font-medium hover:bg-rose-500">确认删除</button>
          </div>
        </div>

        <!-- Standard Action Footer -->
        <div v-else class="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
          <span class="text-slate-400 font-mono truncate">{{ s.id }}</span>
          <div class="flex items-center gap-2.5 flex-shrink-0 whitespace-nowrap">
            <button
              v-if="store.isSuperAdmin && editingId !== s.id"
              @click="startEdit(s)"
              class="text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 whitespace-nowrap"
            >
              编辑
            </button>
            <button
              v-if="!s.isDefault && store.isSuperAdmin"
              @click="setDefault(s.id)"
              class="text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
            >
              设为默认
            </button>
            <button
              v-if="!s.isDefault && store.storages.length > 1 && store.isSuperAdmin"
              @click="confirmDeleteId = s.id; editingId = ''"
              class="text-slate-400 hover:text-rose-600 whitespace-nowrap"
            >
              删除
            </button>
            <span v-if="s.isDefault" class="text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap">当前使用中</span>
          </div>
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
const editingId = ref('')
const confirmDeleteId = ref('')

const draft = reactive<{ name: string; provider: StorageBackendRecord['provider']; meta: string }>({
  name: '',
  provider: 'MINIO',
  meta: '127.0.0.1:9000 · bucket: wai',
})

const editForm = reactive<{ name: string; provider: StorageBackendRecord['provider']; meta: string }>({
  name: '',
  provider: 'LOCAL',
  meta: '',
})

async function reloadStorages() {
  const list = await waiApi.listStorages()
  store.storages = list.storages
}

function startEdit(s: StorageBackendRecord) {
  confirmDeleteId.value = ''
  editingId.value = s.id
  editForm.name = s.name
  editForm.provider = s.provider
  editForm.meta = s.meta
}

async function saveEdit(id: string) {
  if (!editForm.name.trim()) {
    store.showToast('存储名称不能为空')
    return
  }
  try {
    await waiApi.updateStorage(id, {
      name: editForm.name.trim(),
      provider: editForm.provider,
      meta: editForm.meta.trim() || 'default',
    })
    editingId.value = ''
    await reloadStorages()
    store.showToast('存储后端配置已更新')
  } catch (err: any) {
    store.showToast(err?.message || '更新失败')
  }
}

async function setDefault(id: string) {
  try {
    await waiApi.setDefaultStorage(id)
    confirmDeleteId.value = ''
    await reloadStorages()
    store.showToast('默认存储后端已持久化更新')
  } catch (err: any) {
    store.showToast(err?.message || '切换失败')
  }
}

async function addStorage() {
  if (!draft.name.trim()) {
    store.showToast('请输入存储后端名称')
    return
  }
  try {
    await waiApi.addStorage({
      name: draft.name.trim(),
      provider: draft.provider,
      meta: draft.meta.trim() || 'default',
    })
    await reloadStorages()
    draft.name = ''
    showAdd.value = false
    store.showToast('已新增存储后端')
  } catch (err: any) {
    store.showToast(err?.message || '新增失败')
  }
}

async function confirmDelete(id: string) {
  try {
    await waiApi.deleteStorage(id)
    confirmDeleteId.value = ''
    await reloadStorages()
    store.showToast('已删除该存储后端配置')
  } catch (err: any) {
    store.showToast(err?.message || '删除失败')
  }
}
</script>
