import path from 'node:path'
import { parseAttachmentBuffer, verifyFileMagicBytes } from './attachments/attachmentService.js'
import { embedTexts, splitTextIntoChunks } from './ragEngine.js'
import { circuitBreakers, withRetry } from './resilience.js'
import { securityPolicy } from './security/policyEngine.js'
import { repo } from './store.js'
import type { CloudConnectorConfig, DocumentAcl, KnowledgeChunkRecord, KnowledgeDocRecord } from './types.js'

interface FetchedRemoteDoc {
  externalId: string
  title: string
  content: string
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const MAX_REMOTE_DOC_BYTES = 15 * 1024 * 1024 // 15 MB
const MAX_REDIRECT_HOPS = 4

export interface ExtractedUrlDocument {
  url: string
  finalUrl: string
  title: string
  folderPath: string
  content: string
  contentType: string
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

function deriveUrlTitle(finalUrl: string, contentDisposition: string | null, htmlTitle?: string): string {
  if (htmlTitle && htmlTitle.trim()) {
    return decodeHtmlEntities(htmlTitle).slice(0, 100)
  }
  if (contentDisposition) {
    const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;\r\n]+)/i)
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1]).slice(0, 100)
      } catch {}
    }
    const plainMatch = contentDisposition.match(/filename="?([^";\r\n]+)"?/i)
    if (plainMatch?.[1]) {
      return plainMatch[1].trim().slice(0, 100)
    }
  }
  try {
    const u = new URL(finalUrl)
    const seg = u.pathname.split('/').filter(Boolean).pop()
    if (seg) {
      return decodeURIComponent(seg).slice(0, 100)
    }
    return u.hostname
  } catch {
    return finalUrl.replace(/^https?:\/\//i, '').slice(0, 80)
  }
}

/**
 * Safely fetches and extracts text from an HTTP/HTTPS document URL.
 * Validates SSRF destination policy on the initial URL AND every redirect hop.
 * Supports HTML pages, Markdown/plain text/JSON/CSV, and downloadable PDF/DOCX/XLSX/PPTX files.
 */
export async function fetchAndExtractWebDocument(
  rawUrl: string,
  opts: { isSuperAdmin: boolean },
): Promise<ExtractedUrlDocument> {
  const trimmed = rawUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('链接格式无效，仅支持以 http:// 或 https:// 开头的文档链接')
  }

  let currentUrl = trimmed
  let response: Response | null = null

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const check = await securityPolicy.validateEndpointDestination(currentUrl, {
      isSuperAdmin: opts.isSuperAdmin,
    })
    if (!check.allowed) {
      throw new Error(check.reason || '安全策略已拦截该目标地址')
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'wAi-Knowledge-Sync/1.0',
        Accept: 'text/html,text/markdown,text/plain,application/pdf,application/json,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(15_000),
    })

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) throw new Error(`HTTP ${res.status} 重定向缺少 Location 头`)
      currentUrl = new URL(loc, currentUrl).toString()
      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error(`重定向次数超过上限 (${MAX_REDIRECT_HOPS})`)
      }
      continue
    }

    if (!res.ok) {
      throw new Error(`抓取失败: HTTP ${res.status}`)
    }
    response = res
    break
  }

  if (!response) {
    throw new Error('无法获取远端文档响应')
  }

  const contentLength = Number(response.headers.get('content-length') || 0)
  if (contentLength > MAX_REMOTE_DOC_BYTES) {
    throw new Error(`远端文档体积超出安全上限 (${Math.round(MAX_REMOTE_DOC_BYTES / 1024 / 1024)} MB)`)
  }

  const arrayBuf = await response.arrayBuffer()
  const buf = Buffer.from(arrayBuf)
  if (buf.length === 0) {
    throw new Error('远端文档返回内容为空')
  }
  if (buf.length > MAX_REMOTE_DOC_BYTES) {
    throw new Error(`远端文档体积超出安全上限 (${Math.round(MAX_REMOTE_DOC_BYTES / 1024 / 1024)} MB)`)
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const contentDisposition = response.headers.get('content-disposition')
  const parsedFinal = new URL(currentUrl)
  const urlExt = path.extname(parsedFinal.pathname).toLowerCase()
  const folderPath = `/云端链接/${parsedFinal.hostname}`

  // Detect downloadable binary Office/PDF documents
  let detectedBinaryExt = ''
  if (contentType.includes('application/pdf') || urlExt === '.pdf') {
    detectedBinaryExt = '.pdf'
  } else if (
    contentType.includes('wordprocessingml.document') ||
    urlExt === '.docx'
  ) {
    detectedBinaryExt = '.docx'
  } else if (
    contentType.includes('spreadsheetml.sheet') ||
    urlExt === '.xlsx'
  ) {
    detectedBinaryExt = '.xlsx'
  } else if (
    contentType.includes('presentationml.presentation') ||
    urlExt === '.pptx'
  ) {
    detectedBinaryExt = '.pptx'
  }

  if (detectedBinaryExt) {
    const magic = verifyFileMagicBytes(buf, detectedBinaryExt)
    if (!magic.valid) {
      throw new Error(`远端文件校验未通过：${magic.reason}`)
    }
    const baseTitle = deriveUrlTitle(currentUrl, contentDisposition)
    const filename = baseTitle.toLowerCase().endsWith(detectedBinaryExt)
      ? baseTitle
      : `${baseTitle}${detectedBinaryExt}`
    const content = await parseAttachmentBuffer(buf, filename, contentType || 'application/octet-stream')
    if (!content.trim()) throw new Error('远端文档未提取到有效正文')
    return {
      url: trimmed,
      finalUrl: currentUrl,
      title: filename,
      folderPath,
      content: content.trim(),
      contentType: contentType || detectedBinaryExt,
    }
  }

  // Text / HTML / Markdown / JSON / CSV
  const rawText = buf.toString('utf8')
  const isHtml =
    contentType.includes('text/html') ||
    contentType.includes('application/xhtml') ||
    /<!doctype\s+html|<html[\s>]|<body[\s>]/i.test(rawText.slice(0, 2000))

  if (isHtml) {
    const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const title = deriveUrlTitle(currentUrl, contentDisposition, titleMatch?.[1])
    const content = stripHtml(rawText)
    if (!content) throw new Error('抓取页面正文为空（可能是纯客户端渲染或需要登录鉴权）')
    return {
      url: trimmed,
      finalUrl: currentUrl,
      title,
      folderPath,
      content,
      contentType: contentType || 'text/html',
    }
  }

  const content = rawText.trim()
  if (!content) throw new Error('远端文档内容为空')
  const title = deriveUrlTitle(currentUrl, contentDisposition)
  return {
    url: trimmed,
    finalUrl: currentUrl,
    title,
    folderPath,
    content,
    contentType: contentType || 'text/plain',
  }
}

async function fetchJsonWithGuard(service: string, url: string, headers: Record<string, string>, init?: RequestInit) {
  return circuitBreakers.execute(service, () =>
    withRetry(async () => {
      const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`)
      return res.json()
    }, { maxAttempts: 2 }),
  )
}

async function fetchTextWithGuard(service: string, url: string, headers: Record<string, string>) {
  return circuitBreakers.execute(service, () =>
    withRetry(async () => {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`)
      return res.text()
    }, { maxAttempts: 2 }),
  )
}

async function pullFromConnector(conn: CloudConnectorConfig): Promise<FetchedRemoteDoc[]> {
  const service = `cloud:${conn.type}`

  if (conn.type === 'github') {
    const repoSlug = (conn.targetRef || '').trim()
    if (!repoSlug || !repoSlug.includes('/')) {
      throw new Error('请在「目标仓库/空间」填写 GitHub 仓库路径（如 owner/repo）')
    }
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'wAi-Knowledge-Sync',
    }
    if (conn.token) headers['Authorization'] = `Bearer ${conn.token}`
    const base = (conn.endpoint || 'https://api.github.com').replace(/\/+$/, '')

    const docs: FetchedRemoteDoc[] = []
    // Pull README.md
    const readme: any = await fetchJsonWithGuard(service, `${base}/repos/${repoSlug}/readme`, headers)
    if (readme?.content) {
      const md = Buffer.from(String(readme.content).replace(/\n/g, ''), 'base64').toString('utf-8')
      docs.push({ externalId: `${repoSlug}/README.md`, title: `${repoSlug} - README.md`, content: md })
    }
    // Pull docs/ folder markdown files if present
    try {
      const entries: any = await fetchJsonWithGuard(service, `${base}/repos/${repoSlug}/contents/docs`, headers)
      if (Array.isArray(entries)) {
        for (const item of entries.filter((e: any) => e.type === 'file' && /\.md$/i.test(e.name)).slice(0, 8)) {
          if (item.download_url) {
            const text = await fetchTextWithGuard(service, item.download_url, headers)
            docs.push({ externalId: `${repoSlug}/docs/${item.name}`, title: `${repoSlug} - ${item.name}`, content: text })
          }
        }
      }
    } catch {
      // docs/ directory is optional
    }
    return docs
  }

  if (conn.type === 'gitlab') {
    if (!conn.targetRef) throw new Error('请填写 GitLab 项目 ID 或 URL 编码路径')
    const base = (conn.endpoint || 'https://gitlab.com/api/v4').replace(/\/+$/, '')
    const headers: Record<string, string> = {}
    if (conn.token) headers['PRIVATE-TOKEN'] = conn.token
    const proj = encodeURIComponent(conn.targetRef)
    const tree: any = await fetchJsonWithGuard(service, `${base}/projects/${proj}/repository/tree?recursive=true&per_page=20`, headers)
    const docs: FetchedRemoteDoc[] = []
    if (Array.isArray(tree)) {
      for (const f of tree.filter((x: any) => x.type === 'blob' && /\.md$/i.test(x.path)).slice(0, 8)) {
        const raw = await fetchTextWithGuard(
          service,
          `${base}/projects/${proj}/repository/files/${encodeURIComponent(f.path)}/raw?ref=main`,
          headers,
        )
        docs.push({ externalId: f.path, title: f.name, content: raw })
      }
    }
    return docs
  }

  if (conn.type === 'notion') {
    if (!conn.token) throw new Error('请先配置 Notion Integration Token')
    const headers = {
      Authorization: `Bearer ${conn.token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    }
    const base = (conn.endpoint || 'https://api.notion.com/v1').replace(/\/+$/, '')
    const search: any = await fetchJsonWithGuard(service, `${base}/search`, headers, {
      method: 'POST',
      body: JSON.stringify({ filter: { value: 'page', property: 'object' }, page_size: 8 }),
    })
    const docs: FetchedRemoteDoc[] = []
    for (const page of search?.results || []) {
      const titleProp = Object.values(page.properties || {}).find((p: any) => p?.type === 'title') as any
      const title = titleProp?.title?.map((t: any) => t.plain_text).join('') || page.id
      const blocks: any = await fetchJsonWithGuard(service, `${base}/blocks/${page.id}/children?page_size=50`, headers)
      const lines: string[] = []
      for (const blk of blocks?.results || []) {
        const rich = blk[blk.type]?.rich_text
        if (Array.isArray(rich)) {
          const line = rich.map((r: any) => r.plain_text).join('')
          if (line.trim()) lines.push(line.trim())
        }
      }
      if (lines.length) docs.push({ externalId: page.id, title, content: lines.join('\n\n') })
    }
    return docs
  }

  if (conn.type === 'confluence') {
    if (!conn.endpoint || !conn.token) throw new Error('请配置 Confluence 地址与 PAT Token')
    const base = conn.endpoint.replace(/\/+$/, '')
    const spaceParam = conn.targetRef ? `&spaceKey=${encodeURIComponent(conn.targetRef)}` : ''
    const data: any = await fetchJsonWithGuard(
      service,
      `${base}/rest/api/content?limit=8&expand=body.storage${spaceParam}`,
      { Authorization: `Bearer ${conn.token}`, Accept: 'application/json' },
    )
    return (data?.results || []).map((p: any) => ({
      externalId: String(p.id),
      title: String(p.title || p.id),
      content: stripHtml(String(p.body?.storage?.value || '')),
    })).filter((d: FetchedRemoteDoc) => d.content.length > 0)
  }

  if (conn.type === 'yuque') {
    if (!conn.token || !conn.targetRef) throw new Error('请配置语雀 Token 与知识库路径（如 group/book）')
    const base = (conn.endpoint || 'https://www.yuque.com/api/v2').replace(/\/+$/, '')
    const headers = { 'X-Auth-Token': conn.token, 'User-Agent': 'wAi-Knowledge-Sync' }
    const list: any = await fetchJsonWithGuard(service, `${base}/repos/${conn.targetRef}/docs`, headers)
    const docs: FetchedRemoteDoc[] = []
    for (const item of (list?.data || []).slice(0, 8)) {
      const detail: any = await fetchJsonWithGuard(service, `${base}/repos/${conn.targetRef}/docs/${item.slug}`, headers)
      const body = String(detail?.data?.body || '').trim()
      if (body) docs.push({ externalId: String(item.id), title: String(item.title || item.slug), content: body })
    }
    return docs
  }

  if (conn.type === 'feishu') {
    if (!conn.token || !conn.targetRef) {
      throw new Error('请配置飞书 tenant_access_token 与文档 ID (document_id)')
    }
    const base = (conn.endpoint || 'https://open.feishu.cn/open-apis').replace(/\/+$/, '')
    const raw: any = await fetchJsonWithGuard(
      service,
      `${base}/docx/v1/documents/${encodeURIComponent(conn.targetRef)}/raw_content`,
      { Authorization: `Bearer ${conn.token}` },
    )
    const content = String(raw?.data?.content || '').trim()
    if (!content) throw new Error('飞书文档返回内容为空')
    return [{ externalId: conn.targetRef, title: `飞书文档 ${conn.targetRef}`, content }]
  }

  if (conn.type === 'web_url') {
    const url = (conn.targetRef || conn.endpoint || '').trim()
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('请填写合法的网页或在线文档 URL（以 http:// 或 https:// 开头）')
    }
    const raw = await fetchTextWithGuard(service, url, { 'User-Agent': 'wAi-Knowledge-Sync/1.0' })
    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    const title = titleMatch ? titleMatch[1].trim().slice(0, 80) : url.replace(/^https?:\/\//, '').slice(0, 60)
    const content = /<html|<body|<div/i.test(raw) ? stripHtml(raw) : raw.trim()
    if (!content) throw new Error('抓取页面正文为空')
    return [{ externalId: url, title, content }]
  }

  throw new Error(`连接器 ${conn.name} 需先填写完整的 API Endpoint、目标文档 ID 与授权 Token`)
}

/**
 * Executes a real cloud document sync job: fetches remote documents, splits into chunks,
 * computes dense embeddings, tags with connector's default department + security level ACL,
 * and persists into SQLite / PostgreSQL!
 */
export async function executeCloudSyncJob(
  connectorId: string,
  actorId: string,
  actorName: string,
  reportProgress: (pct: number) => Promise<void>,
): Promise<Record<string, unknown>> {
  const connectors = await repo.getCloudConnectors()
  const conn = connectors.find((c) => c.id === connectorId)
  if (!conn) throw new Error(`云端连接器不存在: ${connectorId}`)

  await reportProgress(20)
  let fetched: FetchedRemoteDoc[]
  try {
    fetched = await pullFromConnector(conn)
  } catch (err: any) {
    conn.status = 'error'
    conn.lastError = String(err?.message || err)
    await repo.setCloudConnectors(connectors)
    throw err
  }

  await reportProgress(55)
  let importedChunks = 0

  for (const item of fetched) {
    const docId = `doc-cloud-${conn.type}-${Buffer.from(item.externalId).toString('base64url').slice(0, 20)}`
    const chunkTexts = splitTextIntoChunks(item.content, 650, 80)
    if (!chunkTexts.length) continue

    const { vectors, modelLabel } = await embedTexts(chunkTexts)
    const acl: DocumentAcl = {
      visibility: conn.defaultSecurityLevel === 1 ? 'public' : 'department',
      securityLevel: conn.defaultSecurityLevel || 2,
      allowDepts: [conn.defaultDeptId || 'dept-rd'],
      sharedDepts: [],
      sharedPermission: 'ai_cite_only',
      allowUsers: [],
      denyUsers: [],
      shareExpiresAt: null,
      dlp: {
        maxQuoteCharsPerTurn: 180,
        maxCumulativeRevealChars: 520,
        redactSensitiveFields: true,
        shareableSummaryOnly: false,
        shareableSummary: '',
      },
    }

    const doc: KnowledgeDocRecord = {
      id: docId,
      kbId: 'kb-1',
      folderPath: conn.name,
      name: item.title,
      origin: 'cloud',
      platform: conn.name,
      parser: '云端 API 实时同步',
      chunkMode: conn.defaultChunkMode || 'acl',
      ownerId: actorId,
      ownerName: actorName,
      ownerDeptId: conn.defaultDeptId || 'dept-rd',
      status: 'ready',
      chunkCount: chunkTexts.length,
      acl,
      updatedAt: new Date().toISOString(),
    }

    const chunks: KnowledgeChunkRecord[] = chunkTexts.map((txt, idx) => ({
      id: `chk-${docId}-${idx + 1}`,
      docId,
      kbId: 'kb-1',
      chunkIndex: idx,
      page: `Sec.${idx + 1}`,
      content: txt,
      chunkMode: doc.chunkMode,
      acl,
      embedding: vectors[idx],
      embeddingModel: modelLabel,
    }))

    await repo.upsertDocument(doc)
    await repo.replaceDocumentChunks(docId, doc.name, chunks)
    importedChunks += chunks.length
  }

  conn.status = 'connected'
  conn.enabled = true
  conn.lastError = undefined
  conn.syncedDocs = fetched.length
  conn.lastSyncAt = new Date().toISOString()
  await repo.setCloudConnectors(connectors)
  await repo.addAudit(
    actorId,
    actorName,
    'cloud.sync',
    conn.name,
    `成功拉取 ${fetched.length} 篇云端文档，生成 ${importedChunks} 个向量切片`,
  )

  return { connector: conn.name, syncedDocs: fetched.length, importedChunks }
}
