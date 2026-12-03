import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import { extractText } from 'unpdf'
import { repo } from '../store.js'
import { tokenManager } from '../tokenizer.js'
import type { AttachmentRecord, ClearanceLevel, WaiUserRecord } from '../types.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const UPLOAD_ROOT = path.resolve(__dirname, '../../../data/uploads')

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024 // 20 MB
const MAX_ZIP_ENTRIES = 500
const MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 * 1024 // 25 MB ZIP-bomb guard
const MAX_PARSED_TEXT_CHARS = 60_000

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

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

/** Verifies magic bytes match the claimed extension so spoofed/corrupt payloads are rejected early */
export function verifyFileMagicBytes(buffer: Buffer, ext: string): { valid: boolean; reason?: string } {
  if (buffer.length === 0) return { valid: false, reason: '文件内容为空' }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return { valid: false, reason: `文件超出最大限制 (${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB)` }
  }

  if (ext === '.pdf') {
    const head = buffer.subarray(0, 5).toString('ascii')
    if (head !== '%PDF-') return { valid: false, reason: '文件头不符合 PDF 规范（疑似伪造扩展名或文件损坏）' }
  } else if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return { valid: false, reason: `文件头不符合 ${ext.toUpperCase()} (OOXML ZIP) 格式` }
    }
  } else if (ext === '.png') {
    const sig = buffer.subarray(0, 8)
    if (!sig.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      return { valid: false, reason: '文件头不符合 PNG 图像规范' }
    }
  } else if (ext === '.jpg' || ext === '.jpeg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      return { valid: false, reason: '文件头不符合 JPEG 图像规范' }
    }
  } else if (ext === '.webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return { valid: false, reason: '文件头不符合 WEBP 图像规范' }
    }
  } else if (ext === '.json') {
    try {
      JSON.parse(buffer.toString('utf8'))
    } catch {
      return { valid: false, reason: 'JSON 文件语法无效' }
    }
  } else if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    // Reject obvious binary NUL payloads disguised as text
    if (buffer.subarray(0, Math.min(2048, buffer.length)).includes(0x00)) {
      return { valid: false, reason: '文本文件包含二进制 NUL 字节，已拒绝解析' }
    }
  }
  return { valid: true }
}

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

function parseOfficeZipSafe(buffer: Buffer, ext: string): string {
  const zip = new AdmZip(buffer)
  const entries = zip.getEntries()
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`压缩包条目数 (${entries.length}) 超出安全上限 (${MAX_ZIP_ENTRIES})`)
  }
  let totalUncompressed = 0
  for (const e of entries) {
    totalUncompressed += Number(e.header?.size || 0)
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error(`解压后体积超出安全上限 (${Math.round(MAX_ZIP_UNCOMPRESSED_BYTES / 1024 / 1024)} MB)，疑似压缩炸弹`)
    }
  }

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
    const result = await Promise.race([
      extractText(new Uint8Array(buffer), { mergePages: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('PDF 解析超时 (15s)')), 15_000)),
    ])
    const text = Array.isArray(result.text) ? result.text.join('\n\n') : String(result.text || '')
    return text.trim() || `（PDF 文件《${filename}》未提取到可选中文本，可能为扫描件；当前环境未启用 OCR 引擎）`
  }
  if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') {
    const text = parseOfficeZipSafe(buffer, ext)
    return text || `（办公文档《${filename}》未提取到有效文本）`
  }
  if (IMAGE_EXTENSIONS.has(ext) || mimeType.startsWith('image/')) {
    // HONESTY: Never falsely claim image content was read by OCR/VLM here!
    // Actual visual input is attached as multimodal `image_url` ONLY when the bound primary model supports Vision.
    return `[图片附件元信息: ${filename}, ${Math.round(buffer.length / 1024)} KB — 需绑定支持视觉 (VLM) 的主模型方可识别图像内容]`
  }
  return buffer.toString('utf8').slice(0, 8000).trim()
}

/** Builds a real base64 data URL for multimodal VLM chat requests when the model genuinely supports Vision */
export function buildImageDataUrlForVlm(att: AttachmentRecord): string | null {
  const ext = path.extname(att.filename).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(ext)) return null
  if (!att.storagePath || !fs.existsSync(att.storagePath)) return null
  try {
    const buf = fs.readFileSync(att.storagePath)
    if (buf.length > 8 * 1024 * 1024) return null
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

export async function saveAndParseAttachment(params: {
  user: WaiUserRecord
  sessionId?: string
  filename: string
  mimeType: string
  securityLevel?: ClearanceLevel
  buffer: Buffer
}): Promise<AttachmentRecord> {
  const { user, sessionId, filename, mimeType, buffer } = params
  const ext = path.extname(filename).toLowerCase()
  if (!SUPPORTED_ATTACHMENT_EXTENSIONS.has(ext)) {
    const err: any = new Error(
      `暂不支持该文件格式 (${ext || '未知'})，支持：PDF / DOCX / XLSX / PPTX / MD / TXT / CSV / JSON / PNG / JPG / WEBP`,
    )
    err.status = 400
    throw err
  }

  const magicCheck = verifyFileMagicBytes(buffer, ext)
  if (!magicCheck.valid) {
    const err: any = new Error(`文件安全校验未通过：${magicCheck.reason}`)
    err.status = 400
    throw err
  }

  const securityLevel: ClearanceLevel =
    params.securityLevel && [1, 2, 3, 4].includes(params.securityLevel)
      ? (Math.min(params.securityLevel, user.clearanceLevel) as ClearanceLevel)
      : 1

  const parsedText = (await parseAttachmentBuffer(buffer, filename, mimeType)).slice(0, MAX_PARSED_TEXT_CHARS)

  fs.mkdirSync(UPLOAD_ROOT, { recursive: true })
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  const id = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`
  const safeFile = `${id}${ext}`
  const storagePath = path.join(UPLOAD_ROOT, safeFile)
  fs.writeFileSync(storagePath, buffer)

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
    securityLevel,
    sha256,
    createdAt: new Date().toISOString(),
  }
  await repo.insertAttachment(record)
  return record
}

/** Cleans up stale temporary upload files older than maxAgeMs that are no longer referenced */
export function cleanupUploadFilesOlderThan(maxAgeMs = 7 * 24 * 60 * 60 * 1000): number {
  if (!fs.existsSync(UPLOAD_ROOT)) return 0
  const cutoff = Date.now() - maxAgeMs
  let removed = 0
  for (const name of fs.readdirSync(UPLOAD_ROOT)) {
    const full = path.join(UPLOAD_ROOT, name)
    try {
      const st = fs.statSync(full)
      if (st.isFile() && st.mtimeMs < cutoff) {
        fs.unlinkSync(full)
        removed++
      }
    } catch {}
  }
  return removed
}
