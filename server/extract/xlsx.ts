import path from 'node:path'
import { decodeXmlEntities, normalizeText } from '../util/text.js'
import { attr, collectTextRuns, coreTitle, openZip, readZipText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

const MAX_ROWS = 2000
const MAX_COLS = 60
const MAX_SHEETS = 30
const MAX_CHARS = 300_000

function columnIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0]?.toUpperCase()
  if (!letters) return 0
  let value = 0
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64)
  return Math.max(0, Math.min(MAX_COLS - 1, value - 1))
}

function cellValue(cell: string, shared: string[]): string {
  const type = attr(cell, 't')
  const raw = cell.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i)?.[1] ?? ''
  if (type === 's') return shared[Number(raw)] ?? ''
  if (type === 'inlineStr') {
    const inline = cell.match(/<is(?:\s[^>]*)?>([\s\S]*?)<\/is>/i)?.[1] ?? ''
    return collectTextRuns(inline, 't')
  }
  if (type === 'str' || type === 'e') return decodeXmlEntities(raw)
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE'
  return decodeXmlEntities(raw)
}

export async function extractXlsx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const title = await coreTitle(zip)
  const workbook = (await readZipText(zip, 'xl/workbook.xml')) ?? ''
  const rels = (await readZipText(zip, 'xl/_rels/workbook.xml.rels')) ?? ''
  const sharedXml = (await readZipText(zip, 'xl/sharedStrings.xml')) ?? ''

  const shared = [...sharedXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/gi)].map((match) =>
    collectTextRuns(match[1] ?? '', 't').replace(/\s+/g, ' ').trim(),
  )

  const relMap = new Map<string, string>()
  for (const tag of rels.match(/<Relationship\b[^>]*>/gi) ?? []) {
    relMap.set(attr(tag, 'Id'), attr(tag, 'Target'))
  }

  const sheets = (workbook.match(/<sheet\b[^>]*>/gi) ?? []).map((tag, index) => {
    const target = relMap.get(attr(tag, 'r:id')) ?? `worksheets/sheet${index + 1}.xml`
    const normalized = target.startsWith('/')
      ? target.slice(1)
      : path.posix.normalize(path.posix.join('xl', target))
    return { name: attr(tag, 'name') || `Sheet${index + 1}`, path: normalized }
  })

  if (!sheets.length) throw new ExtractError(422, '没有在表格里找到工作表', 'xlsx_empty')

  const warnings: string[] = []
  const blocks: string[] = []
  let total = 0
  let truncatedRows = false

  for (const sheet of sheets.slice(0, MAX_SHEETS)) {
    const xml = await readZipText(zip, sheet.path)
    if (!xml) continue
    const rows = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/gi) ?? []
    const lines: string[] = []
    for (const row of rows.slice(0, MAX_ROWS)) {
      const cells = row.match(/<c\b[^>]*>[\s\S]*?<\/c>|<c\b[^>]*\/>/gi) ?? []
      const values: string[] = []
      for (const cell of cells) {
        const column = columnIndex(attr(cell, 'r'))
        values[column] = cellValue(cell, shared).replace(/\s+/g, ' ').trim()
      }
      while (values.length && !values[values.length - 1]) values.pop()
      if (!values.some((value) => value && value.length)) continue
      lines.push(values.map((value) => value ?? '').join('\t'))
      if (total + lines.join('\n').length > MAX_CHARS) break
    }
    if (rows.length > MAX_ROWS) truncatedRows = true
    if (!lines.length) continue
    const block = `## 工作表：${sheet.name}\n\n${lines.join('\n')}`
    total += block.length
    blocks.push(block)
    if (total > MAX_CHARS) break
  }

  if (sheets.length > MAX_SHEETS) warnings.push(`表格共 ${sheets.length} 个工作表，只提取了前 ${MAX_SHEETS} 个`)
  if (truncatedRows) warnings.push(`部分工作表超过 ${MAX_ROWS} 行，已截断`)
  if (total > MAX_CHARS) warnings.push('表格文字超过 30 万字符，已截断')

  const text = normalizeText(blocks.join('\n\n')).slice(0, MAX_CHARS)
  if (!text) throw new ExtractError(422, '表格里没有可提取的文字', 'xlsx_empty')

  return {
    format: 'xlsx',
    title,
    text,
    meta: { sheets: sheets.length },
    warnings,
    truncated: total > MAX_CHARS,
    chars: text.length,
  }
}
