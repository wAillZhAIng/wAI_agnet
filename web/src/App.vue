<template>
  <!-- Loading -->
  <div v-if="!store.authReady" class="h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
    正在加载 wAi 知识库工作台...
  </div>

  <!-- Real Account Password Login View -->
  <LoginView v-else-if="!store.authenticated" />

  <!-- Main Authenticated Workspace -->
  <div v-else class="flex h-screen w-full overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
    <!-- Mobile Backdrop -->
    <div
      v-if="mobileNavOpen"
      @click="mobileNavOpen = false"
      class="fixed inset-0 z-30 bg-black/40 md:hidden"
    />

    <!-- Left Slim Sidebar (Kept Minimal: 4 Core Modules) -->
    <aside
      class="fixed md:static inset-y-0 left-0 z-40 w-64 flex-shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200"
      :class="mobileNavOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'"
    >
      <!-- Brand Logo: wAi -->
      <div class="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 flex-shrink-0">
        <button @click="go('chat')" class="flex items-center gap-2.5 text-left">
          <div class="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 7l3.5 10L10 9l3.5 8L17 7" />
              <circle cx="20" cy="7" r="1.5" fill="currentColor" stroke="none" />
              <path d="M20 11v6" />
            </svg>
          </div>
          <div class="leading-tight">
            <div class="flex items-center gap-1.5">
              <span class="font-bold text-base tracking-tight">{{ store.generalConfig.brandName }}</span>
              <span class="text-[11px] px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-medium">
                Agent
              </span>
            </div>
            <div class="text-[11px] text-slate-500">知识库工作台</div>
          </div>
        </button>
      </div>

      <!-- Primary 4 Modules -->
      <nav class="p-3 space-y-1 flex-shrink-0">
        <button
          v-for="item in navItems"
          :key="item.key"
          @click="go(item.key)"
          class="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors"
          :class="
            store.currentView === item.key
              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          "
        >
          <span class="flex items-center gap-2.5">
            <component :is="item.icon" class="w-4 h-4" />
            <span>{{ item.label }}</span>
          </span>
          <span v-if="item.count !== undefined" class="text-xs text-slate-400">{{ item.count }}</span>
        </button>
      </nav>

      <!-- Recent Sessions -->
      <div class="px-4 pt-2 pb-1 flex items-center justify-between text-xs font-medium text-slate-400">
        <span>最近对话</span>
        <button
          @click="store.createSession()"
          class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950 text-slate-600 dark:text-slate-300 hover:text-indigo-600 text-[11px] transition-colors"
        >
          + 新建
        </button>
      </div>
      <div class="flex-1 overflow-y-auto subtle-scroll px-3 space-y-0.5">
        <button
          v-for="s in store.sessions"
          :key="s.id"
          @click="selectSessionAndClose(s.id)"
          class="w-full text-left px-2.5 py-2 rounded-lg text-xs truncate transition-colors"
          :class="
            store.currentView === 'chat' && store.activeSessionId === s.id
              ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          "
        >
          {{ s.title }}
        </button>
      </div>

      <!-- Footer: Copilot + Account Identity + Super-Admin Perspective Switcher -->
      <div class="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 flex-shrink-0">
        <button
          @click="store.copilotOpen = !store.copilotOpen"
          class="w-full flex items-center justify-between px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 hover:border-indigo-500 transition-colors text-xs"
        >
          <span class="flex items-center gap-2 font-medium truncate">
            <Sparkles class="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
            <span class="truncate">{{ store.agentPermissions.copilotName }}</span>
          </span>
          <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 text-[11px] flex-shrink-0">
            {{ permShortLabel }}
          </span>
        </button>

        <!-- Account Card -->
        <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <div class="w-7 h-7 rounded-full bg-indigo-600/15 text-indigo-700 dark:text-indigo-300 flex items-center justify-center text-xs font-bold flex-shrink-0">
                L{{ store.effectiveUser?.clearanceLevel }}
              </div>
              <div class="min-w-0">
                <div class="text-xs font-semibold truncate">{{ store.effectiveUser?.displayName }}</div>
                <div class="text-[11px] text-slate-500 truncate">
                  {{ store.deptName(store.effectiveUser?.primaryDeptId || '') }} · {{ store.roleLabel(store.effectiveUser?.role) }}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-0.5 flex-shrink-0">
              <button @click="store.toggleTheme()" class="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-700" title="切换主题">
                <Sun v-if="store.darkMode" class="w-3.5 h-3.5" />
                <Moon v-else class="w-3.5 h-3.5" />
              </button>
              <button @click="store.logout()" class="p-1 rounded text-slate-400 hover:text-rose-500" title="退出登录">
                <LogOut class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <!-- Super-Admin One-Click Perspective Switcher -->
          <div v-if="store.realUser?.role === 'super_admin'" class="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
            <div class="flex items-center justify-between text-[11px] text-slate-500">
              <span class="flex items-center gap-1">
                <Eye class="w-3 h-3 text-indigo-500" />
                <span>超管视角切换（验收 ACL）</span>
              </span>
            </div>
            <select
              :value="store.effectiveUser?.id"
              @change="onSwitchPerspective"
              class="w-full px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-500"
            >
              <option v-for="u in store.switchableUsers" :key="u.id" :value="u.id">
                {{ u.displayName }} · {{ store.deptName(u.primaryDeptId) }} (L{{ u.clearanceLevel }})
              </option>
            </select>
          </div>
        </div>
      </div>
    </aside>

    <!-- Center Workspace -->
    <div class="flex-1 flex flex-col min-w-0 overflow-hidden">
      <!-- Impersonation Warning Strip -->
      <div
        v-if="store.isImpersonating"
        class="px-4 py-1.5 bg-amber-500/15 border-b border-amber-400/40 text-amber-800 dark:text-amber-300 text-xs flex flex-wrap items-center justify-between gap-2 flex-shrink-0"
      >
        <span>
          👁 当前正以「<strong>{{ store.effectiveUser?.displayName }}</strong> ·
          {{ store.deptName(store.effectiveUser?.primaryDeptId || '') }} · L{{ store.effectiveUser?.clearanceLevel }}」视角体验切片 ACL 隔离与跨部门共享
        </span>
        <button
          @click="store.switchPerspective(store.realUser!.id)"
          class="px-2.5 py-0.5 rounded-md bg-amber-600 text-white font-medium hover:bg-amber-500"
        >
          返回超管视角
        </button>
      </div>

      <!-- Top Header -->
      <header class="h-14 px-4 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur flex items-center justify-between gap-3 flex-shrink-0">
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            @click="mobileNavOpen = true"
            class="md:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
          >
            <Menu class="w-4 h-4" />
          </button>
          <h1 class="text-sm font-semibold truncate">{{ currentTitle }}</h1>
          <span class="hidden sm:inline text-xs text-slate-500 truncate">· {{ currentSubtitle }}</span>
        </div>

        <div class="flex items-center gap-2 flex-shrink-0">
          <button
            @click="goLlamaSettings"
            class="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500 text-xs"
          >
            <Cpu class="w-3.5 h-3.5 text-indigo-600" />
            <span>llama.cpp ({{ store.systemStatus.runningLlamaCount }}/{{ store.systemStatus.totalLlamaCount }} 运行)</span>
          </button>

          <button
            @click="store.copilotOpen = !store.copilotOpen"
            class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500 flex items-center gap-1.5"
          >
            <Sparkles class="w-3.5 h-3.5" />
            <span>操控助手</span>
          </button>
        </div>
      </header>

      <!-- Active Page View -->
      <main class="flex-1 overflow-y-auto subtle-scroll min-h-0">
        <ChatView v-if="store.currentView === 'chat'" />
        <KnowledgeView v-else-if="store.currentView === 'kb'" />
        <AgentStudioView v-else-if="store.currentView === 'agents'" />
        <SettingsView v-else />
      </main>
    </div>

    <!-- Right Docked wAi Console Copilot -->
    <CopilotDrawer />

    <!-- Global Toast -->
    <div
      v-if="store.toastMessage"
      class="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg"
    >
      {{ store.toastMessage }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  BookOpen,
  Bot,
  Cpu,
  Eye,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-vue-next'
import AgentStudioView from '@/components/AgentStudioView.vue'
import ChatView from '@/components/ChatView.vue'
import CopilotDrawer from '@/components/CopilotDrawer.vue'
import KnowledgeView from '@/components/KnowledgeView.vue'
import LoginView from '@/components/LoginView.vue'
import SettingsView from '@/components/settings/SettingsView.vue'
import { useWaiStore, type MainView } from '@/stores/wai'

const store = useWaiStore()
const mobileNavOpen = ref(false)

const navItems = computed(() => [
  { key: 'chat' as MainView, label: '智能对话', icon: MessageSquare },
  { key: 'kb' as MainView, label: '知识库', icon: BookOpen, count: store.documents.length },
  { key: 'agents' as MainView, label: '智能体', icon: Bot, count: store.agents.length },
  { key: 'settings' as MainView, label: '设置中心', icon: Settings },
])

const currentTitle = computed(() => {
  switch (store.currentView) {
    case 'chat': return '智能对话'
    case 'kb': return '知识库'
    case 'agents': return '智能体工作室'
    default: return '设置中心'
  }
})

const currentSubtitle = computed(() => {
  switch (store.currentView) {
    case 'chat': return '切片级 ACL 硬过滤 · DLP 防泄漏 · 本地 llama.cpp 推理'
    case 'kb': return '部门知识库与跨部门受控共享空间'
    case 'agents': return '知识库智能体配置与权限边界管理'
    default: return '账号与部门权限 · 长期记忆 · llama.cpp · 解析与存储'
  }
})

const permShortLabel = computed(() => {
  const l = store.agentPermissions.accessLevel
  return l === 'read_only' ? '只读' : l === 'confirm' ? '确认后改' : '自动执行'
})

function go(view: MainView) {
  store.currentView = view
  mobileNavOpen.value = false
}

function selectSessionAndClose(id: string) {
  store.selectSession(id)
  mobileNavOpen.value = false
}

function goLlamaSettings() {
  store.settingsTab = 'llama'
  store.currentView = 'settings'
}

function onSwitchPerspective(e: Event) {
  const id = (e.target as HTMLSelectElement).value
  if (id) void store.switchPerspective(id)
}

onMounted(() => {
  void store.initAuthAndLoad()
})
</script>
