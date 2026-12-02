<template>
  <div class="space-y-4">
    <!-- 1. Binary & GGUF Directory Manager -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <h2 class="text-base font-semibold">llama.cpp 引擎平台</h2>
            <span
              class="px-2 py-0.5 rounded-full border"
              :class="
                store.systemStatus.llamaBin.found
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              "
            >
              {{ store.systemStatus.llamaBin.found ? '● llama-server 就绪' : '⚠ 未检测到 llama-server' }}
            </span>
          </div>
          <p class="text-slate-500 mt-1">
            由 wAi 后端直接管理本地 GGUF 模型目录、托管拉起/停止 <code class="font-mono">llama-server</code> 进程，并一键注册至模型库。
          </p>
        </div>
        <button
          @click="refreshScan"
          :disabled="scanning"
          class="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 flex items-center gap-1.5"
        >
          <RefreshCw class="w-3.5 h-3.5" :class="{ 'animate-spin': scanning }" />
          <span>重新检测与扫描 GGUF</span>
        </button>
      </div>

      <!-- Binary & GGUF Dir Config -->
      <div class="grid sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
        <div class="space-y-1">
          <label class="font-medium text-slate-700 dark:text-slate-300">llama-server 可执行文件路径</label>
          <input
            v-model="binPathDraft"
            placeholder="例如 D:\llama.cpp\llama-server.exe 或 llama-server"
            class="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono focus:outline-none focus:border-indigo-500"
          />
          <div class="text-slate-500 truncate">
            {{ store.systemStatus.llamaBin.found ? store.systemStatus.llamaBin.version : store.systemStatus.llamaBin.error || '填入可执行文件绝对路径后保存' }}
          </div>
        </div>

        <div class="space-y-1">
          <label class="font-medium text-slate-700 dark:text-slate-300">本地 GGUF 模型目录（多个目录用分号 ; 分隔）</label>
          <div class="flex gap-2">
            <input
              v-model="ggufDirsDraft"
              placeholder="D:\Models\GGUF;E:\LLM\GGUF"
              class="flex-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono focus:outline-none focus:border-indigo-500"
            />
            <button
              @click="saveEnginePaths"
              class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500 flex-shrink-0"
            >
              保存并扫描
            </button>
          </div>
          <div class="flex flex-wrap gap-2 text-slate-500">
            <span v-for="d in store.ggufDirsStatus" :key="d.path">
              {{ d.exists ? '✓' : '✕' }} {{ d.path }} ({{ d.fileCount }} 个 .gguf)
            </span>
          </div>
        </div>
      </div>

      <!-- Scanned GGUF Model Directory Table -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <span class="font-semibold">已扫描本地 GGUF 模型（{{ store.ggufFiles.length }} 个）</span>
          <span class="text-slate-500">点击「填入新建表单」即可一键拉起托管实例</span>
        </div>

        <div v-if="store.ggufFiles.length" class="max-h-52 overflow-y-auto subtle-scroll rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
          <div
            v-for="f in store.ggufFiles"
            :key="f.path"
            class="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/40"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-mono font-medium truncate">{{ f.name }}</span>
                <span class="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                  {{ f.quantization }}
                </span>
                <span v-if="f.isMmproj" class="px-1.5 py-0.5 rounded bg-purple-50 dark:bg-purple-950 text-purple-600 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                  mmproj 视觉投影
                </span>
                <span v-if="f.validGguf" class="text-emerald-600 dark:text-emerald-400">GGUF v{{ f.ggufVersion }}</span>
              </div>
              <div class="text-slate-500 font-mono truncate mt-0.5">{{ f.path }} · {{ f.sizeGB }} GB</div>
            </div>
            <button
              @click="pickGgufForForm(f)"
              class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-indigo-600 dark:text-indigo-400 flex-shrink-0"
            >
              {{ f.isMmproj ? '设为 mmproj' : '填入新建表单' }}
            </button>
          </div>
        </div>
        <div v-else class="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-slate-500">
          当前目录未扫描到 <code class="font-mono">.gguf</code> 文件。将模型放入上方目录后点击「保存并扫描」，也可直接手动输入路径或接入远端 llama-server。
        </div>
      </div>
    </div>

    <!-- 2. Managed & Remote Instances List -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
      <div class="flex items-center justify-between">
        <div>
          <h3 class="text-sm font-semibold">已配置的 llama.cpp 实例（{{ store.llamaInstances.length }}）</h3>
          <p class="text-slate-500 mt-0.5">支持多端口并行：例如 8081 运行 Chat GGUF，8082 运行 Embedding / Rerank GGUF</p>
        </div>
      </div>

      <div class="grid sm:grid-cols-2 gap-3">
        <div
          v-for="inst in store.llamaInstances"
          :key="inst.id"
          class="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-3"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="font-semibold text-sm truncate">{{ inst.name }}</div>
              <div class="font-mono text-slate-500 truncate mt-0.5">
                {{ inst.baseUrl }} · {{ inst.mode === 'managed' ? '本地托管' : '远端接入' }}
              </div>
            </div>
            <span
              class="px-2 py-0.5 rounded-full border flex-shrink-0"
              :class="statusBadgeClass(inst.runtime.status)"
            >
              {{ statusText(inst.runtime.status) }}
            </span>
          </div>

          <div class="font-mono text-slate-600 dark:text-slate-300 truncate bg-white dark:bg-slate-900 px-2.5 py-1.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
            {{ inst.runtime.loadedModel || inst.ggufPath || inst.remoteUrl || '(尚未绑定 GGUF 模型)' }}
          </div>

          <div class="flex flex-wrap gap-1.5">
            <span class="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 uppercase">
              {{ inst.role }}
            </span>
            <span class="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500">ctx {{ Math.round(inst.ctxSize / 1024) }}K</span>
            <span class="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500">-ngl {{ inst.gpuLayers }}</span>
            <span class="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500">KV {{ inst.kvQuant }}</span>
            <span class="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500">Slots {{ inst.parallelSlots }}</span>
            <span v-if="inst.runtime.pid" class="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-slate-500 font-mono">
              PID {{ inst.runtime.pid }}
            </span>
            <span v-if="inst.runtime.latencyMs !== undefined" class="px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 font-mono">
              {{ inst.runtime.latencyMs }}ms
            </span>
          </div>

          <div v-if="inst.runtime.lastError" class="text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1.5 rounded-lg">
            {{ inst.runtime.lastError }}
          </div>

          <!-- Action Controls -->
          <div class="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-if="inst.mode === 'managed' && inst.runtime.status !== 'running'"
                :disabled="busyId === inst.id"
                @click="startInst(inst.id)"
                class="px-2.5 py-1 rounded-md bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-50 flex items-center gap-1"
              >
                <Play class="w-3 h-3" />
                <span>启动</span>
              </button>
              <button
                v-if="inst.mode === 'managed' && (inst.runtime.status === 'running' || inst.runtime.status === 'starting')"
                :disabled="busyId === inst.id"
                @click="stopInst(inst.id)"
                class="px-2.5 py-1 rounded-md bg-rose-600 text-white font-medium hover:bg-rose-500 disabled:opacity-50 flex items-center gap-1"
              >
                <Square class="w-3 h-3" />
                <span>停止</span>
              </button>
              <button
                :disabled="busyId === inst.id"
                @click="probeInst(inst.id)"
                class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
              >
                探测
              </button>
              <button
                v-if="inst.mode === 'managed'"
                @click="openLogs(inst)"
                class="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 flex items-center gap-1"
              >
                <Terminal class="w-3 h-3" />
                <span>日志</span>
              </button>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                @click="registerModel(inst.id)"
                class="px-2.5 py-1 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100"
              >
                {{ inst.registeredModelId ? '重新同步模型库' : '注册至模型库' }}
              </button>
              <button
                @click="removeInst(inst.id)"
                class="p-1 text-slate-400 hover:text-rose-500"
                title="删除实例"
              >
                <Trash2 class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 3. Create / Launch New Instance Form -->
    <div class="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 class="text-sm font-semibold">新建 llama.cpp 托管实例 / 接入远端节点</h3>
          <p class="text-slate-500 mt-0.5">支持完整参数配置：-m / --mmproj / -ngl / -c / -np / --flash-attn / KV Cache 量化</p>
        </div>
        <div class="flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden bg-slate-50 dark:bg-slate-800">
          <button
            @click="form.mode = 'managed'"
            class="px-3 py-1.5"
            :class="form.mode === 'managed' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
          >
            本地 GGUF 托管
          </button>
          <button
            @click="form.mode = 'remote'"
            class="px-3 py-1.5"
            :class="form.mode === 'remote' ? 'bg-indigo-600 text-white font-medium' : 'text-slate-500'"
          >
            远端 llama-server
          </button>
        </div>
      </div>

      <div class="grid sm:grid-cols-3 gap-3">
        <div class="space-y-1">
          <label class="font-medium">实例名称</label>
          <input v-model="form.name" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
        </div>
        <div class="space-y-1">
          <label class="font-medium">能力用途</label>
          <select v-model="form.role" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <option value="chat">Chat 对话推理 (/v1/chat/completions)</option>
            <option value="embedding">Embedding 向量化 (--embeddings)</option>
            <option value="rerank">Rerank 重排 (--reranking)</option>
            <option value="vlm">VLM 多模态视觉 (+ --mmproj)</option>
          </select>
        </div>
        <div v-if="form.mode === 'managed'" class="space-y-1">
          <label class="font-medium">监听端口 (--port)</label>
          <input v-model.number="form.port" type="number" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
        </div>
        <div v-else class="space-y-1">
          <label class="font-medium">远端地址 (Base URL)</label>
          <input v-model="form.remoteUrl" placeholder="http://192.168.1.20:8080" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
        </div>
      </div>

      <template v-if="form.mode === 'managed'">
        <div class="grid sm:grid-cols-2 gap-3">
          <div class="space-y-1">
            <label class="font-medium">GGUF 模型路径 (-m)</label>
            <input v-model="form.ggufPath" placeholder="点击上方扫描列表填入，或手动粘贴绝对路径" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
          </div>
          <div class="space-y-1">
            <label class="font-medium">视觉投影文件 (--mmproj，VLM 可选)</label>
            <input v-model="form.mmprojPath" placeholder="例如 D:\Models\GGUF\mmproj-Qwen2.5-VL-f16.gguf" class="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono" />
          </div>
        </div>

        <div class="grid sm:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
          <div class="space-y-1">
            <label class="text-slate-500">上下文长度 (-c)</label>
            <select v-model.number="form.ctxSize" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
              <option :value="4096">4096 (4K)</option>
              <option :value="8192">8192 (8K)</option>
              <option :value="32768">32768 (32K)</option>
              <option :value="65536">65536 (64K)</option>
              <option :value="131072">131072 (128K)</option>
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-slate-500">KV Cache 量化</label>
            <select v-model="form.kvQuant" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono">
              <option value="f16">f16 (无损)</option>
              <option value="q8_0">q8_0 (推荐均衡)</option>
              <option value="q4_0">q4_0 (极致省显存)</option>
            </select>
          </div>
          <div class="space-y-1">
            <label class="text-slate-500">并发槽位 (-np)</label>
            <input v-model.number="form.parallelSlots" type="number" min="1" max="32" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
          </div>
          <div class="space-y-1">
            <label class="text-slate-500">额外 CLI 参数</label>
            <input v-model="form.extraArgs" placeholder="--threads 8" class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono" />
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-4">
          <div class="flex items-center gap-3 flex-1 min-w-[220px]">
            <span class="text-slate-500 whitespace-nowrap">GPU 卸载层数 (-ngl):</span>
            <input type="range" min="0" max="99" v-model.number="form.gpuLayers" class="flex-1 accent-indigo-600" />
            <span class="font-mono font-semibold w-14 text-right">{{ form.gpuLayers === 99 ? 'ALL' : form.gpuLayers }}</span>
          </div>
          <label class="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" v-model="form.flashAttn" class="accent-indigo-600" />
            <span>启用 Flash Attention (--flash-attn on)</span>
          </label>
        </div>
      </template>

      <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
        <button
          @click="createInstance(false)"
          class="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500"
        >
          仅保存配置
        </button>
        <button
          @click="createInstance(true)"
          class="px-4 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-500"
        >
          {{ form.mode === 'managed' ? '保存并立即启动 llama-server' : '保存并探测远端节点' }}
        </button>
      </div>
    </div>

    <!-- Live Process Logs Modal -->
    <div v-if="logTarget" class="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div class="bg-slate-950 text-slate-100 border border-slate-800 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
        <div class="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-xs">
          <div class="font-mono font-semibold">llama-server 日志 · {{ logTarget.name }}</div>
          <div class="flex items-center gap-2">
            <button @click="loadLogs(logTarget.id)" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">刷新</button>
            <button @click="logTarget = null" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700">关闭</button>
          </div>
        </div>
        <div class="px-4 py-2 bg-slate-900 border-b border-slate-800 text-[11px] font-mono text-indigo-300 break-all">
          {{ logTarget.runtime.commandPreview }}
        </div>
        <pre class="flex-1 overflow-y-auto subtle-scroll p-4 text-xs font-mono leading-relaxed text-emerald-300/90 whitespace-pre-wrap">{{ logLines.length ? logLines.join('\n') : '(暂无进程日志，点击「启动」后在此实时查看)' }}</pre>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { Play, RefreshCw, Square, Terminal, Trash2 } from 'lucide-vue-next'
import { waiApi, type GgufFileInfo, type KvQuantType, type LlamaInstance, type LlamaRole } from '@/api/wai'
import { useWaiStore } from '@/stores/wai'

const store = useWaiStore()
const scanning = ref(false)
const busyId = ref('')
const logTarget = ref<LlamaInstance | null>(null)
const logLines = ref<string[]>([])

const binPathDraft = ref(store.generalConfig.llamaServerBin)
const ggufDirsDraft = ref(store.generalConfig.ggufDirs.join(';'))

watch(
  () => store.generalConfig,
  (cfg) => {
    binPathDraft.value = cfg.llamaServerBin
    ggufDirsDraft.value = cfg.ggufDirs.join(';')
  },
  { deep: true },
)

const form = reactive({
  name: 'Qwen 本地推理节点',
  mode: 'managed' as 'managed' | 'remote',
  role: 'chat' as LlamaRole,
  port: 8083,
  remoteUrl: 'http://127.0.0.1:8080',
  ggufPath: '',
  mmprojPath: '',
  gpuLayers: 99,
  ctxSize: 32768,
  parallelSlots: 4,
  flashAttn: true,
  kvQuant: 'q8_0' as KvQuantType,
  extraArgs: '',
})

function statusText(s: string) {
  if (s === 'running') return '● 运行中'
  if (s === 'starting') return '◌ 启动中'
  if (s === 'error') return '✕ 异常'
  return '○ 已停止'
}

function statusBadgeClass(s: string) {
  if (s === 'running')
    return 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  if (s === 'starting')
    return 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  if (s === 'error')
    return 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
  return 'border-slate-200 dark:border-slate-700 text-slate-500'
}

async function saveEnginePaths() {
  scanning.value = true
  try {
    const dirs = ggufDirsDraft.value
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
    await store.saveGeneralConfig({
      llamaServerBin: binPathDraft.value.trim() || 'llama-server',
      ggufDirs: dirs,
    })
  } finally {
    scanning.value = false
  }
}

async function refreshScan() {
  scanning.value = true
  try {
    await store.refreshLlamaAndStatus()
    store.showToast(`扫描完成，发现 ${store.ggufFiles.length} 个 GGUF 文件`)
  } finally {
    scanning.value = false
  }
}

function pickGgufForForm(f: GgufFileInfo) {
  form.mode = 'managed'
  if (f.isMmproj) {
    form.mmprojPath = f.path
    form.role = 'vlm'
    store.showToast(`已填入视觉投影文件：${f.name}`)
  } else {
    form.ggufPath = f.path
    form.name = f.name.replace(/\.gguf$/i, '')
    if (/rerank/i.test(f.name)) form.role = 'rerank'
    else if (/embed|bge-m3|nomic|e5/i.test(f.name)) form.role = 'embedding'
    else form.role = 'chat'
    store.showToast(`已将 ${f.name} 填入新建表单`)
  }
}

async function createInstance(startNow: boolean) {
  try {
    const res = await waiApi.createLlamaInstance({ ...form })
    await store.refreshLlamaAndStatus()
    store.showToast(`已创建实例「${res.instance.name}」`)
    if (startNow) {
      if (res.instance.mode === 'managed') {
        await startInst(res.instance.id)
      } else {
        await probeInst(res.instance.id)
      }
    }
  } catch (err: any) {
    store.showToast(`创建失败：${err?.message || err}`)
  }
}

async function startInst(id: string) {
  busyId.value = id
  try {
    const res = await waiApi.startLlamaInstance(id)
    await store.refreshLlamaAndStatus()
    store.showToast(res.runtime.status === 'running' ? 'llama-server 启动成功并已就绪！' : 'llama-server 正在加载模型，可打开日志查看进度')
  } catch (err: any) {
    store.showToast(`启动失败：${err?.message || err}`)
  } finally {
    busyId.value = ''
  }
}

async function stopInst(id: string) {
  busyId.value = id
  try {
    await waiApi.stopLlamaInstance(id)
    await store.refreshLlamaAndStatus()
    store.showToast('已停止 llama-server 实例')
  } finally {
    busyId.value = ''
  }
}

async function probeInst(id: string) {
  busyId.value = id
  try {
    const res = await waiApi.probeLlamaInstance(id)
    await store.refreshLlamaAndStatus()
    store.showToast(res.runtime.status === 'running' ? `节点在线 (${res.runtime.latencyMs}ms)` : `未检测到运行服务：${res.runtime.lastError || '离线'}`)
  } finally {
    busyId.value = ''
  }
}

async function registerModel(id: string) {
  busyId.value = id
  try {
    const res = await waiApi.registerLlamaModel(id)
    await store.refreshLlamaAndStatus()
    store.showToast(res.message)
  } catch (err: any) {
    store.showToast(`同步失败：${err?.message || err}`)
  } finally {
    busyId.value = ''
  }
}

async function removeInst(id: string) {
  await waiApi.deleteLlamaInstance(id)
  await store.refreshLlamaAndStatus()
  store.showToast('已删除实例')
}

async function openLogs(inst: LlamaInstance) {
  logTarget.value = inst
  await loadLogs(inst.id)
}

async function loadLogs(id: string) {
  const res = await waiApi.getLlamaLogs(id)
  logLines.value = res.logs
}
</script>
