import { isMarkdownTable, splitMarkdownTables } from '../util/tables.js'
import type { SearchHit, WikiPage } from '../types.js'
import { listPages, getWiki } from './store.js'

export type Chunk = {
  key: string
  spaceId: string
  wikiId: string
  wikiName: string
  slug: string
  title: string
  heading: string
  text: string
  sources: string[]
  tokens: string[]
  tf: Map<string, number>
  length: number
}

type WikiIndex = {
  signature: string
  chunks: Chunk[]
  df: Map<string, number>
  avgdl: number
}

const indexCache = new Map<string, WikiIndex>()

const LATIN = /[a-z0-9][a-z0-9_+#.-]*/g
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]+/g
const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/

const STOPWORDS = new Set([
  'the','a','an','of','to','and','in','is','it','for','on','with','as','at','by','this','that','from','or','be','are',
  'was','were','will','can','not','you','we','they','he','she','but','if','then','than','so','do','does','did','has','have',
])

/** Bigrams for CJK runs (good recall without a dictionary), words for latin. */
export function tokenize(text: string): string[] {
  const lower = text.toLowerCase()
  const out: string[] = []
  for (const match of lower.matchAll(LATIN)) {
    const token = match[0]
    if (token.length > 1 && !STOPWORDS.has(token)) out.push(token)
  }
  for (const match of lower.matchAll(CJK)) {
    const run = match[0]
    if (run.length === 1) {
      if (CJK_CHAR.test(run)) out.push(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i++) out.push(run.slice(i, i + 2))
  }
  return out
}

type Section = { heading: string; text: string }

function splitSections(body: string): Section[] {
  const lines = body.split('\n')
  const sections: Section[] = []
  let stack: { level: number; text: string }[] = []
  let current: Section = { heading: '', text: '' }
  let fence = false

  const flush = () => {
    if (current.text.trim()) sections.push({ heading: current.heading, text: current.text.trim() })
    current = { heading: stack.map((s) => s.text).join(' › '), text: '' }
  }

  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence
    const heading = fence ? null : line.match(/^(#{1,6})\s+(.+?)\s*$/)
    if (heading) {
      flush()
      const level = heading[1]!.length
      stack = stack.filter((s) => s.level < level)
      stack.push({ level, text: heading[2]!.trim() })
      current = { heading: stack.map((s) => s.text).join(' › '), text: '' }
      continue
    }
    current.text += line + '\n'
  }
  flush()
  return sections
}

function splitLong(text: string, max = 1000, overlap = 160): string[] {
  if (text.length <= max) return [text]
  const paragraphs = splitMarkdownTables(text, max).split(/\n{2,}/)
  const out: string[] = []
  let buffer = ''
  for (const paragraph of paragraphs) {
    if (isMarkdownTable(paragraph)) {
      if (buffer.trim()) out.push(buffer.trim())
      out.push(paragraph)
      buffer = ''
      continue
    }
    if (buffer && buffer.length + paragraph.length + 2 > max) {
      out.push(buffer.trim())
      buffer = buffer.slice(Math.max(0, buffer.length - overlap)) + '\n\n'
    }
    if (paragraph.length > max) {
      if (buffer.trim()) out.push(buffer.trim())
      buffer = ''
      for (let i = 0; i < paragraph.length; i += max - overlap) out.push(paragraph.slice(i, i + max))
      continue
    }
    buffer += paragraph + '\n\n'
  }
  if (buffer.trim()) out.push(buffer.trim())
  return out.filter(Boolean)
}

function buildChunks(pages: WikiPage[], spaceId: string, wikiId: string, wikiName: string): Chunk[] {
  const chunks: Chunk[] = []
  for (const page of pages) {
    const sections = splitSections(page.body)
    let ord = 0
    for (const section of sections) {
      for (const piece of splitLong(section.text)) {
        const heading = section.heading
        const text = `${page.meta.title}${heading ? ' › ' + heading : ''}\n\n${piece}`
        const tokens = [...tokenize(page.meta.title), ...tokenize(page.meta.title), ...tokenize(page.meta.title), ...tokenize(piece)]
        const tf = new Map<string, number>()
        for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1)
        chunks.push({
          key: `${wikiId}/${page.slug}#${ord}`,
          spaceId,
          wikiId,
          wikiName,
          slug: page.slug,
          title: page.meta.title,
          heading,
          text,
          sources: page.meta.sources,
          tokens,
          tf,
          length: tokens.length,
        })
        ord += 1
      }
    }
  }
  return chunks
}

function pageCount(pages: WikiPage[]): string {
  return pages.map((p) => `${p.slug}:${p.meta.updated}`).join('|')
}

async function getIndex(spaceId: string, wikiId: string): Promise<WikiIndex> {
  const [pages, wiki] = await Promise.all([listPages(spaceId, wikiId), getWiki(spaceId, wikiId)])
  const signature = pageCount(pages)
  const cacheKey = `${spaceId}/${wikiId}`
  const cached = indexCache.get(cacheKey)
  if (cached && cached.signature === signature) return cached

  const chunks = buildChunks(pages, spaceId, wikiId, wiki.name)
  const df = new Map<string, number>()
  for (const chunk of chunks) {
    for (const token of new Set(chunk.tokens)) df.set(token, (df.get(token) ?? 0) + 1)
  }
  const avgdl = chunks.reduce((sum, c) => sum + c.length, 0) / (chunks.length || 1)
  const index: WikiIndex = { signature, chunks, df, avgdl }
  indexCache.set(cacheKey, index)
  return index
}

export function invalidateIndex(spaceId: string, wikiId: string): void {
  indexCache.delete(`${spaceId}/${wikiId}`)
}

export type ScoredChunk = { chunk: Chunk; score: number }

export async function searchChunks(
  spaceId: string,
  wikiIds: string[],
  query: string,
  opts: { limit?: number; perWiki?: number } = {},
): Promise<ScoredChunk[]> {
  const queryTokens = [...new Set(tokenize(query))]
  if (!queryTokens.length) return []
  const limit = opts.limit ?? 12
  const perWiki = opts.perWiki ?? 5
  const k1 = 1.2
  const b = 0.75
  const lowered = query.toLowerCase().trim()

  const results: ScoredChunk[] = []
  for (const wikiId of wikiIds) {
    let index: WikiIndex
    try {
      index = await getIndex(spaceId, wikiId)
    } catch {
      continue
    }
    const n = index.chunks.length
    if (!n) continue
    const idf = new Map<string, number>()
    for (const token of queryTokens) {
      const df = index.df.get(token) ?? 0
      idf.set(token, Math.log(1 + (n - df + 0.5) / (df + 0.5)))
    }
    const scored: ScoredChunk[] = []
    for (const chunk of index.chunks) {
      let score = 0
      for (const token of queryTokens) {
        const tf = chunk.tf.get(token)
        if (!tf) continue
        const denom = tf + k1 * (1 - b + (b * chunk.length) / (index.avgdl || 1))
        score += (idf.get(token) ?? 0) * ((tf * (k1 + 1)) / (denom || 1))
      }
      if (score <= 0) continue
      if (lowered && chunk.title.toLowerCase().includes(lowered)) score += 3
      if (lowered && chunk.title.toLowerCase() === lowered) score += 4
      scored.push({ chunk, score })
    }
    scored.sort((a, b2) => b2.score - a.score)
    results.push(...scored.slice(0, perWiki))
  }
  return results.sort((a, b2) => b2.score - a.score).slice(0, limit)
}

function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, '$2$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function makeSnippet(text: string, query: string, length = 240): string {
  const clean = stripMarkdown(text)
  const needle = query.trim().toLowerCase()
  let at = needle ? clean.toLowerCase().indexOf(needle.slice(0, Math.min(12, needle.length))) : -1
  if (at < 0 && needle) {
    for (const token of tokenize(query)) {
      at = clean.toLowerCase().indexOf(token)
      if (at >= 0) break
    }
  }
  const start = at >= 0 ? Math.max(0, at - Math.floor(length / 3)) : 0
  const slice = clean.slice(start, start + length)
  return `${start > 0 ? '…' : ''}${slice}${start + length < clean.length ? '…' : ''}`
}

/** Page-level hits for the wiki search box. */
export async function searchWiki(
  spaceId: string,
  wikiIds: string[],
  query: string,
  limit = 20,
): Promise<SearchHit[]> {
  const chunks = await searchChunks(spaceId, wikiIds, query, { limit: limit * 3, perWiki: limit })
  const byPage = new Map<string, SearchHit>()
  for (const { chunk, score } of chunks) {
    const key = `${chunk.wikiId}/${chunk.slug}`
    const prev = byPage.get(key)
    if (!prev) {
      byPage.set(key, {
        wikiId: chunk.wikiId,
        slug: chunk.slug,
        title: chunk.title,
        heading: chunk.heading,
        snippet: makeSnippet(chunk.text, query),
        score,
      })
    } else {
      prev.score += score * 0.15
    }
  }
  return [...byPage.values()].sort((a, b) => b.score - a.score).slice(0, limit)
}
