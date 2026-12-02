<template>
  <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold">Agent 权限</h2>
        <p class="text-xs text-slate-500 mt-1">
          管控「{{ store.agentPermissions.copilotName }}」以你的身份操控业务 Agent、整理知识库与调整配置的授权边界。
        </p>
      </div>
      <button
        @click="store.copilotOpen = true"
        class="px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-medium hover:bg-indigo-100 dark:hover:bg-indigo-900/60"
      >
        打开右侧控制台助手测试 →
      </button>
    </div>

    <div class="p-3.5 rounded-xl border border-indigo-200/80 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 text-xs space-y-1">
      <div class="font-semibold flex items-center gap-1.5 text-indigo-900 dark:text-indigo-200">
        <ShieldCheck class="w-4 h-4 text-indigo-600" />
        <span>安全原则：控制台 Agent 操控业务 Agent 绝不越权</span>
      </div>
      <p class="text-slate-600 dark:text-slate-400 leading-relaxed">
        助手以当前账号角色运行，最大范围不超过你本人的空间角色；下方三级策略与对象开关用于进一步收紧自动执行边界，所有删除类操作始终强制二次审批。
      </p>
    </div>

    <!-- 1. 3-Tier Access Level -->
    <div class="space-y-2.5">
      <div class="text-xs font-semibold">1. 全局操控授权等级</div>
      <div class="grid sm:grid-cols-3 gap-2.5">
        <button
          v-for="lv in levels"
          :key="lv.key"
          :disabled="isAboveCeiling(lv.key)"
          @click="store.setAccessLevel(lv.key)"
          class="text-left p-3.5 rounded-xl border transition-all text-xs"
          :class="[
            store.agentPermissions.accessLevel === lv.key
              ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/40 ring-1 ring-indigo-500'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30',
            isAboveCeiling(lv.key) ? 'opacity-40 cursor-not-allowed' : 'hover:border-indigo-400',
          ]"
        >
          <div class="flex items-center justify-between font-semibold">
            <span>{{ lv.title }}</span>
            <span v-if="store.agentPermissions.accessLevel === lv.key" class="text-indigo-600">✓</span>
          </div>
          <p class="text-slate-500 mt-1.5 leading-relaxed">{{ lv.desc }}</p>
        </button>
      </div>
    </div>

    <!-- 2. Fine-Grained Object Matrix -->
    <div class="space-y-2.5">
      <div class="text-xs font-semibold">2. 允许操控的对象范围</div>
      <div class="grid sm:grid-cols-2 gap-2.5 text-xs">
        <label
          v-for="item in matrixItems"
          :key="item.key"
          class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex items-start justify-between gap-3 cursor-pointer hover:border-indigo-400/60"
        >
          <div>
            <div class="font-medium">{{ item.title }}</div>
            <div class="text-slate-500 mt-0.5">{{ item.desc }}</div>
          </div>
          <input
            type="checkbox"
            :checked="store.agentPermissions.objectPermissions[item.key]"
            @change="toggleObjectPerm(item.key)"
            class="accent-indigo-600 mt-0.5 w-4 h-4"
          />
        </label>
      </div>
    </div>

    <!-- 3. Copilot Name & Workspace Ceiling -->
    <div class="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">3. 空间最高权限上限（管理员护栏）</div>
          <div class="text-slate-500 mt-0.5">设为「只读上限」时，控制台助手将无法在本空间执行任何修改动作。</div>
        </div>
        <div class="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
          <button
            v-for="c in ceilingOptions"
            :key="c.key"
            @click="store.saveAgentPermissions({ workspaceCeiling: c.key })"
            class="px-3 py-1.5 transition-colors"
            :class="
              store.agentPermissions.workspaceCeiling === c.key
                ? 'bg-indigo-600 text-white font-medium'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            "
          >
            {{ c.label }}
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="font-semibold">控制台助手名称</div>
          <div class="text-slate-500 mt-0.5">同步展示于左侧入口与右侧助手面板</div>
        </div>
        <div class="flex items-center gap-2">
          <input
            v-model="copilotNameDraft"
            maxlength="24"
            class="w-48 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:border-indigo-500"
          />
          <button
            @click="store.saveAgentPermissions({ copilotName: copilotNameDraft })"
            class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
          >
            保存名称
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { ShieldCheck } from 'lucide-vue-next'
import type { AgentAccessLevel, AgentPermissionConfig } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const copilotNameDraft = ref(store.agentPermissions.copilotName)
watch(
  () => store.agentPermissions.copilotName,
  (v) => {
    copilotNameDraft.value = v
  },
)

const order: Record<AgentAccessLevel, number> = { read_only: 0, confirm: 1, auto_write: 2 }

const levels: Array<{ key: AgentAccessLevel; title: string; desc: string }> = [
  { key: 'read_only', title: '只读观察', desc: '仅可读取当前页面、诊断知识库与业务 Agent 配置，禁止任何修改。' },
  { key: 'confirm', title: '修改前确认（推荐）', desc: '涉及创建/修改 Agent、写入文档或更改配置前，先弹出审批卡片等你放行。' },
  { key: 'auto_write', title: '自动执行（删除强确认）', desc: '可恢复的编辑直接生效；删除文档、知识库或 Agent 始终强制审批。' },
]

const ceilingOptions: Array<{ key: AgentAccessLevel; label: string }> = [
  { key: 'read_only', label: '只读上限' },
  { key: 'confirm', label: '确认上限' },
  { key: 'auto_write', label: '允许自动执行' },
]

const matrixItems: Array<{
  key: keyof AgentPermissionConfig['objectPermissions']
  title: string
  desc: string
}> = [
  { key: 'manageAgents', title: '操控业务 Agent', desc: '允许创建、修改 Prompt、切换绑定知识库与检索策略' },
  { key: 'editKnowledge', title: '知识库整理与写入', desc: '允许自动归纳摘要、生成 FAQ 与调整文档分类' },
  { key: 'syncCloudDocs', title: '触发云端文档同步', desc: '允许按需发起飞书/Notion/语雀增量拉取' },
  { key: 'modifyModels', title: '修改模型与 llama.cpp 参数', desc: '允许切换默认模型或调整推理节点参数' },
]

function isAboveCeiling(level: AgentAccessLevel) {
  return order[level] > order[store.agentPermissions.workspaceCeiling]
}

function toggleObjectPerm(key: keyof AgentPermissionConfig['objectPermissions']) {
  const next = {
    ...store.agentPermissions.objectPermissions,
    [key]: !store.agentPermissions.objectPermissions[key],
  }
  void store.saveAgentPermissions({ objectPermissions: next })
}
</script>
