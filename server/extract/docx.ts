import mammoth from 'mammoth'
import { htmlToMarkdown } from '../util/fetchPage.js'
import { normalizeText } from '../util/text.js'
import { coreTitle, openZip } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

export async function extractDocx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const title = await coreTitle(zip)
  let html = ''
  const warnings: string[] = []
  try {
    const result = await mammoth.convertToHtml({ buffer }, {
      styleMap: ["p.Title => h1:fresh", "p.Caption => p:fresh"],
    })
    html = result.value
    for (const message of result.messages.filter((m) => m.type === 'warning').slice(0, 5)) {
      warnings.push(message.message)
    }
  } catch {
    throw new ExtractError(422, 'Word 文档解析失败，确认文件是 .docx（不是旧版 .doc）', 'docx_invalid')
  }
  const text = normalizeText(htmlToMarkdown(html))
  if (text.replace(/\s/g, '').length < 5) {
    throw new ExtractError(422, '没有从 Word 文档里提取到文字', 'docx_empty')
  }
  return {
    format: 'docx',
    title,
    text,
    meta: {},
    warnings,
    truncated: false,
    chars: text.length,
  }
}
