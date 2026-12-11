/**
 * Table structure preservation for extracted documents.
 *
 * Every parser (Word, HTML, EPUB, ODT, PowerPoint) routes its tables through
 * these helpers so that header cells, rows, columns, merged cells and empty
 * cells keep their positions when the document is turned into Markdown.
 */

import { decodeXmlEntities } from './text.js'

export type TableCell = {
  text: string
  colspan?: number
  rowspan?: number
}

const MAX_MERGED_CELLS = 200
const TABLE_TOKEN_PREFIX = '@@ATLAS-TABLE-'

function span(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '', 10)
  if (!Number.isFinite(parsed) || parsed < 1) return 1
  return Math.min(parsed, MAX_MERGED_CELLS)
}

function oneLine(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\s*\n\s*/g, ' <br> ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

function nonEmpty(value: string): boolean {
  return value.replace(/<br\s*\/?>/gi, '').trim().length > 0
}

/**
 * Expand row/column spans into a rectangular grid. Covered positions stay
 * empty so the value in the origin cell keeps its row/column address.
 */
export function gridFromCells(rows: TableCell[][]): string[][] {
  let width = 0
  for (const row of rows) {
    width = Math.max(width, row.reduce((total, cell) => total + span(String(cell.colspan ?? 1)), 0))
  }
  if (width === 0) return []

  const height = rows.length
  const grid: string[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => ''))
  const covered: boolean[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => false))

  for (let r = 0; r < height; r++) {
    let column = 0
    for (const cell of rows[r] ?? []) {
      while (column < width && covered[r]![column]) column++
      if (column >= width) break
      grid[r]![column] = oneLine(cell.text)
      const colspan = span(String(cell.colspan ?? 1))
      const rowspan = span(String(cell.rowspan ?? 1))
      for (let dr = 0; dr < rowspan && r + dr < height; dr++) {
        for (let dc = 0; dc < colspan && column + dc < width; dc++) covered[r + dr]![column + dc] = true
      }
      column += colspan
    }
  }

  // Trim trailing columns that are empty in every row: they only add noise.
  let trimmedWidth = width
  while (trimmedWidth > 1 && grid.every((row) => !nonEmpty(row[trimmedWidth - 1] ?? ''))) trimmedWidth--
  return grid.map((row) => row.slice(0, trimmedWidth))
}

export function renderMarkdownTable(grid: string[][]): string {
  if (!grid.length) return ''
  const width = grid[0]!.length
  if (!width) return ''
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const header = grid[0]!
  const body = grid.slice(1).filter((row) => row.some((cell) => nonEmpty(cell)) || row.length < width)
  return [line(header), line(header.map(() => '---')), ...body.map(line)].join('\n')
}

/** Convert a table's cell matrix into a Markdown table, dropping empty rows. */
export function tableToMarkdown(rows: TableCell[][]): string {
  const filled = rows.filter((row) => row.length && row.some((cell) => nonEmpty(cell.text)))
  if (!filled.length) return ''

  // A lone first row that spans the whole table is usually a caption such as
  // "表 1 …" placed inside the table. Keep it as a label and let the next row
  // carry the column headers.
  if (filled.length > 2) {
    const first = filled[0]!
    const second = filled[1]!
    const firstFilled = first.filter((cell) => nonEmpty(cell.text))
    const secondFilled = second.filter((cell) => nonEmpty(cell.text))
    if (firstFilled.length === 1 && secondFilled.length > 1) {
      const caption = oneLine(firstFilled[0]!.text)
      const grid = gridFromCells(filled.slice(1))
      const table = renderMarkdownTable(grid)
      return caption && table ? `**${caption}**\n\n${table}` : table
    }
  }

  return renderMarkdownTable(gridFromCells(filled))
}

/** Strip tags from an HTML/XML fragment and decode its entities. */
export function fragmentText(fragment: string): string {
  const plain = fragment
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|td|th|h[1-6]|blockquote|pre|text:p|text:h)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  return decodeXmlEntities(decodeXmlEntities(plain))
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

function attributes(source: string): Record<string, string> {
  const parsed: Record<string, string> = {}
  for (const match of source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    parsed[match[1]!.toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? ''
  }
  return parsed
}

export function htmlTableToCells(tableHtml: string): TableCell[][] {
  const rows: TableCell[][] = []
  let row: TableCell[] | null = null
  let cell: (TableCell & { raw: string }) | null = null
  let nested = 0
  let lastIndex = 0
  const tagPattern = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)\/?>/g
  let match: RegExpExecArray | null

  const closeCell = () => {
    if (!cell || !row) return
    row.push({ text: fragmentText(cell.raw), colspan: cell.colspan, rowspan: cell.rowspan })
    cell = null
  }

  while ((match = tagPattern.exec(tableHtml))) {
    const chunk = tableHtml.slice(lastIndex, match.index)
    lastIndex = tagPattern.lastIndex
    const closing = match[1] === '/'
    const tag = match[2]!.toLowerCase()

    if (tag === 'table') {
      if (closing) nested = Math.max(0, nested - 1)
      else nested++
      continue
    }
    if (nested !== 1) continue
    if (cell) cell.raw += chunk

    if (tag === 'tr') {
      if (closing) {
        closeCell()
        if (row?.length) rows.push(row)
        row = null
      } else if (!row) {
        row = []
      }
    } else if (tag === 'td' || tag === 'th') {
      if (closing) {
        closeCell()
      } else {
        closeCell()
        if (!row) row = []
        const attrs = attributes(match[3] ?? '')
        cell = { text: '', colspan: span(attrs.colspan), rowspan: span(attrs.rowspan), raw: '' }
        if (match[0].endsWith('/>')) {
          row.push({ text: '', colspan: cell.colspan, rowspan: cell.rowspan })
          cell = null
        }
      }
    } else if (tag === 'br' && cell) {
      cell.raw += '\n'
    } else if (cell && closing && /^(?:p|div|li|h[1-6]|blockquote|pre)$/.test(tag)) {
      cell.raw += '\n'
    }
  }
  closeCell()
  if (row?.length) rows.push(row)
  return rows
}

/** Find top-level `<tag …> … </tag>` ranges, tolerating nested occurrences. */
export function findElementRanges(source: string, tagName: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  const lower = source.toLowerCase()
  const openToken = `<${tagName.toLowerCase()}`
  const closeToken = `</${tagName.toLowerCase()}`
  let cursor = 0

  while (cursor < lower.length) {
    const start = lower.indexOf(openToken, cursor)
    if (start === -1) break
    const boundary = lower[start + openToken.length]
    if (boundary && !/[\s/>]/.test(boundary)) {
      cursor = start + openToken.length
      continue
    }
    let depth = 1
    let position = start
    let end = lower.length
    while (position < lower.length) {
      const nextOpen = lower.indexOf(openToken, position + 1)
      const nextClose = lower.indexOf(closeToken, position + 1)
      if (nextClose === -1) break
      if (nextOpen !== -1 && nextOpen < nextClose) {
        depth++
        position = nextOpen
      } else {
        depth--
        position = nextClose
        if (depth === 0) {
          const bracket = lower.indexOf('>', nextClose)
          end = bracket === -1 ? lower.length : bracket + 1
          break
        }
      }
    }
    ranges.push({ start, end })
    cursor = end
  }
  return ranges
}

/**
 * Replace every `<table>` in an HTML document with a Markdown table. The
 * Markdown is stashed behind a token so the rest of the HTML cleanup cannot
 * mangle its pipes or spacing.
 */
export function extractHtmlTables(html: string): { html: string; tables: string[] } {
  const tables: string[] = []
  let output = ''
  let cursor = 0
  for (const range of findElementRanges(html, 'table')) {
    output += html.slice(cursor, range.start)
    const markdown = tableToMarkdown(htmlTableToCells(html.slice(range.start, range.end)))
    if (markdown) {
      const token = `${TABLE_TOKEN_PREFIX}${tables.length}@@`
      tables.push(markdown)
      output += `\n\n${token}\n\n`
    }
    cursor = range.end
  }
  output += html.slice(cursor)
  return { html: output, tables }
}

export function restoreTables(text: string, tables: string[]): string {
  if (!tables.length) return text
  return text.replace(/@@ATLAS-TABLE-(\d+)@@/g, (_match, index: string) => tables[Number(index)] ?? '')
}
