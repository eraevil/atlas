/** Text decoding + cleanup shared by every document parser. */

const REPLACEMENT = '\uFFFD'

export type DecodedText = { text: string; encoding: string }

function decodeWith(buf: Buffer, encoding: string): string | null {
  try {
    return new TextDecoder(encoding).decode(buf)
  } catch {
    return null
  }
}

function sniffCharset(buf: Buffer): string | null {
  const head = buf.subarray(0, 4096).toString('latin1')
  const html = head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)
  if (html?.[1]) return html[1]
  const xml = head.match(/<\?xml[^>]+encoding\s*=\s*["']([\w-]+)["']/i)
  if (xml?.[1]) return xml[1]
  const css = head.match(/@charset\s+["']([\w-]+)["']/i)
  if (css?.[1]) return css[1]
  return null
}

/**
 * BOM → UTF-16 → declared charset → UTF-8 → GB18030.
 * The GB18030 fallback matters for Chinese .txt/.csv files produced on Windows.
 */
export function decodeTextBuffer(buf: Buffer): DecodedText {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' }
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    const text = decodeWith(buf.subarray(2), 'utf-16le')
    if (text !== null) return { text, encoding: 'utf-16le' }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const text = decodeWith(buf.subarray(2), 'utf-16be')
    if (text !== null) return { text, encoding: 'utf-16be' }
  }

  const declared = sniffCharset(buf)
  if (declared) {
    const text = decodeWith(buf, declared)
    if (text !== null) return { text, encoding: declared.toLowerCase() }
  }

  const utf8 = decodeWith(buf, 'utf-8') ?? ''
  if (!utf8.includes(REPLACEMENT)) return { text: utf8, encoding: 'utf-8' }

  const gbk = decodeWith(buf, 'gb18030')
  if (gbk !== null && !gbk.includes(REPLACEMENT)) return { text: gbk, encoding: 'gb18030' }

  return { text: utf8, encoding: 'utf-8' }
}

export function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Roughly remove repeated headers/footers from extracted PDFs. */
export function stripRepeatedLines(text: string, minRepeats = 4): string {
  const lines = text.split('\n')
  if (lines.length < 40) return text
  const counts = new Map<string, number>()
  for (const line of lines) {
    const key = line.trim()
    if (key.length < 3 || key.length > 120) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const repeated = new Set([...counts].filter(([, n]) => n >= minRepeats).map(([line]) => line))
  if (repeated.size === 0) return text
  return lines.filter((line) => !repeated.has(line.trim())).join('\n')
}

export function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const n = Number.parseInt(code.slice(2), 16)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    if (code.startsWith('#')) {
      const n = Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    const named: Record<string, string> = {
      amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–',
      hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·', copy: '©',
      reg: '®', trade: '™', times: '×', laquo: '«', raquo: '»',
    }
    return named[code.toLowerCase()] ?? whole
  })
}

export function xmlInnerText(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
}
