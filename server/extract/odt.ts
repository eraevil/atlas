import { decodeXmlEntities, normalizeText } from '../util/text.js'
import { openZip, readZipText, xmlInnerText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

export async function extractOdt(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const content = await readZipText(zip, 'content.xml')
  if (!content) throw new ExtractError(422, 'ODT 缺少 content.xml，无法解析', 'odt_invalid')
  const meta = await readZipText(zip, 'meta.xml')
  const title = xmlInnerText(meta?.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1] ?? '')

  let xml = content
    .replace(/<text:h[^>]*text:outline-level="(\d)"[^>]*>/gi, (_m, level: string) => `\n\n${'#'.repeat(Math.min(6, Number(level) || 2))} `)
    .replace(/<text:h[^>]*>/gi, '\n\n## ')
    .replace(/<\/text:h>/gi, '\n\n')
    .replace(/<text:p[^>]*>/gi, '\n')
    .replace(/<\/text:p>/gi, '\n')
    .replace(/<text:tab\/>/gi, '\t')
    .replace(/<text:line-break\/>/gi, '\n')
    .replace(/<text:s\/>/gi, ' ')
    .replace(/<\/table:table-cell>/gi, ' | ')
    .replace(/<\/table:table-row>/gi, '\n')
    .replace(/<[^>]+>/g, '')

  xml = decodeXmlEntities(xml).replace(/ *\| *\n/g, '\n')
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
