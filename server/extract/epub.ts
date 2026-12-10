import path from 'node:path'
import { htmlToMarkdown } from '../util/fetchPage.js'
import { decodeXmlEntities, normalizeText } from '../util/text.js'
import { attr, openZip, readZipText, xmlInnerText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

const MAX_CHAPTERS = 150

function resolveHref(baseDir: string, href: string): string {
  const decoded = decodeURIComponent(href.split('#')[0] ?? '')
  return path.posix.normalize(path.posix.join(baseDir, decoded))
}

export async function extractEpub(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const container = await readZipText(zip, 'META-INF/container.xml')
  let opfPath = container?.match(/<rootfile[^>]*full-path="([^"]+)"/i)?.[1]
  if (!opfPath) {
    opfPath = Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.opf'))
  }
  if (!opfPath) throw new ExtractError(422, 'EPUB 缺少 OPF 清单，无法解析', 'epub_invalid')

  const opf = await readZipText(zip, opfPath)
  if (!opf) throw new ExtractError(422, 'EPUB 的 OPF 清单为空', 'epub_invalid')
  const baseDir = path.posix.dirname(opfPath)
  const title = xmlInnerText(opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] ?? '')

  const manifest = new Map<string, { href: string; type: string }>()
  for (const tag of opf.match(/<item\b[^>]*>/gi) ?? []) {
    const id = attr(tag, 'id')
    const href = attr(tag, 'href')
    if (id && href) manifest.set(id, { href, type: attr(tag, 'media-type') })
  }
  const spine = (opf.match(/<itemref\b[^>]*>/gi) ?? [])
    .map((tag) => attr(tag, 'idref'))
    .map((id) => manifest.get(id))
    .filter((item): item is { href: string; type: string } => Boolean(item?.href))

  const chapters = spine.length
    ? spine
    : [...manifest.values()].filter((item) => /xhtml|html/i.test(item.type))

  const blocks: string[] = []
  let total = 0
  let truncated = false

  for (const chapter of chapters.slice(0, MAX_CHAPTERS)) {
    const entry = resolveHref(baseDir, chapter.href)
    let raw = await readZipText(zip, entry)
    if (!raw) raw = await readZipText(zip, chapter.href)
    if (!raw) continue
    const body = raw
      .replace(/<\?xml[\s\S]*?\?>/i, '')
      .replace(/<head[\s\S]*?<\/head>/i, '')
      .replace(/<body[^>]*>/i, '')
      .replace(/<\/body>/i, '')
    const text = normalizeText(htmlToMarkdown(decodeXmlEntities(body)))
    if (text.length < 5) continue
    blocks.push(text)
    total += text.length
    if (total > 320_000) {
      truncated = true
      break
    }
  }

  const text = normalizeText(blocks.join('\n\n')).slice(0, 320_000)
  if (!text) throw new ExtractError(422, 'EPUB 里没有可提取的文字（可能是纯图片漫画）', 'epub_empty')

  const warnings: string[] = []
  if (chapters.length > MAX_CHAPTERS) warnings.push(`EPUB 共 ${chapters.length} 章，只提取了前 ${MAX_CHAPTERS} 章`)
  if (truncated) warnings.push('EPUB 内容超过 32 万字符，已截断')

  return {
    format: 'epub',
    title,
    text,
    meta: { chapters: chapters.length },
    warnings,
    truncated,
    chars: text.length,
  }
}
