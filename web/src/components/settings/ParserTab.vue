<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 text-xs">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">解析能力（本地解析 + 真实云端文档同步）</h2>
        <p class="text-slate-500 mt-1">
          支持本地文档分块与真实云端 API 拉取（GitHub / GitLab / Notion / Confluence / 语雀 / 飞书 / 网页 URL），拉取后自动经异步队列切分、向量化并绑定部门 ACL。
        </p>
      </div>

      <div class="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
        <button
          @click="subTab = 'cloud'"
          class="px-3 py-1.5 transition-colors"
          :class="subTab === 'cloud' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
        >
          云端文档连接 ({{ store.cloudConnectors.length }})
        </button>
        <button
          @click="subTab = 'local'"
          class="px-3 py-1.5 transition-colors"
          :class="subTab === 'local' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
        >
          本地文件解析 ({{ store.localParsers.length }})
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
              ● {{ p.status === 'online' ? '可用' : '离线' }}
            </span>
          </div>
          <button
            v-if="store.isSuperAdmin"
            @click="saveParser(p.id, p.endpoint)"
            class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
          >
            保存地址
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
            :disabled="!store.isSuperAdmin"
            class="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-slate-600 dark:text-slate-300 w-60 disabled:opacity-60"
          />
        </div>
      </div>
    </div>

    <!-- Real Cloud Document Connectors -->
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
                  : c.status === 'error'
                    ? 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500'
              "
            >
              {{ c.status === 'connected' ? `● 已同步 ${c.syncedDocs} 篇` : c.status === 'error' ? '✕ 同步异常' : '待同步' }}
            </span>
          </div>
          <p class="text-slate-500 leading-relaxed">{{ c.description }}</p>
          <div class="text-slate-400 font-mono text-[11px] space-y-0.5">
            <div>
              目标: {{ c.targetRef || '(未填写)' }} · 归属: {{ store.deptName(c.defaultDeptId) }} (L{{ c.defaultSecurityLevel }})
            </div>
            <div v-if="c.tokenMasked">凭据: {{ c.tokenMasked }}</div>
            <div v-if="c.lastSyncAt">上次同步: {{ new Date(c.lastSyncAt).toLocaleString('zh-CN') }}</div>
          </div>
          <div v-if="c.lastError" class="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-[11px]">
            {{ c.lastError }}
          </div>
        </div>

        <div v-if="store.isSuperAdmin" class="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            @click="openEdit(c)"
            class="text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            配置目标、凭据与默认 ACL
          </button>
          <button
            @click="syncNow(c.id)"
            class="px-2.5 py-1 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-500"
          >
            异步拉取同步
          </button>
        </div>

        <!-- Inline Connector Config Drawer -->
        <div v-if="editingId === c.id" class="pt-2.5 border-t border-slate-200 dark:border-slate-700 space-y-2">
          <input
            v-model="editForm.targetRef"
            :placeholder="targetPlaceholder(c.type)"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
          />
          <input
            v-model="editForm.endpoint"
            placeholder="API Base URL（可选，默认官方地址）"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
          />
          <input
            v-if="c.authType !== 'public'"
            v-model="editForm.token"
            type="password"
            placeholder="Access Token / PAT / Integration Secret（留空不改）"
            class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono"
          />
          <div class="grid grid-cols-2 gap-2">
            <select v-model="editForm.defaultDeptId" class="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <option v-for="d in store.departments" :key="d.id" :value="d.id">入库部门：{{ d.name }}</option>
            </select>
            <select v-model.number="editForm.defaultSecurityLevel" class="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              <option :value="1">默认密级：L1 公开</option>
              <option :value="2">默认密级：L2 内部</option>
              <option :value="3">默认密级：L3 受限</option>
              <option :value="4">默认密级：L4 机密</option>
            </select>
          </div>
          <div class="flex justify-end gap-1.5">
            <button @click="editingId = ''" class="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700">取消</button>
            <button @click="saveConnector(c.id)" class="px-3 py-1 rounded bg-indigo-600 text-white font-medium">保存配置</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref } from 'vue'
import { waiApi, type ClearanceLevel, type CloudConnector } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const subTab = ref<'local' | 'cloud'>('cloud')
const editingId = ref('')

const editForm = reactive({
  endpoint: '',
  targetRef: '',
  token: '',
  defaultDeptId: 'dept-rd',
  defaultSecurityLevel: 2 as ClearanceLevel,
})

function targetPlaceholder(type: string) {
  if (type === 'github') return '目标仓库，如 owner/repo'
  if (type === 'gitlab') return 'GitLab 项目 ID 或 group/project'
  if (type === 'confluence') return 'Confluence Space Key，如 ARCH'
  if (type === 'yuque') return '语雀路径，如 group/book'
  if (type === 'feishu') return '飞书文档 document_id'
  if (type === 'web_url') return '完整 URL，如 https://example.com/docs'
  return '目标空间 / 文档标识'
}

function openEdit(c: CloudConnector) {
  editingId.value = c.id
  editForm.endpoint = c.endpoint || ''
  editForm.targetRef = c.targetRef || ''
  editForm.token = ''
  editForm.defaultDeptId = c.defaultDeptId || 'dept-rd'
  editForm.defaultSecurityLevel = c.defaultSecurityLevel || 2
}

async function saveParser(id: string, endpoint: string) {
  await waiApi.updateParser(id, { endpoint })
  store.showToast('解析引擎地址已保存')
}

async function saveConnector(id: string) {
  try {
    const res = await waiApi.updateCloudConnector(id, {
      enabled: true,
      endpoint: editForm.endpoint,
      targetRef: editForm.targetRef,
      defaultDeptId: editForm.defaultDeptId,
      defaultSecurityLevel: editForm.defaultSecurityLevel,
      ...(editForm.token.trim() ? { token: editForm.token.trim() } : {}),
    })
    const idx = store.cloudConnectors.findIndex((x) => x.id === id)
    if (idx >= 0) store.cloudConnectors[idx] = res.connector
    editingId.value = ''
    store.showToast('云端连接器配置已持久化保存')
  } catch (err: any) {
    store.showToast(err?.message || '保存失败')
  }
}

async function syncNow(id: string) {
  try {
    const res = await waiApi.syncCloudConnector(id)
    store.showToast(res.message)
    await store.refreshJobsAndHealth()
    // Poll once shortly after to update connector status & documents
    window.setTimeout(async () => {
      const cc = await waiApi.listCloudConnectors()
      store.cloudConnectors = cc.connectors
      await store.refreshAuthorizedData()
      await store.refreshJobsAndHealth()
    }, 2200)
  } catch (err: any) {
    store.showToast(err?.message || '触发同步失败')
  }
}
</script>
