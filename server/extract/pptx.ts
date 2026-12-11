import { normalizeText } from '../util/text.js'
import { restoreTables, tableToMarkdown, type TableCell } from '../util/tables.js'
import { attr, collectTextRuns, coreTitle, openZip, readZipText } from './zip.js'
import { ExtractError, type ExtractResult } from './types.js'

function slideNumber(name: string): number {
  return Number(name.match(/slide(\d+)\.xml$/)?.[1] ?? 0)
}

function positive(value: string): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

/** Turn a `<a:tbl>` into a Markdown table, keeping merged-cell positions. */
function pptxTable(block: string): string {
  const rows: TableCell[][] = []
  for (const rowXml of block.match(/<a:tr\b[^>]*>[\s\S]*?<\/a:tr>/g) ?? []) {
    const cells: TableCell[] = []
    for (const cellXml of rowXml.match(/<a:tc\b[^>]*>[\s\S]*?<\/a:tc>/g) ?? []) {
      const tag = cellXml.slice(0, cellXml.indexOf('>') + 1)
      // Continuation cells of a merged area carry no value of their own.
      if (/^(?:1|true)$/.test(attr(tag, 'hMerge')) || /^(?:1|true)$/.test(attr(tag, 'vMerge'))) continue
      const paragraphs = (cellXml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) ?? [])
        .map((paragraph) => collectTextRuns(paragraph, 'a:t').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
      cells.push({
        text: paragraphs.join('\n'),
        colspan: positive(attr(tag, 'gridSpan')),
        rowspan: positive(attr(tag, 'rowSpan')),
      })
    }
    rows.push(cells)
  }
  return tableToMarkdown(rows)
}

function liftTables(xml: string): { xml: string; tables: string[] } {
  const tables: string[] = []
  const withoutTables = xml.replace(/<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/g, (block) => {
    const markdown = pptxTable(block)
    if (!markdown) return ''
    const token = `@@ATLAS-TABLE-${tables.length}@@`
    tables.push(markdown)
    return `<a:p><a:r><a:t>${token}</a:t></a:r></a:p>`
  })
  return { xml: withoutTables, tables }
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
    const raw = (await readZipText(zip, name)) ?? ''
    const { xml, tables } = liftTables(raw)
    const paragraphs = xml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) ?? []
    const lines = paragraphs
      .map((paragraph) => collectTextRuns(paragraph))
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    const notesName = `ppt/notesSlides/notesSlide${index + 1}.xml`
    let note = ''
    if (notesNames.has(notesName)) {
      const notesRaw = (await readZipText(zip, notesName)) ?? ''
      const lifted = liftTables(notesRaw)
      const notesText = (lifted.xml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) ?? [])
        .map((p) => collectTextRuns(p).replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n')
      note = restoreTables(notesText, lifted.tables)
    }
    if (!lines.length && !note) continue
    const parts = [`## Slide ${index + 1}`, '', ...(lines.length ? [restoreTables(lines.join('\n'), tables.map((table) => `\n${table}\n`))] : [])]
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
