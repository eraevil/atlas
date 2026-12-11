import path from 'node:path'
import { normalizeText } from '../util/text.js'
import { extractDocx } from './docx.js'
import { extractEpub } from './epub.js'
import { extractHtml } from './html.js'
import { extractNotebook } from './notebook.js'
import { extractOdt } from './odt.js'
import { extractPdf } from './pdf.js'
import { extractPlainText } from './plain.js'
import { extractPptx } from './pptx.js'
import { extractXlsx } from './xlsx.js'
import { openZip } from './zip.js'
import {
  ExtractError,
  FORMAT_BY_EXTENSION,
  FORMATS,
  MAX_EXTRACT_CHARS,
  MAX_UPLOAD_BYTES,
  type ExtractResult,
} from './types.js'

const LEGACY: Record<string, string> = {
  '.doc': 'Word 97-2003 (.doc)',
  '.ppt': 'PowerPoint 97-2003 (.ppt)',
  '.xls': 'Excel 97-2003 (.xls)',
  '.wps': 'WPS 旧格式',
}

const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.avif'])

function fallbackTitle(filename: string): string {
  const base = path.basename(filename).replace(/\.[^.]+$/, '')
  return base.replace(/[_-]+/g, ' ').trim() || '未命名资料'
}

function headingTitle(text: string): string {
  return text.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim() ?? ''
}

async function detectZipFormat(buffer: Buffer): Promise<string | null> {
  let zip
  try {
    zip = await openZip(buffer)
  } catch {
    return null
  }
  if (zip.file('word/document.xml')) return 'docx'
  if (zip.file('ppt/presentation.xml')) return 'pptx'
  if (zip.file('xl/workbook.xml')) return 'xlsx'
  if (zip.file('META-INF/container.xml')) return 'epub'
  if (zip.file('content.xml') && zip.file('META-INF/manifest.xml')) return 'odt'
  const mime = zip.file('mimetype') ? await zip.file('mimetype')!.async('string') : ''
  if (mime.includes('epub')) return 'epub'
  return null
}

function sniffFormat(buffer: Buffer): 'pdf' | 'zip' | 'html' | 'text' | null {
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) return 'zip'
  const head = buffer.subarray(0, 2048).toString('latin1').trimStart().toLowerCase()
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<?xml')) {
    if (head.includes('<html') || head.includes('<!doctype html')) return 'html'
  }
  if (!buffer.includes(0)) return 'text'
  return null
}

function enforceLimit(result: ExtractResult): ExtractResult {
  // Excel rows are TSV. Adjacent tabs represent empty cells.
  const text = result.format === 'xlsx' ? result.text : normalizeText(result.text)
  const warnings = [...result.warnings]
  let truncated = result.truncated
  let output = text
  if (output.length > MAX_EXTRACT_CHARS) {
    const cut = output.lastIndexOf('\n\n', MAX_EXTRACT_CHARS)
    output = output.slice(0, cut > MAX_EXTRACT_CHARS * 0.75 ? cut : MAX_EXTRACT_CHARS)
    truncated = true
    warnings.push(`文件很长，已截断到 ${Math.round(output.length / 1000)}k 字符用于摄入；原始文件会完整保存。`)
  }
  return { ...result, text: output, chars: output.length, truncated, warnings }
}

export async function extractBuffer(buffer: Buffer, filename: string): Promise<ExtractResult> {
  if (!buffer.length) throw new ExtractError(400, '文件是空的', 'empty_file')
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new ExtractError(413, `文件超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB，请先拆分`, 'too_large')
  }

  const ext = path.extname(filename).toLowerCase()
  const known = FORMAT_BY_EXTENSION.get(ext)
  let format = known?.id ?? null

  if (!format) {
    if (LEGACY[ext]) {
      throw new ExtractError(415, `暂不支持 ${LEGACY[ext]}，请用 Office/WPS 另存为 .docx / .pptx / .xlsx 后再上传`, 'legacy_format')
    }
    if (IMAGES.has(ext)) {
      throw new ExtractError(415, '暂不支持图片 OCR。请先用工具把图片转成文字，或上传可选中文字的 PDF。', 'image_unsupported')
    }
    if (ext === '.rtf') {
      throw new ExtractError(415, '暂不支持 RTF，请另存为 .docx 或 .txt', 'rtf_unsupported')
    }
    if (ext === '.zip') {
      const inner = await detectZipFormat(buffer)
      if (!inner) throw new ExtractError(415, '这是普通压缩包，请解压后上传其中的文件', 'zip_unsupported')
      format = inner
    } else {
      const sniffed = sniffFormat(buffer)
      if (sniffed === 'zip') format = await detectZipFormat(buffer)
      else if (sniffed) format = sniffed
    }
  }

  if (!format) {
    throw new ExtractError(
      415,
      `无法识别这种文件格式。支持：${FORMATS.map((f) => f.extensions.join(' / ')).join('、')}`,
      'unsupported_format',
    )
  }

  let result: ExtractResult
  switch (format) {
    case 'pdf':
      result = await extractPdf(buffer)
      break
    case 'docx':
      result = await extractDocx(buffer)
      break
    case 'pptx':
      result = await extractPptx(buffer)
      break
    case 'xlsx':
      result = await extractXlsx(buffer)
      break
    case 'epub':
      result = await extractEpub(buffer)
      break
    case 'odt':
      result = await extractOdt(buffer)
      break
    case 'html':
      result = extractHtml(buffer)
      break
    case 'notebook':
      result = extractNotebook(buffer)
      break
    case 'markdown':
      result = extractPlainText(buffer, 'markdown')
      break
    case 'csv':
      result = extractPlainText(buffer, 'csv')
      break
    case 'json':
      result = extractPlainText(buffer, 'json')
      break
    default:
      result = extractPlainText(buffer, 'text')
  }

  if (!result.title) {
    const preferHeading = format === 'markdown' || format === 'text' || format === 'notebook'
    result.title = (preferHeading ? headingTitle(result.text) : '') || fallbackTitle(filename)
  }

  return enforceLimit(result)
}

export { FORMATS, ExtractError, MAX_UPLOAD_BYTES }
export type { ExtractResult }
