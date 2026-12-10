import JSZip from 'jszip'
import { decodeXmlEntities, xmlInnerText } from '../util/text.js'
export { xmlInnerText } from '../util/text.js'
import { ExtractError } from './types.js'

export async function openZip(buffer: Buffer): Promise<JSZip> {
  try {
    return await JSZip.loadAsync(buffer)
  } catch {
    throw new ExtractError(422, '文件损坏，或者不是有效的 Office / EPUB 文档', 'bad_zip')
  }
}

export async function readZipText(zip: JSZip, entry: string): Promise<string | null> {
  const file = zip.file(entry)
  if (!file) return null
  return file.async('string')
}

export function xmlText(xml: string): string {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim()
}

/** Office documents store a human title in docProps/core.xml. */
export async function coreTitle(zip: JSZip): Promise<string> {
  const core = await readZipText(zip, 'docProps/core.xml')
  if (!core) return ''
  const match = core.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)
  return match?.[1] ? xmlInnerText(match[1]) : ''
}

export function attr(tag: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = tag.match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*"([^"]*)"`, 'i')) ?? tag.match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*'([^']*)'`, 'i'))
  return match?.[1] ? decodeXmlEntities(match[1]) : ''
}

/** Pull all <a:t> / <w:t> style runs out of a paragraph block. */
export function collectTextRuns(xml: string, tag = 'a:t'): string {
  const pattern = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi')
  let out = ''
  for (const match of xml.matchAll(pattern)) out += decodeXmlEntities(match[1] ?? '')
  return out
}
