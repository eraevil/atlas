import { decodeXmlEntities, normalizeText } from '../util/text.js'
import { findElementRanges, fragmentText, restoreTables, tableToMarkdown, type TableCell } from '../util/tables.js'
import { openZip, readZipText, xmlInnerText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

type OdtCell = TableCell & { repeat: number }

function odtAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  for (const match of source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attributes[match[1]!.toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return attributes
}

function positive(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

function odtCellText(raw: string): string {
  return fragmentText(
    raw
      .replace(/<text:s\b[^>]*text:c="(\d+)"[^>]*\/>/gi, (_match, count: string) => ' '.repeat(Math.min(Number(count) || 1, 40)))
      .replace(/<text:s\b[^>]*\/>/gi, ' ')
      .replace(/<text:tab\b[^>]*\/>/gi, '\t')
      .replace(/<text:line-break\b[^>]*\/>/gi, '\n'),
  )
}

export function parseOdtTable(tableXml: string): TableCell[][] {
  const rows: TableCell[][] = []
  let row: TableCell[] | null = null
  let cell: OdtCell | null = null
  let rowRepeat = 1
  let depth = 0
  let lastIndex = 0
  const tagPattern = /<(\/?)([\w:-]+)((?:"[^"]*"|'[^']*'|[^'">])*)\/?>/g
  let match: RegExpExecArray | null

  const pushCell = () => {
    if (!cell) return
    if (!row) row = []
    const repeat = Math.max(1, Math.min(cell.repeat, 100))
    for (let index = 0; index < repeat; index++) {
      row.push({
        text: odtCellText(cell.text),
        colspan: cell.colspan,
        rowspan: cell.rowspan,
      })
    }
    cell = null
  }

  while ((match = tagPattern.exec(tableXml))) {
    const chunk = tableXml.slice(lastIndex, match.index)
    lastIndex = tagPattern.lastIndex
    const closing = match[1] === '/'
    const tag = match[2]!.toLowerCase()
    if (cell) cell.text += chunk

    if (tag === 'table:table') {
      if (closing) depth = Math.max(0, depth - 1)
      else depth++
      continue
    }
    if (depth !== 1) continue

    if (tag === 'table:table-row') {
      if (closing) {
        pushCell()
        if (row) for (let index = 0; index < rowRepeat; index++) rows.push(row)
        row = null
      } else if (!row) {
        const attributes = odtAttributes(match[3] ?? '')
        rowRepeat = Math.min(positive(attributes['table:number-rows-repeated']), 1000)
        row = []
        if (match[0].endsWith('/>')) {
          for (let index = 0; index < rowRepeat; index++) rows.push(row)
          row = null
        }
      }
      continue
    }

    if (tag === 'table:table-cell') {
      if (closing) {
        pushCell()
      } else {
        pushCell()
        if (!row) row = []
        const attributes = odtAttributes(match[3] ?? '')
        cell = {
          text: '',
          colspan: positive(attributes['table:number-columns-spanned']),
          rowspan: positive(attributes['table:number-rows-spanned']),
          repeat: positive(attributes['table:number-columns-repeated']),
        }
        if (match[0].endsWith('/>')) {
          pushCell()
        }
      }
      continue
    }

    if (tag === 'table:covered-table-cell') {
      // A covered cell only marks an area already owned by a row-spanning
      // cell above it; the grid fills that position itself.
      continue
    }

    if (cell && !closing) {
      if (tag === 'text:s') {
        cell.text += ' '.repeat(Math.min(positive(odtAttributes(match[3] ?? '')['text:c']), 40))
      } else if (tag === 'text:tab') {
        cell.text += '\t'
      } else if (tag === 'text:line-break') {
        cell.text += '\n'
      }
    }
    if (cell && closing && (tag === 'text:p' || tag === 'text:h')) cell.text += '\n'
  }
  pushCell()
  if (row?.length) rows.push(row)
  return rows
}

function extractOdtTables(content: string): { xml: string; tables: string[] } {
  const tables: string[] = []
  let output = ''
  let cursor = 0
  for (const range of findElementRanges(content, 'table:table')) {
    output += content.slice(cursor, range.start)
    const markdown = tableToMarkdown(parseOdtTable(content.slice(range.start, range.end)))
    if (markdown) {
      const token = `@@ATLAS-TABLE-${tables.length}@@`
      tables.push(markdown)
      output += `\n\n${token}\n\n`
    }
    cursor = range.end
  }
  output += content.slice(cursor)
  return { xml: output, tables }
}

export async function extractOdt(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const content = await readZipText(zip, 'content.xml')
  if (!content) throw new ExtractError(422, 'ODT 缺少 content.xml，无法解析', 'odt_invalid')
  const meta = await readZipText(zip, 'meta.xml')
  const title = xmlInnerText(meta?.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] ?? '')

  const { xml: withoutTables, tables } = extractOdtTables(content)

  let xml = withoutTables
    .replace(/<text:h[^>]*text:outline-level="(\d)"[^>]*>/gi, (_m, level: string) => `\n\n${'#'.repeat(Math.min(6, Number(level) || 2))} `)
    .replace(/<text:h[^>]*>/gi, '\n\n## ')
    .replace(/<\/text:h>/gi, '\n\n')
    .replace(/<text:p[^>]*>/gi, '\n')
    .replace(/<\/text:p>/gi, '\n')
    .replace(/<text:tab\/>/gi, '\t')
    .replace(/<text:line-break\/>/gi, '\n')
    .replace(/<text:s\/>/gi, ' ')
    .replace(/<[^>]+>/g, '')

  xml = restoreTables(decodeXmlEntities(xml), tables)
  const text = normalizeText(xml)
  if (!text) throw new ExtractError(422, 'ODT 里没有可提取的文字', 'odt_empty')

  return {
    format: 'odt',
    title,
    text,
    meta: {},
    warnings: [],
    truncated: false,
    chars: text.length,
  }
}
