<template>
  <!-- Loading -->
  <div v-if="!store.authReady" class="h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-xs text-slate-500">
    正在加载 wAi 知识库工作台...
  </div>

  <!-- Real Account Password Login View -->
  <LoginView v-else-if="!store.authenticated" />

  <!-- Main Authenticated Workspace (Unified 4-Module Minimal Shell) -->
  <div v-else class="flex h-screen w-full overflow-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
    <!-- Mobile Backdrop -->
    <div
      v-if="mobileNavOpen"
      @click="mobileNavOpen = false"
      class="fixed inset-0 z-30 bg-black/40 md:hidden"
    />

    <!-- Left Slim Sidebar (4 Core Modules: 对话 / 知识库 / 智能体 / 设置中心) -->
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
            <div class="font-bold text-base tracking-tight">{{ store.generalConfig.brandName }}</div>
            <div class="text-[11px] text-slate-500">知识库工作台</div>
          </div>
        </button>
      </div>

      <!-- Unified 4 Primary Modules -->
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
        <div
          v-for="s in store.sessions"
          :key="s.id"
          class="group relative flex items-center gap-1 rounded-lg text-xs transition-colors"
          :class="
            store.currentView === 'chat' && store.activeSessionId === s.id
              ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          "
        >
          <!-- Inline Rename Input -->
          <div v-if="renamingSessionId === s.id" class="flex-1 flex items-center gap-1 px-1.5 py-1 min-w-0">
            <input
              ref="renameInputRef"
              v-model="renameTitleDraft"
              maxlength="60"
              @keydown.enter.prevent="commitRenameSession(s.id)"
              @keydown.esc.prevent="cancelRenameSession"
              class="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-indigo-400 text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="button"
              @click="commitRenameSession(s.id)"
              class="p-1 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 flex-shrink-0"
              title="保存名称"
            >
              <Check class="w-3 h-3" />
            </button>
            <button
              type="button"
              @click="cancelRenameSession"
              class="p-1 rounded text-slate-400 hover:text-slate-600 flex-shrink-0"
              title="取消"
            >
              <X class="w-3 h-3" />
            </button>
          </div>

          <!-- Inline Delete Confirmation -->
          <div v-else-if="confirmDeleteSessionId === s.id" class="flex-1 flex items-center justify-between gap-1 px-2 py-1.5 min-w-0">
            <span class="text-[11px] text-rose-600 dark:text-rose-400 truncate">确认删除此对话？</span>
            <div class="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                @click="confirmDeleteSession(s.id)"
                class="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] hover:bg-rose-500"
              >
                删除
              </button>
              <button
                type="button"
                @click="confirmDeleteSessionId = ''"
                class="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] text-slate-500"
              >
                取消
              </button>
            </div>
          </div>

          <!-- Normal Session Row with Hover Rename & Delete Icons -->
          <template v-else>
            <button
              type="button"
              @click="selectSessionAndClose(s.id)"
              @dblclick.stop="startRenameSession(s.id, s.title)"
              class="flex-1 min-w-0 text-left px-2.5 py-2 truncate"
              :title="`${s.title}（双击可重命名）`"
            >
              {{ s.title }}
            </button>
            <div
              class="flex items-center gap-0.5 pr-1 flex-shrink-0 transition-opacity"
              :class="
                store.currentView === 'chat' && store.activeSessionId === s.id
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
              "
            >
              <button
                type="button"
                @click.stop="startRenameSession(s.id, s.title)"
                class="p-1 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-white/70 dark:hover:bg-slate-700/70"
                title="重命名对话"
              >
                <Pencil class="w-3 h-3" />
              </button>
              <button
                type="button"
                @click.stop="askDeleteSession(s.id)"
                class="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-white/70 dark:hover:bg-slate-700/70"
                title="删除对话"
              >
                <Trash2 class="w-3 h-3" />
              </button>
            </div>
          </template>
        </div>
      </div>

      <!-- Footer: Account Identity + Super-Admin Perspective Switcher -->
      <div class="p-3 border-t border-slate-200 dark:border-slate-800 flex-shrink-0">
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

          <div v-if="store.realUser?.role === 'super_admin'" class="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1">
            <div class="flex items-center gap-1 text-[11px] text-slate-500">
              <Eye class="w-3 h-3 text-indigo-500" />
              <span>视角切换</span>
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
          {{ store.deptName(store.effectiveUser?.primaryDeptId || '') }} · L{{ store.effectiveUser?.clearanceLevel }}」视角体验
        </span>
        <button
          @click="store.switchPerspective(store.realUser!.id)"
          class="px-2.5 py-0.5 rounded-md bg-amber-600 text-white font-medium hover:bg-amber-500"
        >
          返回超管视角
        </button>
      </div>

      <!-- Minimal Clean Top Header (Zero Engineering Status Noise!) -->
      <header class="h-14 px-4 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur flex items-center justify-between gap-3 flex-shrink-0">
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            @click="mobileNavOpen = true"
            class="md:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
          >
            <Menu class="w-4 h-4" />
          </button>
          <h1 class="text-sm font-semibold truncate">{{ currentTitle }}</h1>
        </div>

        <div class="flex items-center gap-2 flex-shrink-0 text-xs">
          <button
            v-if="store.currentView === 'chat'"
            @click="store.createSession()"
            class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-500 text-slate-600 dark:text-slate-300"
          >
            + 新对话
          </button>
        </div>
      </header>

      <!-- Active Page View -->
      <main class="flex-1 overflow-y-auto subtle-scroll min-h-0">
        <ChatView v-if="store.currentView === 'chat'" />
        <KnowledgeView v-else-if="store.currentView === 'kb'" />
        <AgentsView v-else-if="store.currentView === 'agents'" />
        <SettingsView v-else />
      </main>
    </div>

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
import { computed, nextTick, onMounted, ref } from 'vue'
import {
  BookOpen,
  Check,
  Eye,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Pencil,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-vue-next'
import AgentsView from '@/components/AgentsView.vue'
import ChatView from '@/components/ChatView.vue'
import KnowledgeView from '@/components/KnowledgeView.vue'
import LoginView from '@/components/LoginView.vue'
import SettingsView from '@/components/settings/SettingsView.vue'
import { useWaiStore, type MainView } from '@/stores/wai'

const store = useWaiStore()
const mobileNavOpen = ref(false)
const renamingSessionId = ref('')
const renameTitleDraft = ref('')
const confirmDeleteSessionId = ref('')
const renameInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null)

const navItems = computed(() => [
  { key: 'chat' as MainView, label: '对话', icon: MessageSquare },
  { key: 'kb' as MainView, label: '知识库', icon: BookOpen, count: store.documents.length },
  { key: 'agents' as MainView, label: '智能体', icon: Sparkles, count: store.agents.length },
  { key: 'settings' as MainView, label: '设置中心', icon: Settings },
])

const currentTitle = computed(() => {
  switch (store.currentView) {
    case 'chat': return '对话'
    case 'kb': return '知识库'
    case 'agents': return '智能体'
    default: return '设置中心'
  }
})

function go(view: MainView) {
  store.currentView = view
  mobileNavOpen.value = false
}

function selectSessionAndClose(id: string) {
  confirmDeleteSessionId.value = ''
  void store.selectSession(id)
  mobileNavOpen.value = false
}

async function startRenameSession(id: string, currentTitle: string) {
  confirmDeleteSessionId.value = ''
  renamingSessionId.value = id
  renameTitleDraft.value = currentTitle
  await nextTick()
  const el = Array.isArray(renameInputRef.value) ? renameInputRef.value[0] : renameInputRef.value
  el?.focus()
  el?.select()
}

function cancelRenameSession() {
  renamingSessionId.value = ''
  renameTitleDraft.value = ''
}

async function commitRenameSession(id: string) {
  const nextTitle = renameTitleDraft.value.trim()
  if (!nextTitle) {
    cancelRenameSession()
    return
  }
  try {
    await store.renameSession(id, nextTitle)
  } catch (err: any) {
    store.showToast(err?.message || '重命名失败')
  } finally {
    cancelRenameSession()
  }
}

function askDeleteSession(id: string) {
  renamingSessionId.value = ''
  confirmDeleteSessionId.value = id
}

async function confirmDeleteSession(id: string) {
  try {
    await store.deleteSession(id)
  } catch (err: any) {
    store.showToast(err?.message || '删除对话失败')
  } finally {
    confirmDeleteSessionId.value = ''
  }
}

function onSwitchPerspective(e: Event) {
  const id = (e.target as HTMLSelectElement).value
  if (id) void store.switchPerspective(id)
}

onMounted(() => {
  void store.initAuthAndLoad()
})
</script>
