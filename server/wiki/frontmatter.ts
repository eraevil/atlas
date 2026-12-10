import yaml from 'js-yaml'
import type { PageMeta, PageType } from '../types.js'

const PAGE_TYPES: PageType[] = ['overview', 'concept', 'entity', 'source', 'synthesis', 'note']

export const TYPE_LABELS: Record<PageType, string> = {
  overview: '总览',
  concept: '概念',
  entity: '实体',
  source: '来源',
  synthesis: '综合',
  note: '笔记',
}

export type ParsedPage = { meta: PageMeta; body: string }

export function emptyMeta(title = '未命名页面'): PageMeta {
  const now = new Date().toISOString()
  return { title, summary: '', tags: [], type: 'note', sources: [], created: now, updated: now }
}

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return fallback
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => asString(v).trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean)
  return []
}

export function normalizeMeta(raw: Record<string, unknown>, fallbackTitle: string): PageMeta {
  const type = asString(raw.type, 'note').toLowerCase() as PageType
  const now = new Date().toISOString()
  return {
    title: asString(raw.title, fallbackTitle).trim() || fallbackTitle,
    summary: asString(raw.summary).trim(),
    tags: asStringArray(raw.tags).slice(0, 20),
    type: PAGE_TYPES.includes(type) ? type : 'note',
    sources: asStringArray(raw.sources).slice(0, 50),
    created: asString(raw.created, now) || now,
    updated: asString(raw.updated, now) || now,
  }
}

/** Split YAML frontmatter from a markdown file. Tolerant to hand-edited / broken YAML. */
export function splitFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const text = raw.replace(/^\uFEFF/, '')
  if (!text.startsWith('---')) return { data: {}, body: text.trim() }
  const end = text.indexOf('\n---', 3)
  if (end < 0) return { data: {}, body: text.trim() }
  const yamlText = text.slice(3, end).trim()
  const body = text.slice(end + 4).replace(/^\r?\n/, '')
  let data: Record<string, unknown> = {}
  try {
    const parsed = yaml.load(yamlText)
    if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>
  } catch {
    data = {}
  }
  return { data, body: body.trim() }
}

export function parsePage(raw: string, fallbackTitle: string): ParsedPage {
  const { data, body } = splitFrontmatter(raw)
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim()
  return { meta: normalizeMeta(data, heading || fallbackTitle), body }
}

export function serializePage(meta: PageMeta, body: string): string {
  const front = yaml.dump(
    {
      title: meta.title,
      summary: meta.summary,
      type: meta.type,
      tags: meta.tags,
      sources: meta.sources,
      created: meta.created,
      updated: meta.updated,
    },
    { lineWidth: -1, noRefs: true, quotingType: '"', forceQuotes: false },
  )
  return `---\n${front}---\n\n${body.trim()}\n`
}

const WIKILINK = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g

export function extractLinks(body: string): string[] {
  const out = new Set<string>()
  // Never treat code samples as real wiki links.
  const text = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '')
  for (const match of text.matchAll(WIKILINK)) {
    const target = match[1]?.trim()
    if (target) out.add(target)
  }
  return [...out]
}

export function isPageType(value: string): value is PageType {
  return (PAGE_TYPES as string[]).includes(value)
}

export { PAGE_TYPES }
