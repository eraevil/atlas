import { extractText, getDocumentProxy } from 'unpdf'
import { normalizeText, stripRepeatedLines } from '../util/text.js'
import { ExtractError, type ExtractResult } from './types.js'

export async function extractPdf(buffer: Buffer): Promise<ExtractResult> {
  let pdf
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/password|encrypt/i.test(message)) {
      throw new ExtractError(422, '这个 PDF 有密码保护，请先解除密码再上传', 'pdf_encrypted')
    }
    throw new ExtractError(422, `PDF 无法解析：${message.slice(0, 160)}`, 'pdf_invalid')
  }

  let title = ''
  try {
    const metadata = await pdf.getMetadata()
    const info = metadata.info as { Title?: string } | undefined
    title = info?.Title?.trim() ?? ''
  } catch {
    /* metadata is optional */
  }

  const result = await extractText(pdf, { mergePages: false })
  const pages = Array.isArray(result.text) ? result.text : [result.text]
  const cleaned = pages
    .map((page) => normalizeText(page.replace(/\f/g, '\n')))
    .filter((page) => page.length > 0)

  const text = stripRepeatedLines(cleaned.join('\n\n'))
  const warnings: string[] = []
  if (text.replace(/\s/g, '').length < 10) {
    throw new ExtractError(
      422,
      '这个 PDF 几乎是空的，可能是扫描件或纯图片。Atlas 目前不做 OCR，请先用工具转成文字版 PDF / Markdown。',
      'pdf_no_text',
    )
  }
  const emptyPages = pages.length - cleaned.length
  if (emptyPages > 0) warnings.push(`${emptyPages} 页没有提取到文字（可能是图片页）`)

  return {
    format: 'pdf',
    title: title || '',
    text,
    meta: { pages: result.totalPages ?? pages.length },
    warnings,
    truncated: false,
    chars: text.length,
  }
}
