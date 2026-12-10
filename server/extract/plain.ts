import { decodeTextBuffer, normalizeText } from '../util/text.js'
import { ExtractError, type ExtractResult } from './types.js'

export function extractPlainText(buffer: Buffer, format: 'text' | 'markdown' | 'csv' | 'json'): ExtractResult {
  const { text, encoding } = decodeTextBuffer(buffer)
  let output = text
  if (format === 'json') {
    try {
      output = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      /* keep the raw text; JSONL and partial files are still useful */
    }
  }
  const cleaned = normalizeText(output)
  if (!cleaned) throw new ExtractError(422, '文件是空的', 'text_empty')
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
