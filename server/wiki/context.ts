import type { Citation, RetrievalSettings, WikiMeta } from '../types.js'
import { makeSnippet, searchChunks } from './search.js'
import { getSpace, getWiki, listPages, readIndex } from './store.js'
import { spreadsheetEvidence } from './spreadsheets.js'

export type MountRef = { spaceId: string; wikiId: string }

export type MountedWiki = {
  spaceId: string
  spaceName: string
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

const INDEX_BUDGET_PER_WIKI = 1800

export async function loadMountedWikis(mounts: MountRef[]): Promise<MountedWiki[]> {
  const out: MountedWiki[] = []
  const spaceNames = new Map<string, string>()
  for (const mount of mounts) {
    const meta = await getWiki(mount.spaceId, mount.wikiId)
    if (!spaceNames.has(mount.spaceId)) {
      spaceNames.set(mount.spaceId, (await getSpace(mount.spaceId)).name)
    }
    const [index, pages] = await Promise.all([
      readIndex(mount.spaceId, mount.wikiId),
      listPages(mount.spaceId, mount.wikiId),
    ])
    out.push({
      spaceId: mount.spaceId,
      spaceName: spaceNames.get(mount.spaceId)!,
      meta,
      index,
      pageCount: pages.length,
    })
  }
  return out
}

/**
 * Retrieval strategy (deliberately simple and inspectable):
 *   index.md of mounted wikis (navigation) + BM25 evidence chunks (citations).
 * Supports wikis from multiple spaces, which is what an API "expert" needs.
 */
export async function buildContextForMounts(
  mounts: MountRef[],
  query: string,
  retrieval: RetrievalSettings,
): Promise<BuiltContext> {
  const wikis = await loadMountedWikis(mounts)
  const budget = retrieval.maxChars

  const tableEvidence = await spreadsheetEvidence(
    wikis.map((wiki) => ({ spaceId: wiki.spaceId, wikiId: wiki.meta.id, meta: wiki.meta })),
    query,
    Math.floor(budget * 0.65),
    Math.min(3, retrieval.topK),
  )
  const tableChars = tableEvidence.reduce((sum, evidence) => sum + evidence.text.length, 0)
  const indexParts: string[] = []
  let indexChars = 0
  if (retrieval.includeIndex) {
    for (const wiki of wikis) {
      const excerpt = wiki.index.trim().slice(0, Math.min(INDEX_BUDGET_PER_WIKI, Math.max(0, budget - tableChars - indexChars - 1200)))
      if (!excerpt) continue
      indexChars += excerpt.length
      indexParts.push(`### 索引 · ${wiki.meta.name}（${wiki.spaceName}）\n${excerpt}`)
    }
  }

  const groups = new Map<string, string[]>()
  for (const mount of mounts) {
    const list = groups.get(mount.spaceId) ?? []
    list.push(mount.wikiId)
    groups.set(mount.spaceId, list)
  }

  const chunks = []
  for (const [spaceId, wikiIds] of groups) {
    chunks.push(
      ...(await searchChunks(spaceId, wikiIds, query, {
        limit: retrieval.topK * 2,
        perWiki: retrieval.perWiki,
      })),
    )
  }
  chunks.sort((a, b) => b.score - a.score)

  const citations: Citation[] = []
  const evidenceParts: string[] = []
  for (const evidence of tableEvidence) {
    const citation = { ...evidence.citation, index: citations.length + 1 }
    citations.push(citation)
    evidenceParts.push(`[${citation.index}] 《${citation.title}》 · 原始表格统计\n${evidence.text}`)
  }
  let evidenceChars = tableChars
  const evidenceBudget = Math.max(1200, budget - indexChars)

  for (const { chunk, score } of chunks) {
    if (citations.length >= retrieval.topK) break
    const text = chunk.text.slice(0, Math.min(1800, Math.max(300, evidenceBudget - evidenceChars)))
    if (!text) break
    if (evidenceChars + text.length > evidenceBudget) break
    const citation: Citation = {
      index: citations.length + 1,
      spaceId: chunk.spaceId,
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
    evidenceParts.push(
      `[${citation.index}] 《${chunk.title}》${chunk.heading ? ` › ${chunk.heading}` : ''} · ${chunk.wikiName}\n${text}`,
    )
    evidenceChars += text.length
  }

  const header = [
    '## 当前挂载的 Wiki',
    ...wikis.map(
      (w, i) => `${i + 1}. ${w.meta.name}（${w.spaceName}） — ${w.meta.description || '暂无描述'}（${w.pageCount} 页）`,
    ),
  ].join('\n')

  const contextBlock = [
    header,
    indexParts.length ? `\n## Wiki 索引\n${indexParts.join('\n\n')}` : '',
    evidenceParts.length
      ? `\n## 资料（引用编号以此为准）\n${evidenceParts.join('\n\n')}`
      : '\n## 资料\n（没有检索到相关片段）',
  ].join('\n')

  return {
    citations,
    contextBlock,
    wikis,
    chars: contextBlock.length,
    usedPages: new Set(citations.filter((c) => !c.rawId).map((c) => `${c.spaceId}/${c.wikiId}/${c.slug}`)).size,
  }
}

/** Internal chat still mounts wikis of a single space. */
export async function buildContext(
  spaceId: string,
  wikiIds: string[],
  query: string,
  retrieval: RetrievalSettings,
): Promise<BuiltContext> {
  return buildContextForMounts(
    wikiIds.map((wikiId) => ({ spaceId, wikiId })),
    query,
    retrieval,
  )
}
