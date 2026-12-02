<template>
  <div class="max-w-6xl mx-auto p-4 sm:p-6">
    <div class="grid md:grid-cols-12 gap-5 items-start">
      <!-- Streamlined 3-Group Settings Navigation (No Agent Permissions!) -->
      <div class="md:col-span-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-4">
        <div v-for="group in navGroups" :key="group.label">
          <div class="px-2.5 pb-1.5 text-xs font-semibold text-slate-400 uppercase tracking-wide">
            {{ group.label }}
          </div>
          <div class="space-y-0.5">
            <button
              v-for="item in group.items"
              :key="item.key"
              @click="store.settingsTab = item.key"
              class="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition-colors"
              :class="
                store.settingsTab === item.key
                  ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              "
            >
              <span>{{ item.label }}</span>
              <span
                v-if="item.tag"
                class="px-1.5 py-0.5 rounded text-[11px] border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-300"
              >
                {{ item.tag }}
              </span>
            </button>
          </div>
        </div>
      </div>

      <!-- Active Tab View -->
      <div class="md:col-span-9 min-w-0">
        <RbacSettingsTab v-if="store.settingsTab === 'rbac'" />
        <MemoryTab v-else-if="store.settingsTab === 'memory'" />
        <LlamaEngineTab v-else-if="store.settingsTab === 'llama'" />
        <ModelsTab v-else-if="store.settingsTab === 'models'" />
        <OllamaTab v-else-if="store.settingsTab === 'ollama'" />
        <ParserTab v-else-if="store.settingsTab === 'parser'" />
        <StorageTab v-else-if="store.settingsTab === 'storage'" />
        <TelemetryTab v-else-if="store.settingsTab === 'telemetry' && store.isSuperAdmin" />
        <GeneralTab v-else />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWaiStore, type SettingsTab } from '@/stores/wai'
import GeneralTab from './GeneralTab.vue'
import LlamaEngineTab from './LlamaEngineTab.vue'
import MemoryTab from './MemoryTab.vue'
import ModelsTab from './ModelsTab.vue'
import OllamaTab from './OllamaTab.vue'
import ParserTab from './ParserTab.vue'
import RbacSettingsTab from './RbacSettingsTab.vue'
import StorageTab from './StorageTab.vue'
import TelemetryTab from './TelemetryTab.vue'

const store = useWaiStore()

const navGroups = computed<Array<{ label: string; items: Array<{ key: SettingsTab; label: string; tag?: string }> }>>(() => [
  {
    label: '账号与记忆',
    items: [
      { key: 'rbac', label: '账号与部门权限', tag: 'ACL' },
      { key: 'memory', label: '长期记忆' },
      { key: 'general', label: '常规与数据库' },
    ],
  },
  {
    label: '模型与推理引擎',
    items: [
      { key: 'models', label: '模型管理' },
      ...(store.isSuperAdmin
        ? [
            { key: 'llama' as SettingsTab, label: 'llama.cpp 引擎', tag: '托管' },
            { key: 'ollama' as SettingsTab, label: 'Ollama 引擎' },
          ]
        : []),
    ],
  },
  {
    label: '数据能力',
    items: [
      { key: 'parser', label: '解析与云端同步', tag: '本地+云' },
      { key: 'storage', label: '存储能力' },
      ...(store.isSuperAdmin
        ? [{ key: 'telemetry' as SettingsTab, label: '系统监控与评测', tag: '运维' }]
        : []),
    ],
  },
])
</script>
