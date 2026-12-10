import type { Citation, RetrievalSettings } from '../types.js'
import { makeSnippet, searchChunks } from './search.js'
import { getWiki, listPages, readIndex } from './store.js'
import type { WikiMeta } from '../types.js'

export type MountedWiki = {
  meta: WikiMeta
  index: string
  pageCount: number
}

export type BuiltContext = {
  citations: Citation[]
  contextBlock: string
  wikis: MountedWiki[]
  chars: number
  usedPages: number
}

export async function loadMountedWikis(spaceId: string, wikiIds: string[]): Promise<MountedWiki[]> {
  const out: MountedWiki[] = []
  for (const wikiId of wikiIds) {
    const meta = await getWiki(spaceId, wikiId)
    const [index, pages] = await Promise.all([readIndex(spaceId, wikiId), listPages(spaceId, wikiId)])
    out.push({ meta, index, pageCount: pages.length })
  }
  return out
}

const INDEX_BUDGET_PER_WIKI = 1800

/**
 * Retrieval strategy (deliberately simple and inspectable):
 *   index.md of mounted wikis (navigation) + BM25 evidence chunks (citations).
 * This mirrors Karpathy's "read the index first, then drill down" workflow.
 */
export async function buildContext(
  spaceId: string,
  wikiIds: string[],
  query: string,
  retrieval: RetrievalSettings,
): Promise<BuiltContext> {
  const wikis = await loadMountedWikis(spaceId, wikiIds)
  const budget = retrieval.maxChars

  const indexParts: string[] = []
  let indexChars = 0
  if (retrieval.includeIndex) {
    for (const wiki of wikis) {
      const excerpt = wiki.index.trim().slice(0, INDEX_BUDGET_PER_WIKI)
      if (!excerpt) continue
      indexChars += excerpt.length
      indexParts.push(`### 索引 · ${wiki.meta.name}（wiki: ${wiki.meta.id}）\n${excerpt}`)
    }
  }

  const chunks = await searchChunks(spaceId, wikiIds, query, {
    limit: retrieval.topK,
    perWiki: retrieval.perWiki,
  })

  const citations: Citation[] = []
  const evidenceParts: string[] = []
  let used = 0
  let evidenceChars = 0
  const evidenceBudget = Math.max(1200, budget - indexChars)

  for (const { chunk, score } of chunks) {
    const text = chunk.text.slice(0, Math.min(1800, Math.max(300, evidenceBudget - evidenceChars)))
    if (!text) break
    if (evidenceChars + text.length > evidenceBudget) break
    const citation: Citation = {
      index: citations.length + 1,
      wikiId: chunk.wikiId,
      wikiName: chunk.wikiName,
      slug: chunk.slug,
      title: chunk.title,
      heading: chunk.heading,
      excerpt: makeSnippet(text, query, 420),
      score: Math.round(score * 1000) / 1000,
      sources: chunk.sources,
    }
    citations.push(citation)
    evidenceParts.push(`[${citation.index}] 《${chunk.title}》${chunk.heading ? ` › ${chunk.heading}` : ''} · ${chunk.wikiName}\n${text}`)
    evidenceChars += text.length
    used += 1
  }

  const header = [
    '## 当前挂载的 Wiki',
    ...wikis.map((w, i) => `${i + 1}. ${w.meta.name} — ${w.meta.description || '暂无描述'}（${w.pageCount} 页）`),
  ].join('\n')

  const contextBlock = [
    header,
    indexParts.length ? `\n## Wiki 索引\n${indexParts.join('\n\n')}` : '',
    evidenceParts.length ? `\n## 资料（引用编号以此为准）\n${evidenceParts.join('\n\n')}` : '\n## 资料\n（没有检索到相关片段）',
  ].join('\n')

  return { citations, contextBlock, wikis, chars: contextBlock.length, usedPages: new Set(citations.map((c) => c.slug)).size }
}
