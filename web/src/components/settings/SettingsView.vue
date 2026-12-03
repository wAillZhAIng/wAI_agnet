<template>
  <div class="max-w-7xl mx-auto p-4 sm:p-6">
    <div class="flex flex-col md:flex-row gap-5 items-start">
      <!-- Option B: Fixed slim left sidebar (no badge clutter, strict single-line items) -->
      <aside class="w-full md:w-48 lg:w-52 flex-shrink-0 md:sticky md:top-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 space-y-3.5">
        <template v-if="isEffectiveSuperAdmin">
          <div v-for="group in adminNavGroups" :key="group.label" class="space-y-0.5">
            <div class="px-2.5 pt-1 pb-1 text-[11px] font-semibold text-slate-400 tracking-wide whitespace-nowrap">
              {{ group.label }}
            </div>
            <button
              v-for="item in group.items"
              :key="item.key"
              @click="store.settingsTab = item.key"
              class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors whitespace-nowrap"
              :class="
                activeTab === item.key
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              "
            >
              <component :is="item.icon" class="w-3.5 h-3.5 flex-shrink-0 opacity-80" />
              <span class="truncate">{{ item.label }}</span>
            </button>
          </div>
        </template>

        <!-- Non-super_admin: flat ungrouped menu with ONLY 成员管理 / 长期记忆 / 模型管理 -->
        <div v-else class="space-y-0.5">
          <button
            v-for="item in standardNavItems"
            :key="item.key"
            @click="store.settingsTab = item.key"
            class="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs transition-colors whitespace-nowrap"
            :class="
              activeTab === item.key
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            "
          >
            <component :is="item.icon" class="w-3.5 h-3.5 flex-shrink-0 opacity-80" />
            <span class="truncate">{{ item.label }}</span>
          </button>
        </div>
      </aside>

      <!-- Active Tab View (Expanded Right Canvas) -->
      <div class="flex-1 w-full min-w-0">
        <MemoryTab v-if="activeTab === 'memory'" />
        <ModelsTab v-else-if="activeTab === 'models'" />
        <LlamaEngineTab v-else-if="activeTab === 'llama' && isEffectiveSuperAdmin" />
        <OllamaTab v-else-if="activeTab === 'ollama' && isEffectiveSuperAdmin" />
        <StorageTab v-else-if="activeTab === 'storage' && isEffectiveSuperAdmin" />
        <TelemetryTab v-else-if="activeTab === 'telemetry' && isEffectiveSuperAdmin" />
        <RbacSettingsTab v-else />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import { Activity, Box, Brain, Cpu, HardDrive, Terminal, Users } from 'lucide-vue-next'
import { useWaiStore, type SettingsTab } from '@/stores/wai'
import LlamaEngineTab from './LlamaEngineTab.vue'
import MemoryTab from './MemoryTab.vue'
import ModelsTab from './ModelsTab.vue'
import OllamaTab from './OllamaTab.vue'
import RbacSettingsTab from './RbacSettingsTab.vue'
import StorageTab from './StorageTab.vue'
import TelemetryTab from './TelemetryTab.vue'

interface NavItem {
  key: SettingsTab
  label: string
  icon: Component
}

const store = useWaiStore()

const isEffectiveSuperAdmin = computed(() => store.effectiveUser?.role === 'super_admin')

const standardNavItems: NavItem[] = [
  { key: 'rbac', label: '成员管理', icon: Users },
  { key: 'memory', label: '长期记忆', icon: Brain },
  { key: 'models', label: '模型管理', icon: Cpu },
]

const adminNavGroups: Array<{ label: string; items: NavItem[] }> = [
  {
    label: '账号与记忆',
    items: [
      { key: 'rbac', label: '成员管理', icon: Users },
      { key: 'memory', label: '长期记忆', icon: Brain },
    ],
  },
  {
    label: '模型与推理',
    items: [
      { key: 'models', label: '模型管理', icon: Cpu },
      { key: 'llama', label: 'llama.cpp 引擎', icon: Terminal },
      { key: 'ollama', label: 'Ollama 引擎', icon: Box },
    ],
  },
  {
    label: '存储与运维',
    items: [
      { key: 'storage', label: '存储能力', icon: HardDrive },
      { key: 'telemetry', label: '监控与评测', icon: Activity },
    ],
  },
]

const activeTab = computed<SettingsTab>(() => {
  if (isEffectiveSuperAdmin.value) {
    return store.settingsTab
  }
  if (store.settingsTab === 'memory' || store.settingsTab === 'models' || store.settingsTab === 'rbac') {
    return store.settingsTab
  }
  return 'rbac'
})
</script>
