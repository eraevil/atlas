import { getDocumentProxy } from 'unpdf'
import { tableToMarkdown } from '../util/tables.js'
import { normalizeText, stripRepeatedLines } from '../util/text.js'
import { ExtractError, type ExtractResult } from './types.js'

type PdfPage = Awaited<ReturnType<Awaited<ReturnType<typeof getDocumentProxy>>['getPage']>>
type Structure = NonNullable<Awaited<ReturnType<PdfPage['getStructTree']>>>
type StructureEntry = Structure['children'][number]

function structureNodes(entry: StructureEntry, roles: string[]): Structure[] {
  if (!('role' in entry)) return []
  if (roles.includes(entry.role)) return [entry]
  return entry.children.flatMap((child) => structureNodes(child, roles))
}

function contentIds(entry: StructureEntry): string[] {
  if ('role' in entry) return entry.children.flatMap(contentIds)
  return entry.type === 'content' ? [entry.id] : []
}

async function readPage(page: PdfPage): Promise<{ text: string; hasTable: boolean; missingTable: boolean }> {
  const structure = await page.getStructTree().catch(() => null)
  const tables = structure ? structureNodes(structure, ['Table']) : []
  const { items } = await page.getTextContent({ includeMarkedContent: tables.length > 0 })
  const content = new Map<string, string>()
  const stack: (string | undefined)[] = []
  const fragments: { id?: string; text: string }[] = []
  for (const item of items) {
    if ('str' in item) {
      const text = item.str + (item.hasEOL ? '\n' : '')
      const id = stack[stack.length - 1]
      fragments.push({ id, text })
      if (id) content.set(id, (content.get(id) ?? '') + text)
    } else if (item.type === 'endMarkedContent') stack.pop()
    else stack.push(item.type === 'beginMarkedContentProps' ? item.id : stack[stack.length - 1])
  }

  const placedTables = new Map<string, { markdown: string; emitted: boolean }>()
  let missingTable = tables.length === 0
  for (const table of tables) {
    const ids = contentIds(table).filter((id) => content.has(id))
    const rows = structureNodes(table, ['TR']).map((row) => structureNodes(row, ['TH', 'TD']).map((cell) => ({
      text: contentIds(cell).map((id) => content.get(id) ?? '').join('').trim(),
      rowspan: cell.rowSpan,
      colspan: cell.colSpan,
    })))
    if (!ids.length || !rows.some((row) => row.some((cell) => cell.text))) {
      missingTable = true
      continue
    }
    const entry = { markdown: tableToMarkdown(rows), emitted: false }
    for (const id of ids) placedTables.set(id, entry)
  }
  const text = fragments.map(({ id, text }) => {
    const table = id ? placedTables.get(id) : undefined
    if (!table) return text
    if (table.emitted) return ''
    table.emitted = true
    return `\n\n${table.markdown}\n\n`
  }).join('')
  return { text: normalizeText(text.replace(/\f/g, '\n')), hasTable: placedTables.size > 0, missingTable }
}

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

  const pages = []
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    pages.push(await readPage(await pdf.getPage(pageNumber)))
  }
  const cleaned = pages.map((page) => page.text).filter(Boolean)
  const joined = cleaned.join('\n\n')
  const text = pages.some((page) => page.hasTable) ? joined : stripRepeatedLines(joined)
  const warnings: string[] = []
  if (pages.some((page) => page.missingTable)) {
    warnings.push('PDF 中缺少结构标签的内容按文字提取，其中的表格行列可能无法还原。')
  }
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
    meta: { pages: pdf.numPages },
    warnings,
    truncated: false,
    chars: text.length,
  }
}
