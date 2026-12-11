import { ApiError } from './http.js'
import { extractHtmlTables, restoreTables } from './tables.js'

const PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|::1$|\[::1\]|fc00:|fe80:|metadata\.google\.internal)/i
const PRIVATE_172 = /^172\.(1[6-9]|2\d|3[01])\./

export function assertPublicUrl(url: URL): void {
  if (process.env.ATLAS_ALLOW_PRIVATE_FETCH === '1') return
  const host = url.hostname
  if (PRIVATE_HOST.test(host) || PRIVATE_172.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new ApiError(400, '出于安全考虑，不能抓取内网地址（可用 ATLAS_ALLOW_PRIVATE_FETCH=1 放行）', 'private_url')
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  laquo: '«',
  raquo: '»',
}

function decodeOnce(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const n = Number.parseInt(code.slice(2), 16)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    if (code.startsWith('#')) {
      const n = Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}

/**
 * Decode HTML entities. Some converters leave entities double-escaped
 * (`&amp;#x20;`), so a single pass is not always enough.
 */
export function decodeEntities(text: string): string {
  let current = decodeOnce(text)
  for (let pass = 0; pass < 2 && /&(?:#x?[0-9a-f]+|[a-z]+);/i.test(current); pass++) {
    current = decodeOnce(current)
  }
  return current
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '')
}

export function htmlToMarkdown(html: string): string {
  let body = html
  const article = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ?? html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)
  if (article?.[1] && article[1].replace(/\s/g, '').length > 400) body = article[1]

  body = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')
    .replace(/<(script|style|noscript|svg|iframe|form|button|select|textarea)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(nav|footer|header|aside)[^>]*>[\s\S]*?<\/\1>/gi, '')

  // Tables are lifted out first so that their pipes, rows and columns survive
  // the paragraph/line cleanup below, then backfilled at the end.
  const { html: withoutTables, tables } = extractHtmlTables(body)
  body = withoutTables

  body = body
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
      const text = decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim()
      return text ? `\n\n${'#'.repeat(Number(level))} ${text}\n\n` : ''
    })
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => `\n\n\`\`\`\n${decodeEntities(stripTags(inner)).trim()}\n\`\`\`\n\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `\n- ${decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim()}`)
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) => `\n\n> ${decodeEntities(stripTags(inner)).replace(/\s+/g, ' ').trim()}\n\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr)>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')

  return restoreTables(
    decodeEntities(body)
      .replace(/\r/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/^[ \t]+/gm, '')
      .trim(),
    tables,
  )
}

export type FetchedPage = { title: string; text: string; url: string }

export async function fetchUrl(rawUrl: string): Promise<FetchedPage> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new ApiError(400, 'URL 格式不正确', 'bad_url')
  }
  if (!/^https?:$/.test(url.protocol)) throw new ApiError(400, '只支持 http / https 链接', 'bad_url')
  assertPublicUrl(url)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  let res: Response
  try {
    res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AtlasWiki/1.0; +https://github.com/)',
        Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.8',
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new ApiError(502, /abort/i.test(message) ? '抓取超时' : `抓取失败：${message}`, 'fetch_failed')
  } finally {
    clearTimeout(timer)
  }

  assertPublicUrl(new URL(res.url || url.href))
  if (!res.ok) throw new ApiError(502, `目标网站返回 ${res.status}`, 'fetch_http')

  const type = res.headers.get('content-type') ?? ''
  const buffer = await res.arrayBuffer()
  if (buffer.byteLength > 6 * 1024 * 1024) throw new ApiError(413, '网页内容超过 6MB，建议手动复制正文', 'too_large')
  const charsetMatch = type.match(/charset=([\w-]+)/i)
  let text: string
  try {
    text = new TextDecoder(charsetMatch?.[1] ?? 'utf-8').decode(buffer)
  } catch {
    text = new TextDecoder('utf-8').decode(buffer)
  }

  if (type.includes('html') || /^\s*<(?:!doctype|html)/i.test(text)) {
    const titleTag = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    const h1 = text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    const title = decodeEntities(stripTags(titleTag || h1 || url.hostname)).replace(/\s+/g, ' ').trim()
    const markdown = htmlToMarkdown(text)
    if (markdown.length < 80) throw new ApiError(422, '没有抓到有效正文，可能是需要登录或由脚本渲染的页面', 'empty_page')
    return { title: title.slice(0, 160) || url.hostname, text: markdown, url: res.url }
  }

  const cleaned = text.trim()
  if (!cleaned) throw new ApiError(422, '目标内容为空', 'empty_page')
  return { title: url.pathname.split('/').filter(Boolean).pop()?.replace(/\.\w+$/, '') || url.hostname, text: cleaned, url: res.url }
}
