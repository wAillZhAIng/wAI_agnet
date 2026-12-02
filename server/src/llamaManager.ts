import { spawn, execFile, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { repo } from './store.js'
import type {
  GgufFileInfo,
  LlamaInstanceConfig,
  LlamaRole,
  LlamaRuntimeState,
  ModelConfigRecord,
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

    if (inst.flashAttn) args.push('--flash-attn', 'on')
    if (inst.kvQuant && inst.kvQuant !== 'f16') {
      args.push('--cache-type-k', inst.kvQuant, '--cache-type-v', inst.kvQuant)
    }
    if (inst.role === 'embedding') {
      args.push('--embeddings')
    } else if (inst.role === 'rerank') {
      args.push('--reranking', '--pooling', 'rank')
    }
    if (inst.apiKey) args.push('--api-key', inst.apiKey)
    if (inst.extraArgs && inst.extraArgs.trim()) {
      const extra = inst.extraArgs.match(/(?:[^\s"]+|"[^"]*")+/g) || []
      for (const token of extra) args.push(token.replace(/^"(.*)"$/, '$1'))
    }
    return args
  }

  async buildCommandPreview(inst: LlamaInstanceConfig): Promise<string> {
    const general = await repo.getGeneral()
    const bin = general.llamaServerBin || 'llama-server'
    if (inst.mode === 'remote') return `remote -> ${this.getBaseUrl(inst)}`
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
    const general = await repo.getGeneral()
    const bin = general.llamaServerBin || 'llama-server'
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
        error:
          err?.code === 'ENOENT'
            ? `未找到 ${bin}，请在设置中配置 llama-server 绝对路径或加入系统 PATH`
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
        if (buf.subarray(0, 4).toString('ascii') !== 'GGUF') return { valid: false }
        return { valid: true, version: buf.readUInt32LE(4) }
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      return { valid: false }
    }
  }

  async scanGgufDirectories(customDirs?: string[]): Promise<{
    dirs: Array<{ path: string; exists: boolean; fileCount: number }>
    files: GgufFileInfo[]
  }> {
    const general = await repo.getGeneral()
    const dirs = (customDirs && customDirs.length ? customDirs : general.ggufDirs)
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
              sizeGB: Number((stat.size / 1024 ** 3).toFixed(2)),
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
      if (exists) walk(dir, dir, 0)
      dirSummary.push({ path: dir, exists, fileCount: files.length - before })
    }

    files.sort((a, b) => Number(a.isMmproj) - Number(b.isMmproj) || b.sizeBytes - a.sizeBytes)
    return { dirs: dirSummary, files }
  }

  async getRuntime(inst: LlamaInstanceConfig): Promise<LlamaRuntimeState> {
    const commandPreview = await this.buildCommandPreview(inst)
    const managed = this.processes.get(inst.id)
    if (managed) return { ...managed.runtime, commandPreview }
    const remote = this.remoteRuntimes.get(inst.id)
    if (remote) return { ...remote, commandPreview }
    return { status: 'stopped', commandPreview }
  }

  getRuntimeSync(instId: string): LlamaRuntimeState {
    return this.processes.get(instId)?.runtime || this.remoteRuntimes.get(instId) || { status: 'stopped' }
  }

  getLogs(id: string): string[] {
    return this.processes.get(id)?.logs || []
  }

  private pushLog(entry: ManagedProcessEntry, chunk: Buffer | string) {
    const lines = chunk.toString('utf-8').split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      entry.logs.push(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${line}`)
      if (entry.logs.length > MAX_LOG_LINES) entry.logs.shift()
    }
  }

  async findRunningByRole(role: LlamaRole): Promise<LlamaInstanceConfig | undefined> {
    const instances = await repo.getLlamaInstances()
    return instances.find((i) => i.role === role && this.getRuntimeSync(i.id).status === 'running')
  }

  async startInstance(id: string): Promise<LlamaRuntimeState> {
    const instances = await repo.getLlamaInstances()
    const inst = instances.find((x) => x.id === id)
    if (!inst) throw new Error(`实例不存在: ${id}`)
    if (inst.mode === 'remote') return this.probeInstance(id)
    if (!inst.ggufPath || !fs.existsSync(inst.ggufPath)) {
      throw new Error(`GGUF 模型文件不存在，请先选择有效的本地 .gguf 文件: ${inst.ggufPath || '(未配置)'}`)
    }

    const existing = this.processes.get(id)
    if (existing && (existing.runtime.status === 'running' || existing.runtime.status === 'starting')) {
      return this.getRuntime(inst)
    }

    const general = await repo.getGeneral()
    const bin = general.llamaServerBin || 'llama-server'
    const args = this.buildArgs(inst)
    const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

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
        if (code !== 0) entry.runtime.lastError = `进程异常退出 (exit code ${code})`
      }
      entry.runtime.pid = undefined
    })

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
    const instances = await repo.getLlamaInstances()
    const inst = instances.find((x) => x.id === id)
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
      } catch {}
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
      const healthRes = await fetch(`${clean}/health`, { headers, signal: AbortSignal.timeout(3000) })
      const latencyMs = Date.now() - started
      if (healthRes.status === 503) return { ok: false, status: 'starting', latencyMs, error: '模型加载中 (503)' }
      if (!healthRes.ok) return { ok: false, status: 'error', latencyMs, error: `HTTP ${healthRes.status}` }

      let loadedModel: string | undefined
      let totalSlots: number | undefined
      try {
        const modelsRes = await fetch(`${clean}/v1/models`, { headers, signal: AbortSignal.timeout(2000) })
        if (modelsRes.ok) {
          const data: any = await modelsRes.json()
          loadedModel = data?.data?.[0]?.id
        }
      } catch {}
      try {
        const propsRes = await fetch(`${clean}/props`, { headers, signal: AbortSignal.timeout(2000) })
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
    const instances = await repo.getLlamaInstances()
    const inst = instances.find((x) => x.id === id)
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

    this.remoteRuntimes.set(id, {
      status: probe.ok ? 'running' : probe.status === 'starting' ? 'starting' : 'stopped',
      latencyMs: probe.latencyMs,
      loadedModel: probe.loadedModel,
      totalSlots: probe.totalSlots,
      lastError: probe.ok ? undefined : probe.error,
    })
    return this.getRuntime(inst)
  }

  private mapModelType(role: LlamaRole): ModelConfigRecord['type'] {
    if (role === 'embedding') return 'Embedding'
    if (role === 'rerank') return 'Rerank'
    if (role === 'vlm') return 'VLM'
    return 'Chat'
  }

  /** Registers this llama.cpp instance directly into wAi's persistent SQL model catalog */
  async registerToModelCatalog(id: string): Promise<{ success: boolean; modelId: string; message: string }> {
    const instances = await repo.getLlamaInstances()
    const inst = instances.find((x) => x.id === id)
    if (!inst) throw new Error(`实例不存在: ${id}`)

    const runtime = await this.probeInstance(id)
    const modelName =
      runtime.loadedModel || (inst.ggufPath ? path.basename(inst.ggufPath, '.gguf') : inst.name)
    const endpoint = `${this.getBaseUrl(inst)}/v1`
    const type = this.mapModelType(inst.role)
    const modelId = inst.registeredModelId || `m-llama-${inst.id}`

    const existing = await repo.findModel(modelId)
    const models = await repo.listModels()
    const record: ModelConfigRecord = {
      id: modelId,
      name: modelName,
      type,
      source: 'llama.cpp',
      endpoint,
      modelId: modelName,
      apiKey: inst.apiKey || '',
      isExternal: false,
      ctxSize: inst.ctxSize,
      capabilities: existing?.capabilities || {
        chat: type === 'Chat' || type === 'VLM',
        functionCalling: false,
        structuredOutput: false,
        thinking: false,
        vision: type === 'VLM',
        contextWindow: inst.ctxSize,
        verified: false,
        online: runtime.status === 'running',
      },
      isDefault: existing ? existing.isDefault : !models.some((m) => m.type === type && m.isDefault),
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    await repo.upsertModel(record)

    inst.registeredModelId = modelId
    inst.updatedAt = new Date().toISOString()
    await repo.setLlamaInstances(instances)

    return {
      success: true,
      modelId,
      message: `已将「${modelName} (${type})」注册至 wAi 模型库`,
    }
  }

  shutdownAll() {
    for (const [, entry] of this.processes.entries()) {
      try {
        entry.runtime.status = 'stopped'
        entry.proc.kill('SIGTERM')
      } catch {}
    }
  }
}

export const llamaManager = new LlamaManager()
