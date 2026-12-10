import { htmlToMarkdown } from '../util/fetchPage.js'
import { decodeTextBuffer, normalizeText } from '../util/text.js'
import { ExtractError, type ExtractResult } from './types.js'

export function extractHtml(buffer: Buffer): ExtractResult {
  const { text: raw, encoding } = decodeTextBuffer(buffer)
  const title = normalizeText(
    raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ??
      raw.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
      '',
  ).replace(/<[^>]+>/g, '')

  const text = normalizeText(htmlToMarkdown(raw))
  if (text.replace(/\s/g, '').length < 5) throw new ExtractError(422, '这个 HTML 文件没有可提取的正文', 'html_empty')

  return {
    format: 'html',
    title,
    text,
    meta: { encoding },
    warnings: [],
    truncated: false,
    chars: text.length,
  }
}
