import path from 'node:path'
import SSF from 'ssf'
import { decodeXmlEntities, normalizeText } from '../util/text.js'
import { attr, collectTextRuns, coreTitle, openZip, readZipText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

export const XLSX_MERGE_PREFIX = '合并单元格范围（Excel）：'

const MAX_ROWS = 2000
const MAX_COLS = 60
const MAX_SHEETS = 30
const MAX_CHARS = 300_000

function columnIndex(ref: string, nextColumn: number): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0]?.toUpperCase()
  if (!letters) return nextColumn
  let value = 0
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64)
  return value - 1
}

function numberFormatter(styles: string, workbook: string) {
  const customFormats = new Map<number, string>()
  for (const tag of styles.match(/<numFmt\b[^>]*>/gi) ?? []) {
    const id = attr(tag, 'numFmtId')
    const code = attr(tag, 'formatCode')
    if (id && code) customFormats.set(Number(id), code)
  }
  const cellStyles = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i)?.[1] ?? ''
  const styleFormats = (cellStyles.match(/<xf\b[^>]*>/gi) ?? []).map((tag) => Number(attr(tag, 'numFmtId')))
  const workbookProperties = workbook.match(/<workbookPr\b[^>]*>/i)?.[0] ?? ''
  const date1904 = /^(?:1|true)$/i.test(attr(workbookProperties, 'date1904'))

  return (raw: string, style: string): string => {
    if (!raw.trim()) return ''
    const value = Number(raw)
    if (!Number.isFinite(value)) return raw
    const id = styleFormats[Number(style)] ?? 0
    const format = customFormats.get(id) ?? id
    if (format !== 0 && format !== 'General') {
      try {
        return SSF.format(format, value, { date1904 })
      } catch {
        // Preserve the numeric value if this custom display format is unsupported.
      }
    }
    if (/^[+-]?\d+$/.test(raw)) return raw
    // Excel uses 15 significant digits. Discard serialized floating point noise
    // without using a fixed number of decimal places for measurements.
    const rounded = Number(value.toPrecision(15))
    return Number.isFinite(rounded) && (rounded !== 0 || value === 0) ? String(rounded) : raw
  }
}

function cellValue(cell: string, shared: string[], formatNumber: ReturnType<typeof numberFormatter>): string {
  const tag = cell.slice(0, cell.indexOf('>') + 1)
  const type = attr(tag, 't')
  const raw = cell.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i)?.[1] ?? ''
  if (type === 's') return raw ? shared[Number(raw)] ?? '' : ''
  if (type === 'inlineStr') {
    const inline = cell.match(/<is(?:\s[^>]*)?>([\s\S]*?)<\/is>/i)?.[1] ?? ''
    return collectTextRuns(inline, 't')
  }
  if (type === 'b') return raw === '' ? '' : raw === '1' ? 'TRUE' : 'FALSE'
  const value = decodeXmlEntities(raw)
  return !type || type === 'n' ? formatNumber(value, attr(tag, 's')) : value
}

export async function extractXlsx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const title = await coreTitle(zip)
  const workbook = (await readZipText(zip, 'xl/workbook.xml')) ?? ''
  const rels = (await readZipText(zip, 'xl/_rels/workbook.xml.rels')) ?? ''
  const sharedXml = (await readZipText(zip, 'xl/sharedStrings.xml')) ?? ''
  const styles = (await readZipText(zip, 'xl/styles.xml')) ?? ''
  const formatNumber = numberFormatter(styles, workbook)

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
    const rows = xml.match(/<row\b[^>]*\/>|<row\b[^>]*>[\s\S]*?<\/row>/gi) ?? []
    const merges = (xml.match(/<mergeCell\b[^>]*>/gi) ?? []).map((tag) => attr(tag, 'ref'))
      .filter((ref) => /^[A-Z]+[1-9]\d*:[A-Z]+[1-9]\d*$/i.test(ref))
    const lines: string[] = merges.length ? [`${XLSX_MERGE_PREFIX}${merges.join(', ')}`] : []
    let lineChars = 0
    let rowNumber = 0
    for (const row of rows.slice(0, MAX_ROWS)) {
      if (merges.length) {
        const position = Number(attr(row.slice(0, row.indexOf('>') + 1), 'r')) || rowNumber + 1
        if (position > MAX_ROWS) {
          truncatedRows = true
          break
        }
        while (++rowNumber < position) lines.push('')
      }
      const cells = row.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/gi) ?? []
      const values: string[] = []
      let nextColumn = 0
      for (const cell of cells) {
        const tag = cell.slice(0, cell.indexOf('>') + 1)
        const column = columnIndex(attr(tag, 'r'), nextColumn)
        nextColumn = column + 1
        if (column >= MAX_COLS) continue
        values[column] = normalizeText(cellValue(cell, shared, formatNumber)).replace(/\s+/g, ' ')
      }
      while (values.length && !values[values.length - 1]) values.pop()
      if (!merges.length && !values.some((value) => value && value.length)) continue
      const line = values.join('\t')
      lines.push(line)
      lineChars += line.length + 1
      if (total + lineChars > MAX_CHARS) break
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

  const text = blocks.join('\n\n').slice(0, MAX_CHARS)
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
