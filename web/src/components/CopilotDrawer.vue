<template>
  <aside
    v-if="store.copilotOpen"
    class="w-80 lg:w-96 flex-shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-full"
  >
    <!-- Header -->
    <div class="h-14 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-shrink-0">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-xs font-bold flex-shrink-0">
          w
        </div>
        <div class="min-w-0">
          <div class="text-xs font-semibold truncate">{{ store.agentPermissions.copilotName }}</div>
          <div class="text-xs text-slate-500 truncate">以你的身份操控 Agent 与知识库</div>
        </div>
      </div>
      <button @click="store.copilotOpen = false" class="p-1.5 rounded-md text-slate-400 hover:text-slate-600">
        <X class="w-4 h-4" />
      </button>
    </div>

    <!-- Permission Bar -->
    <div class="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-xs">
      <span class="text-slate-500 flex items-center gap-1">
        <ShieldCheck class="w-3.5 h-3.5 text-indigo-600" />
        <span>Agent 权限</span>
      </span>
      <select
        :value="store.agentPermissions.accessLevel"
        @change="onLevelChange"
        class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1 text-xs focus:outline-none focus:border-indigo-500"
      >
        <option value="read_only">只读观察</option>
        <option value="confirm" :disabled="ceilingRank < 1">修改前确认</option>
        <option value="auto_write" :disabled="ceilingRank < 2">自动执行（删除强确认）</option>
      </select>
    </div>

    <!-- Messages -->
    <div class="flex-1 overflow-y-auto subtle-scroll p-4 space-y-3 text-xs">
      <div v-for="m in store.copilotMessages" :key="m.id">
        <div v-if="m.role === 'user'" class="flex justify-end">
          <div class="px-3 py-2 rounded-xl bg-indigo-600 text-white max-w-[85%] leading-relaxed">{{ m.text }}</div>
        </div>

        <div
          v-else
          class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2 leading-relaxed"
        >
          <div class="whitespace-pre-wrap">{{ m.text }}</div>

          <div
            v-if="m.approval"
            class="p-2.5 rounded-lg border space-y-2"
            :class="
              m.approval.danger
                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40'
                : 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40'
            "
          >
            <div class="font-semibold" :class="m.approval.danger ? 'text-rose-600 dark:text-rose-400' : 'text-indigo-600 dark:text-indigo-400'">
              {{ m.approval.danger ? '⚠ 高危删除审批（强制确认）' : '🔐 Agent 操控审批请求' }}
            </div>
            <div class="text-slate-600 dark:text-slate-300">{{ m.approval.action }}</div>
            <div v-if="m.approval.status === 'pending'" class="flex gap-2 pt-1">
              <button
                @click="resolveApproval(m, true)"
                class="px-2.5 py-1 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-500"
              >
                批准执行
              </button>
              <button
                @click="resolveApproval(m, false)"
                class="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
              >
                拒绝
              </button>
            </div>
            <div
              v-else
              class="font-medium"
              :class="m.approval.status === 'approved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'"
            >
              {{ m.approval.status === 'approved' ? '✓ 已批准并执行完成' : '✕ 已拒绝该操作' }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Quick Actions -->
    <div class="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 bg-slate-50/50 dark:bg-slate-800/30">
      <div class="text-xs text-slate-500">快捷指令（验证当前 Agent 权限与对象矩阵）：</div>
      <div class="flex flex-wrap gap-1.5">
        <button
          @click="runDemo('inspect')"
          class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500 text-xs"
        >
          查看所有 Agent
        </button>
        <button
          @click="runDemo('create_agent')"
          class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500 text-xs"
        >
          新建「财报分析」Agent
        </button>
        <button
          @click="runDemo('delete_doc')"
          class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-rose-500 text-xs"
        >
          删除测试文档
        </button>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ShieldCheck, X } from 'lucide-vue-next'
import type { AgentAccessLevel } from '@/api/wai'
import { useWaiStore, type CopilotMessage } from '@/stores/wai'

const store = useWaiStore()
const order: Record<AgentAccessLevel, number> = { read_only: 0, confirm: 1, auto_write: 2 }
const ceilingRank = computed(() => order[store.agentPermissions.workspaceCeiling])

function onLevelChange(e: Event) {
  const val = (e.target as HTMLSelectElement).value as AgentAccessLevel
  store.setAccessLevel(val)
}

function createFinanceAgent() {
  if (!store.agents.some((a) => a.name === '财报分析专家')) {
    store.agents.push({
      id: `ag-fin-${Date.now()}`,
      name: '财报分析专家',
      badge: '助手创建',
      desc: '由 wAi 控制台助手按授权创建，专注表格与财务指标提取',
      model: '主推理节点 (llama.cpp)',
      rerank: '向量与重排节点 (llama.cpp)',
      kbs: [store.kbs[0]?.name || '核心产品与架构库'],
      strictCitation: true,
      allowKbWrite: false,
      allowWebSearch: false,
      topK: 8,
      hybridWeight: 0.75,
      prompt: '你是严谨的财务分析 Agent，优先提取 MinerU 解析后的表格数据并附带引用。',
    })
  }
}

function runDemo(kind: 'inspect' | 'create_agent' | 'delete_doc') {
  const lvl = store.agentPermissions.accessLevel
  const obj = store.agentPermissions.objectPermissions

  if (kind === 'inspect') {
    store.copilotMessages.push({ id: `u-${Date.now()}`, role: 'user', text: '列出当前空间内所有业务 Agent 配置' })
    const summary = store.agents.map((a) => `• ${a.name}（${a.model}）`).join('\n')
    store.copilotMessages.push({
      id: `b-${Date.now()}`,
      role: 'bot',
      text: `当前共 ${store.agents.length} 个业务 Agent（只读查询在任意权限下均允许）：\n${summary}`,
    })
    return
  }

  if (kind === 'create_agent') {
    store.copilotMessages.push({ id: `u-${Date.now()}`, role: 'user', text: '帮我新建一个「财报分析专家」Agent' })
    if (!obj.manageAgents) {
      store.copilotMessages.push({
        id: `b-${Date.now()}`,
        role: 'bot',
        text: '🚫 你在「Agent 权限 → 操控对象范围」中关闭了【操控业务 Agent】，该请求已被拦截。',
      })
      return
    }
    if (lvl === 'read_only') {
      store.copilotMessages.push({
        id: `b-${Date.now()}`,
        role: 'bot',
        text: '🚫 当前「Agent 权限」为【只读观察】，无法执行创建操作。请将权限调整为「修改前确认」或「自动执行」。',
      })
    } else if (lvl === 'confirm') {
      store.copilotMessages.push({
        id: `b-${Date.now()}`,
        role: 'bot',
        text: '已生成「财报分析专家」Agent 配置草案，等待你审批后写入：',
        approval: {
          action: '调用 create_agent：新建「财报分析专家」，绑定主推理节点 (llama.cpp) 与核心产品库。',
          status: 'pending',
          onApprove: createFinanceAgent,
        },
      })
    } else {
      createFinanceAgent()
      store.copilotMessages.push({
        id: `b-${Date.now()}`,
        role: 'bot',
        text: '⚡ 当前为【自动执行】权限，已直接创建业务 Agent「财报分析专家」！可在左侧「智能体」中查看。',
      })
    }
    return
  }

  store.copilotMessages.push({ id: `u-${Date.now()}`, role: 'user', text: '删除知识库里 3 天前的扫描版合同模板' })
  if (lvl === 'read_only') {
    store.copilotMessages.push({ id: `b-${Date.now()}`, role: 'bot', text: '🚫 当前为【只读观察】，已拦截删除操作。' })
  } else {
    store.copilotMessages.push({
      id: `b-${Date.now()}`,
      role: 'bot',
      text: '删除属于不可逆操作，即便处于【自动执行】等级也始终强制审批：',
      approval: {
        action: '永久删除文档「扫描版采购合规合同模板.pdf」及其向量索引切片。',
        danger: true,
        status: 'pending',
      },
    })
  }
}

function resolveApproval(msg: CopilotMessage, approved: boolean) {
  if (!msg.approval) return
  msg.approval.status = approved ? 'approved' : 'rejected'
  if (approved) {
    msg.approval.onApprove?.()
    store.showToast('已批准并执行完成')
  } else {
    store.showToast('已拒绝该操控请求')
  }
}
</script>
