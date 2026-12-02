import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { extractText } from 'unpdf'
import { repo } from '../store.js'
import { tokenManager } from '../tokenizer.js'
import type { AttachmentRecord, WaiUserRecord } from '../types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const UPLOAD_ROOT = path.resolve(__dirname, '../../../data/uploads')

export const SUPPORTED_ATTACHMENT_EXTENSIONS = new Set([
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.md',
  '.txt',
  '.csv',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
])

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(w:p|a:p|row|si|t)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseOfficeZip(buffer: Buffer, ext: string): string {
  const zip = new AdmZip(buffer)
  const entries = zip.getEntries()
  const parts: string[] = []

  if (ext === '.docx') {
    const docEntry = entries.find((e) => e.entryName === 'word/document.xml')
    if (docEntry) parts.push(stripXmlTags(docEntry.getData().toString('utf8')))
  } else if (ext === '.pptx') {
    const slides = entries
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }))
    for (let i = 0; i < slides.length; i++) {
      const txt = stripXmlTags(slides[i].getData().toString('utf8'))
      if (txt) parts.push(`【幻灯片 ${i + 1}】\n${txt}`)
    }
  } else if (ext === '.xlsx') {
    const sharedEntry = entries.find((e) => e.entryName === 'xl/sharedStrings.xml')
    const sharedStrings: string[] = []
    if (sharedEntry) {
      const xml = sharedEntry.getData().toString('utf8')
      const matches = xml.match(/<si[\s\S]*?<\/si>/gi) || []
      for (const m of matches) sharedStrings.push(stripXmlTags(m))
    }
    const sheets = entries
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.entryName))
      .sort((a, b) => a.entryName.localeCompare(b.entryName, undefined, { numeric: true }))
    for (let i = 0; i < sheets.length; i++) {
      const xml = sheets[i].getData().toString('utf8')
      const cells: string[] = []
      const cellMatches = xml.match(/<c\b[^>]*>[\s\S]*?<\/c>/gi) || []
      for (const cm of cellMatches) {
        const isShared = /t="s"/i.test(cm)
        const vMatch = cm.match(/<v>([\s\S]*?)<\/v>/i)
        const tMatch = cm.match(/<t[^>]*>([\s\S]*?)<\/t>/i)
        if (isShared && vMatch) {
          const idx = Number(vMatch[1])
          if (sharedStrings[idx] !== undefined) cells.push(sharedStrings[idx])
        } else if (tMatch) {
          cells.push(tMatch[1].trim())
        } else if (vMatch) {
          cells.push(vMatch[1].trim())
        }
      }
      if (cells.length) parts.push(`【工作表 ${i + 1}】\n${cells.join(' | ')}`)
    }
    if (!parts.length && sharedStrings.length) {
      parts.push(sharedStrings.join(' | '))
    }
  }
  return parts.join('\n\n').trim()
}

export async function parseAttachmentBuffer(buffer: Buffer, filename: string, mimeType: string): Promise<string> {
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.md' || ext === '.txt' || ext === '.csv' || ext === '.json') {
    return buffer.toString('utf8').trim()
  }
  if (ext === '.pdf') {
    try {
      const result = await extractText(new Uint8Array(buffer), { mergePages: true })
      const text = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text || '')
      return text.trim() || `（PDF 文件《${filename}》未提取到可选中文本，可能为扫描件）`
    } catch (err: any) {
      return `（PDF 文件《${filename}》文本解析失败: ${err?.message || err}）`
    }
  }
  if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') {
    try {
      const text = parseOfficeZip(buffer, ext)
      return text || `（办公文档《${filename}》内容为空）`
    } catch (err: any) {
      return `（办公文档《${filename}》解析失败: ${err?.message || err}）`
    }
  }
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || mimeType.startsWith('image/')) {
    return `[图片附件: ${filename} (${Math.round(buffer.length / 1024)} KB) — 支持多模态 VLM 视觉模型识别]`
  }
  return buffer.toString('utf8').slice(0, 8000).trim()
}

export async function saveAndParseAttachment(params: {
  user: WaiUserRecord
  sessionId?: string
  filename: string
  mimeType: string
  buffer: Buffer
}): Promise<AttachmentRecord> {
  const { user, sessionId, filename, mimeType, buffer } = params
  const ext = path.extname(filename).toLowerCase()
  if (!SUPPORTED_ATTACHMENT_EXTENSIONS.has(ext)) {
    throw new Error(
      `暂不支持该文件格式 (${ext || '未知'})，支持：PDF / DOCX / XLSX / PPTX / MD / TXT / CSV / JSON / PNG / JPG`,
    )
  }

  fs.mkdirSync(UPLOAD_ROOT, { recursive: true })
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  const id = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  const safeFile = `${id}${ext}`
  const storagePath = path.join(UPLOAD_ROOT, safeFile)
  fs.writeFileSync(storagePath, buffer)

  const parsedText = (await parseAttachmentBuffer(buffer, filename, mimeType)).slice(0, 60_000)
  const tokenCount = tokenManager.countScaled(parsedText)

  const record: AttachmentRecord = {
    id,
    sessionId,
    ownerUserId: user.id,
    ownerDeptId: user.primaryDeptId,
    filename,
    mimeType: mimeType || 'application/octet-stream',
    sizeBytes: buffer.length,
    storagePath,
    parsedText,
    tokenCount,
    sha256,
    createdAt: new Date().toISOString(),
  }
  await repo.insertAttachment(record)
  return record
}
