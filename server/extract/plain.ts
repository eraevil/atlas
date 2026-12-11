import { decodeTextBuffer, normalizeText } from '../util/text.js'
import { tableToMarkdown, type TableCell } from '../util/tables.js'
import { ExtractError, type ExtractResult } from './types.js'

export function extractDelimitedText(buffer: Buffer, separator: ',' | '\t'): ExtractResult {
  const { text, encoding } = decodeTextBuffer(buffer)
  if (!text.trim()) throw new ExtractError(422, '表格是空的', 'text_empty')
  const rows: TableCell[][] = []
  let row: TableCell[] = []
  let value = ''
  let quoted = false
  const endCell = () => {
    row.push({ text: value })
    value = ''
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (quoted) {
      if (char !== '"') value += char
      else if (text[index + 1] === '"') {
        value += char
        index++
      } else quoted = false
    } else if (char === '"' && !value) quoted = true
    else if (char === separator) endCell()
    else if (char === '\n' || char === '\r') {
      endCell()
      rows.push(row)
      row = []
      if (char === '\r' && text[index + 1] === '\n') index++
    } else value += char
  }
  if (quoted) throw new ExtractError(422, '表格有未闭合的引号，请检查文件后重试', 'table_invalid')
  if (value || row.length || !/[\r\n]$/.test(text)) {
    endCell()
    rows.push(row)
  }
  const output = tableToMarkdown(rows)
  return { format: 'csv', title: '', text: output, meta: { encoding }, warnings: [], truncated: false, chars: output.length }
}

export function extractPlainText(buffer: Buffer, format: 'text' | 'markdown' | 'json'): ExtractResult {
  const { text, encoding } = decodeTextBuffer(buffer)
  let output = text
  if (format === 'json') {
    try {
      output = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* keep the raw text; JSONL and partial files are still useful */
    }
  }
  const cleaned = format === 'markdown' ? output : normalizeText(output)
  if (!cleaned.trim()) throw new ExtractError(422, '文件是空的', 'text_empty')
  return {
    format,
    title: '',
    text: cleaned,
    meta: { encoding },
    warnings: [],
    truncated: false,
    chars: cleaned.length,
  }
}
