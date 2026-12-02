import type { Request, Response } from 'express'
import { Readable } from 'node:stream'
import { stateStore } from './store.js'

export async function checkWeKnoraHealth(): Promise<{
  connected: boolean
  url: string
  latencyMs?: number
  error?: string
}> {
  const url = stateStore.get().general.weknoraApiUrl.replace(/\/+$/, '')
  const start = Date.now()
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2500) })
    const latencyMs = Date.now() - start
    return {
      connected: res.ok,
      url,
      latencyMs,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    }
  } catch (err: any) {
    return {
      connected: false,
      url,
      error: err?.name === 'TimeoutError' ? '连接超时' : '核心引擎服务未启动',
    }
  }
}

export async function proxyToWeKnora(req: Request, res: Response) {
  const { weknoraApiUrl, weknoraApiKey } = stateStore.get().general
  const targetBase = weknoraApiUrl.replace(/\/+$/, '')
  const targetUrl = `${targetBase}${req.originalUrl}`

  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (!value) continue
    const lower = key.toLowerCase()
    if (['host', 'connection', 'content-length'].includes(lower)) continue
    headers.set(key, Array.isArray(value) ? value.join(', ') : value)
  }
  if (weknoraApiKey && !headers.has('authorization') && !headers.has('x-api-key')) {
    if (weknoraApiKey.startsWith('Bearer ')) {
      headers.set('authorization', weknoraApiKey)
    } else {
      headers.set('x-api-key', weknoraApiKey)
    }
  }

  try {
    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase())
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: hasBody ? (req as any) : undefined,
      // @ts-ignore Node fetch duplex option for streaming request bodies
      duplex: hasBody ? 'half' : undefined,
    })

    res.status(upstream.status)
    upstream.headers.forEach((v, k) => {
      if (['transfer-encoding', 'content-encoding'].includes(k.toLowerCase())) return
      res.setHeader(k, v)
    })

    if (upstream.body) {
      const nodeStream = Readable.fromWeb(upstream.body as any)
      nodeStream.pipe(res)
    } else {
      res.end()
    }
  } catch (err: any) {
    res.status(502).json({
      success: false,
      offline: true,
      message: `核心引擎服务不可达 (${targetBase})：${err?.message || err}`,
    })
  }
}
