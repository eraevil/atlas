/**
 * Table structure preservation for extracted documents.
 *
 * Every parser (Word, HTML, EPUB, ODT, PowerPoint) routes its tables through
 * these helpers so that header cells, rows, columns, merged cells and empty
 * cells keep their positions when the document is turned into Markdown.
 */

import { ExtractError, MAX_EXTRACT_CHARS } from '../extract/types.js'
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
    .replace(/\\+(?=\|)/g, (slashes) => slashes + slashes)
    .replace(/\|/g, '\\|')
    .trim()
}

/** Place each cell after any positions occupied by a preceding row span. */
export function tableToMarkdown(rows: TableCell[][]): string {
  if (!rows.some((row) => row.length)) return ''

  const grid: string[][] = rows.map(() => [])
  const occupiedUntil: number[] = []
  const merges: string[] = []
  let width = 0
  for (const [index, row] of rows.entries()) {
    let column = 0
    for (const cell of row) {
      while ((occupiedUntil[column] ?? 0) > index) column++
      const columns = span(String(cell.colspan ?? 1))
      const height = Math.min(span(String(cell.rowspan ?? 1)), rows.length - index)
      grid[index]![column] = oneLine(cell.text)
      if (columns > 1 || height > 1) {
        merges.push(`(${index + 1}, ${column + 1})–(${index + height}, ${column + columns})`)
      }
      for (let offset = 0; offset < columns; offset++) occupiedUntil[column + offset] = index + height
      column += columns
      width = Math.max(width, column)
    }
  }
  if (rows.length * width * 2 > MAX_EXTRACT_CHARS) {
    throw new ExtractError(413, '表格网格过大，请拆分成多个表格后上传', 'table_too_large')
  }
  const line = (cells: string[]) => `|${cells.map((cell) => cell ? ` ${cell} |` : ' |').join('')}`
  const lines = grid.map((row) => line(Array.from({ length: width }, (_, column) => row[column] ?? '')))
  lines.splice(1, 0, line(Array<string>(width).fill('---')))
  // GFM has no rowspan/colspan syntax. Keep the original merge ranges with the grid.
  if (merges.length) lines.push('', `合并单元格范围（行, 列，表头为第 1 行）：${merges.join('；')}`)
  return lines.join('\n')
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
        if (row) rows.push(row)
        row = null
      } else {
        closeCell()
        if (row) rows.push(row)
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
  if (row) rows.push(row)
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


const MARKDOWN_TABLE = /^([ \t]*\|[^\n]*\n[ \t]*\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*)(\n(?:[ \t]*\|[^\n]*\n)*[ \t]*\|[^\n]*)?/gm

/** Split large tables on row boundaries and replicate their column headers. */
export function splitMarkdownTables(text: string, limit: number): string {
  return text.replace(MARKDOWN_TABLE, (table: string, header: string, body?: string) => {
    if (!body || table.length <= limit) return table
    const parts: string[] = []
    let part = header
    for (const row of body.slice(1).split('\n')) {
      if (part !== header && part.length + row.length + 1 > limit) {
        parts.push(part)
        part = header
      }
      part += `\n${row}`
    }
    parts.push(part)
    return parts.join('\n\n')
  })
}

export function isMarkdownTable(text: string): boolean {
  return /^\s*\|[^\n]*\n[ \t]*\|(?:[ \t]*:?-+:?[ \t]*\|)+/.test(text)
}
