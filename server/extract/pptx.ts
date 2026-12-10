import { normalizeText } from '../util/text.js'
import { collectTextRuns, coreTitle, openZip, readZipText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

function slideNumber(name: string): number {
  return Number(name.match(/slide(\d+)\.xml$/)?.[1] ?? 0)
}

export async function extractPptx(buffer: Buffer): Promise<ExtractResult> {
  const zip = await openZip(buffer)
  const title = await coreTitle(zip)
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => slideNumber(a) - slideNumber(b))

  if (!slideNames.length) throw new ExtractError(422, '没有在演示文稿里找到幻灯片', 'pptx_empty')

  const warnings: string[] = []
  const blocks: string[] = []
  const notesNames = new Set(Object.keys(zip.files).filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name)))

  for (const [index, name] of slideNames.slice(0, 120).entries()) {
    const xml = (await readZipText(zip, name)) ?? ''
    const paragraphs = xml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) ?? []
    const lines = paragraphs
      .map((paragraph) => collectTextRuns(paragraph))
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    const notesName = `ppt/notesSlides/notesSlide${index + 1}.xml`
    let note = ''
    if (notesNames.has(notesName)) {
      const notesXml = (await readZipText(zip, notesName)) ?? ''
      note = (notesXml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) ?? [])
        .map((p) => collectTextRuns(p).replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
    }
    if (!lines.length && !note) continue
    const parts = [`## Slide ${index + 1}`, '', ...(lines.length ? [lines.join('\n')] : [])]
    if (note) parts.push('', `> 备注：${note}`)
    blocks.push(parts.join('\n'))
  }

  if (slideNames.length > 120) warnings.push(`演示文稿共 ${slideNames.length} 页，只提取了前 120 页`)

  const text = normalizeText(blocks.join('\n\n'))
  if (!text) throw new ExtractError(422, '演示文稿里没有可提取的文字（可能都是图片）', 'pptx_empty')
  return {
    format: 'pptx',
    title,
    text,
    meta: { slides: slideNames.length },
    warnings,
    truncated: false,
    chars: text.length,
  }
}
