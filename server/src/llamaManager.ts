import { spawn, execFile, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { stateStore } from './store.js'
import type {
  GgufFileInfo,
  LlamaInstanceConfig,
  LlamaRole,
  LlamaRuntimeState,
} from './types.js'

const execFileAsync = promisify(execFile)

interface ManagedProcessEntry {
  proc: ChildProcess
  logs: string[]
  runtime: LlamaRuntimeState
}

const MAX_LOG_LINES = 400
const QUANT_REGEX = /(IQ[1-4]_(?:XXS|XS|S|M|NL)|Q[2-8]_[01K](?:_[SML])?|BF16|F16|F32|MXFP4)/i

class LlamaManager {
  private processes = new Map<string, ManagedProcessEntry>()
  private remoteRuntimes = new Map<string, LlamaRuntimeState>()

  getBaseUrl(inst: LlamaInstanceConfig): string {
    if (inst.mode === 'remote' && inst.remoteUrl) {
      return inst.remoteUrl.replace(/\/+$/, '')
    }
    const host = inst.host === '0.0.0.0' ? '127.0.0.1' : inst.host || '127.0.0.1'
    return `http://${host}:${inst.port}`
  }

  buildArgs(inst: LlamaInstanceConfig): string[] {
    const args: string[] = []
    if (inst.ggufPath) args.push('-m', inst.ggufPath)
    if (inst.mmprojPath) args.push('--mmproj', inst.mmprojPath)
    args.push('--host', inst.host || '127.0.0.1')
    args.push('--port', String(inst.port))
    args.push('-ngl', String(inst.gpuLayers))
    args.push('-c', String(inst.ctxSize))
    args.push('-np', String(inst.parallelSlots))

    if (inst.flashAttn) {
      args.push('--flash-attn', 'on')
    }
    if (inst.kvQuant && inst.kvQuant !== 'f16') {
      args.push('--cache-type-k', inst.kvQuant, '--cache-type-v', inst.kvQuant)
    }
    if (inst.role === 'embedding') {
      args.push('--embeddings')
    } else if (inst.role === 'rerank') {
      args.push('--reranking', '--pooling', 'rank')
    }
    if (inst.apiKey) {
      args.push('--api-key', inst.apiKey)
    }
    if (inst.extraArgs && inst.extraArgs.trim()) {
      const extra = inst.extraArgs.match(/(?:[^\s"]+|"[^"]*")+/g) || []
      for (const token of extra) {
        args.push(token.replace(/^"(.*)"$/, '$1'))
      }
    }
    return args
  }

  buildCommandPreview(inst: LlamaInstanceConfig): string {
    const bin = stateStore.get().general.llamaServerBin || 'llama-server'
    if (inst.mode === 'remote') {
      return `remote -> ${this.getBaseUrl(inst)}`
    }
    const quoted = this.buildArgs(inst).map((a) => (/\s/.test(a) ? `"${a}"` : a))
    return `${bin} ${quoted.join(' ')}`
  }

  async checkBinary(): Promise<{
    found: boolean
    binary: string
    resolvedPath?: string
    version?: string
    error?: string
  }> {
    const bin = stateStore.get().general.llamaServerBin || 'llama-server'
    try {
      if (path.isAbsolute(bin) && !fs.existsSync(bin)) {
        return { found: false, binary: bin, error: `指定路径不存在: ${bin}` }
      }
      const { stdout, stderr } = await execFileAsync(bin, ['--version'], {
        timeout: 4000,
        windowsHide: true,
      })
      const output = (stdout || stderr || '').trim().split(/\r?\n/)[0] || 'llama-server'
      return { found: true, binary: bin, resolvedPath: bin, version: output }
    } catch (err: any) {
      return {
        found: false,
        binary: bin,
        error: err?.code === 'ENOENT'
          ? `未找到 ${bin}，请在上方配置 llama-server.exe 绝对路径或加入系统 PATH`
          : String(err?.message || err),
      }
    }
  }

  private inspectGgufHeader(filePath: string): { valid: boolean; version?: number } {
    try {
      const fd = fs.openSync(filePath, 'r')
      try {
        const buf = Buffer.alloc(8)
        const bytes = fs.readSync(fd, buf, 0, 8, 0)
        if (bytes < 8) return { valid: false }
        const magic = buf.subarray(0, 4).toString('ascii')
        if (magic !== 'GGUF') return { valid: false }
        const version = buf.readUInt32LE(4)
        return { valid: true, version }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      return { valid: false }
    }
  }

  scanGgufDirectories(customDirs?: string[]): {
    dirs: Array<{ path: string; exists: boolean; fileCount: number }>
    files: GgufFileInfo[]
  } {
    const dirs = (customDirs && customDirs.length ? customDirs : stateStore.get().general.ggufDirs)
      .map((d) => d.trim())
      .filter(Boolean)

    const dirSummary: Array<{ path: string; exists: boolean; fileCount: number }> = []
    const files: GgufFileInfo[] = []
    const seen = new Set<string>()

    const walk = (currentDir: string, rootDir: string, depth: number) => {
      if (depth > 4) return
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        const fullPath = path.join(currentDir, entry.name)
        if (entry.isDirectory()) {
          walk(fullPath, rootDir, depth + 1)
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) {
          const norm = fullPath.toLowerCase()
          if (seen.has(norm)) continue
          seen.add(norm)
          try {
            const stat = fs.statSync(fullPath)
            const header = this.inspectGgufHeader(fullPath)
            const quantMatch = entry.name.match(QUANT_REGEX)
            files.push({
              name: entry.name,
              path: fullPath,
              dir: rootDir,
              sizeBytes: stat.size,
              sizeGB: Number((stat.size / (1024 ** 3)).toFixed(2)),
              quantization: quantMatch ? quantMatch[1].toUpperCase() : 'UNKNOWN',
              isMmproj: /mmproj/i.test(entry.name),
              validGguf: header.valid,
              ggufVersion: header.version,
              modifiedAt: stat.mtime.toISOString(),
            })
          } catch {
            // ignore unreadable file
          }
        }
      }
    }

    for (const dir of dirs) {
      const exists = fs.existsSync(dir)
      const before = files.length
      if (exists) {
        walk(dir, dir, 0)
      }
      dirSummary.push({ path: dir, exists, fileCount: files.length - before })
    }

    files.sort((a, b) => Number(a.isMmproj) - Number(b.isMmproj) || b.sizeBytes - a.sizeBytes)
    return { dirs: dirSummary, files }
  }

  getRuntime(inst: LlamaInstanceConfig): LlamaRuntimeState {
    const managed = this.processes.get(inst.id)
    if (managed) {
      return {
        ...managed.runtime,
        commandPreview: this.buildCommandPreview(inst),
      }
    }
    const remote = this.remoteRuntimes.get(inst.id)
    if (remote) {
      return {
        ...remote,
        commandPreview: this.buildCommandPreview(inst),
      }
    }
    return {
      status: 'stopped',
      commandPreview: this.buildCommandPreview(inst),
    }
  }

  getLogs(id: string): string[] {
    return this.processes.get(id)?.logs || []
  }

  private pushLog(entry: ManagedProcessEntry, chunk: Buffer | string) {
    const lines = chunk.toString('utf-8').split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      entry.logs.push(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${line}`)
      if (entry.logs.length > MAX_LOG_LINES) {
        entry.logs.shift()
      }
    }
  }

  async startInstance(id: string): Promise<LlamaRuntimeState> {
    const inst = stateStore.get().llamaInstances.find((x) => x.id === id)
    if (!inst) throw new Error(`实例不存在: ${id}`)
    if (inst.mode === 'remote') {
      return this.probeInstance(id)
    }
    if (!inst.ggufPath || !fs.existsSync(inst.ggufPath)) {
      throw new Error(`GGUF 模型文件不存在，请先选择有效的本地 .gguf 文件: ${inst.ggufPath || '(未配置)'}`)
    }

    const existing = this.processes.get(id)
    if (existing && (existing.runtime.status === 'running' || existing.runtime.status === 'starting')) {
      return this.getRuntime(inst)
    }

    const bin = stateStore.get().general.llamaServerBin || 'llama-server'
    const args = this.buildArgs(inst)
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const entry: ManagedProcessEntry = {
      proc: child,
      logs: [`[wAi] 启动命令: ${bin} ${args.join(' ')}`],
      runtime: {
        status: 'starting',
        pid: child.pid,
        startedAt: new Date().toISOString(),
        loadedModel: path.basename(inst.ggufPath),
        totalSlots: inst.parallelSlots,
      },
    }
    this.processes.set(id, entry)

    child.stdout?.on('data', (buf) => this.pushLog(entry, buf))
    child.stderr?.on('data', (buf) => this.pushLog(entry, buf))
    child.on('error', (err) => {
      this.pushLog(entry, `[wAi Error] 进程启动失败: ${err.message}`)
      entry.runtime.status = 'error'
      entry.runtime.lastError = err.message
    })
    child.on('exit', (code, signal) => {
      this.pushLog(entry, `[wAi] 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`)
      if (entry.runtime.status !== 'stopped') {
        entry.runtime.status = code === 0 ? 'stopped' : 'error'
        if (code !== 0) {
          entry.runtime.lastError = `进程异常退出 (exit code ${code})`
        }
      }
      entry.runtime.pid = undefined
    })

    // Poll /health for up to 15 seconds so UI gets immediate readiness feedback
    const baseUrl = this.getBaseUrl(inst)
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (entry.runtime.status === 'error' || entry.runtime.status === 'stopped') break
      const probe = await this.probeUrl(baseUrl, inst.apiKey)
      if (probe.ok) {
        entry.runtime.status = 'running'
        entry.runtime.latencyMs = probe.latencyMs
        entry.runtime.loadedModel = probe.loadedModel || entry.runtime.loadedModel
        entry.runtime.totalSlots = probe.totalSlots || entry.runtime.totalSlots
        break
      }
      await new Promise((r) => setTimeout(r, 700))
    }

    return this.getRuntime(inst)
  }

  async stopInstance(id: string): Promise<LlamaRuntimeState> {
    const inst = stateStore.get().llamaInstances.find((x) => x.id === id)
    const entry = this.processes.get(id)
    if (entry) {
      entry.runtime.status = 'stopped'
      entry.runtime.lastError = undefined
      try {
        entry.proc.kill('SIGTERM')
        setTimeout(() => {
          if (!entry.proc.killed) {
            try { entry.proc.kill('SIGKILL') } catch {}
          }
        }, 2500)
      } catch {
        // ignore
      }
      this.pushLog(entry, '[wAi] 已发送停止信号')
    }
    return inst ? this.getRuntime(inst) : { status: 'stopped' }
  }

  async probeUrl(baseUrl: string, apiKey?: string): Promise<{
    ok: boolean
    status: 'running' | 'starting' | 'error'
    latencyMs?: number
    loadedModel?: string
    totalSlots?: number
    error?: string
  }> {
    const clean = baseUrl.replace(/\/+$/, '')
    const headers: Record<string, string> = {}
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`
    const started = Date.now()

    try {
      const healthRes = await fetch(`${clean}/health`, {
        headers,
        signal: AbortSignal.timeout(3000),
      })
      const latencyMs = Date.now() - started

      if (healthRes.status === 503) {
        return { ok: false, status: 'starting', latencyMs, error: '模型加载中 (503)' }
      }
      if (!healthRes.ok) {
        return { ok: false, status: 'error', latencyMs, error: `HTTP ${healthRes.status}` }
      }

      let loadedModel: string | undefined
      let totalSlots: number | undefined

      try {
        const modelsRes = await fetch(`${clean}/v1/models`, {
          headers,
          signal: AbortSignal.timeout(2500),
        })
        if (modelsRes.ok) {
          const data: any = await modelsRes.json()
          loadedModel = data?.data?.[0]?.id
        }
      } catch {}

      try {
        const propsRes = await fetch(`${clean}/props`, {
          headers,
          signal: AbortSignal.timeout(2500),
        })
        if (propsRes.ok) {
          const props: any = await propsRes.json()
          if (typeof props?.total_slots === 'number') totalSlots = props.total_slots
          if (!loadedModel && props?.model_path) loadedModel = path.basename(props.model_path)
        }
      } catch {}

      return { ok: true, status: 'running', latencyMs, loadedModel, totalSlots }
    } catch (err: any) {
      return {
        ok: false,
        status: 'error',
        error: err?.name === 'TimeoutError' ? '连接超时' : String(err?.message || '无法连接'),
      }
    }
  }

  async probeInstance(id: string): Promise<LlamaRuntimeState> {
    const inst = stateStore.get().llamaInstances.find((x) => x.id === id)
    if (!inst) throw new Error(`实例不存在: ${id}`)

    const probe = await this.probeUrl(this.getBaseUrl(inst), inst.apiKey)
    const managed = this.processes.get(id)
    if (managed) {
      if (probe.ok) {
        managed.runtime.status = 'running'
        managed.runtime.latencyMs = probe.latencyMs
        managed.runtime.loadedModel = probe.loadedModel || managed.runtime.loadedModel
        managed.runtime.totalSlots = probe.totalSlots || managed.runtime.totalSlots
        managed.runtime.lastError = undefined
      } else if (probe.status === 'starting') {
        managed.runtime.status = 'starting'
      } else if (!managed.proc.pid || managed.proc.killed) {
        managed.runtime.status = 'stopped'
      }
      return this.getRuntime(inst)
    }

    const nextRemote: LlamaRuntimeState = {
      status: probe.ok ? 'running' : probe.status === 'starting' ? 'starting' : 'stopped',
      latencyMs: probe.latencyMs,
      loadedModel: probe.loadedModel,
      totalSlots: probe.totalSlots,
      lastError: probe.ok ? undefined : probe.error,
    }
    this.remoteRuntimes.set(id, nextRemote)
    return this.getRuntime(inst)
  }

  private mapWeKnoraModelType(role: LlamaRole): string {
    switch (role) {
      case 'embedding': return 'Embedding'
      case 'rerank': return 'Rerank'
      case 'vlm': return 'VLLM'
      default: return 'KnowledgeQA'
    }
  }

  async registerToWeKnora(id: string, authHeader?: string): Promise<{
    success: boolean
    modelId?: string
    message: string
  }> {
    const state = stateStore.get()
    const inst = state.llamaInstances.find((x) => x.id === id)
    if (!inst) throw new Error(`实例不存在: ${id}`)

    const runtime = await this.probeInstance(id)
    const modelName =
      runtime.loadedModel ||
      (inst.ggufPath ? path.basename(inst.ggufPath, '.gguf') : inst.name)

    const baseUrl = `${this.getBaseUrl(inst)}/v1`
    const weknoraUrl = state.general.weknoraApiUrl.replace(/\/+$/, '')

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (authHeader) {
      headers['Authorization'] = authHeader
    } else if (state.general.weknoraApiKey) {
      headers['X-API-Key'] = state.general.weknoraApiKey
    }

    const payload = {
      name: modelName,
      display_name: `${inst.name} (llama.cpp)`,
      type: this.mapWeKnoraModelType(inst.role),
      source: 'remote',
      description: `Managed by wAi llama.cpp Engine Platform (${baseUrl})`,
      parameters: {
        base_url: baseUrl,
        api_key: inst.apiKey || 'llama-local',
        provider: 'generic',
        interface_type: 'openai',
        context_window: inst.ctxSize,
        supports_vision: inst.role === 'vlm' || Boolean(inst.mmprojPath),
      },
    }

    try {
      const res = await fetch(`${weknoraUrl}/api/v1/models`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      })
      const json: any = await res.json().catch(() => ({}))
      if (!res.ok || json?.success === false) {
        return {
          success: false,
          message: json?.message || json?.error || `模型库服务返回 HTTP ${res.status}`,
        }
      }
      const modelId = json?.data?.id || json?.id || 'registered'
      stateStore.update((draft) => {
        const target = draft.llamaInstances.find((x) => x.id === id)
        if (target) {
          target.registeredWeKnoraModelId = String(modelId)
          target.updatedAt = new Date().toISOString()
        }
      })
      return {
        success: true,
        modelId: String(modelId),
        message: `已成功注册「${payload.display_name}」至模型库`,
      }
    } catch (err: any) {
      return {
        success: false,
        message: `无法连接核心引擎服务 (${weknoraUrl})：${err?.message || err}`,
      }
    }
  }

  shutdownAll() {
    for (const [, entry] of this.processes.entries()) {
      try {
        entry.runtime.status = 'stopped'
        entry.proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
  }
}

export const llamaManager = new LlamaManager()
