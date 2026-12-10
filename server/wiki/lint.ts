import type { Issue, WikiPage } from '../types.js'
import { getWiki, listPages, listRawSources, readIndex, resolvePageRef } from './store.js'

export type LintReport = {
  issues: Issue[]
  stats: {
    pages: number
    links: number
    broken: number
    orphans: number
    chars: number
    updatedAt: string
  }
}

export async function lintWiki(spaceId: string, wikiId: string): Promise<LintReport> {
  const wiki = await getWiki(spaceId, wikiId)
  const pages = await listPages(spaceId, wikiId)
  const raws = await listRawSources(spaceId, wikiId)
  const index = await readIndex(spaceId, wikiId)
  const rawIds = new Set(raws.map((r) => r.id))

  const issues: Issue[] = []
  const inbound = new Map<string, number>(pages.map((p) => [p.slug, 0]))
  const titleCount = new Map<string, WikiPage[]>()
  let linkTotal = 0
  let broken = 0

  const push = (issue: Omit<Issue, 'id'>) => {
    issues.push({ ...issue, id: `${issue.code}:${issue.slug ?? 'wiki'}:${issues.length}` })
  }

  for (const page of pages) {
    const key = page.meta.title.trim().toLowerCase()
    titleCount.set(key, [...(titleCount.get(key) ?? []), page])

    if (!page.meta.summary) {
      push({ level: 'warn', code: 'missing_summary', slug: page.slug, message: `「${page.meta.title}」没有一句话摘要`, hint: '摘要会进入 index.md，是模型导航的第一入口。' })
    }
    if (page.body.trim().length < 120) {
      push({ level: 'warn', code: 'thin_content', slug: page.slug, message: `「${page.meta.title}」内容过短（${page.body.trim().length} 字符）`, hint: '可以重新摄入相关资料，或手动补充。' })
    }
    if (!page.meta.sources.length) {
      if (raws.length > 0) {
        push({ level: 'info', code: 'no_source', slug: page.slug, message: `「${page.meta.title}」没有关联原始资料` })
      }
    } else {
      const missing = page.meta.sources.filter((id) => !rawIds.has(id))
      if (missing.length) {
        push({ level: 'info', code: 'missing_raw', slug: page.slug, message: `「${page.meta.title}」引用的原始资料已不存在（${missing.join(', ')}）` })
      }
    }

    for (const link of page.links) {
      linkTotal += 1
      const target = resolvePageRef(pages, link)
      if (!target) {
        broken += 1
        push({ level: 'error', code: 'broken_link', slug: page.slug, message: `「${page.meta.title}」里的 [[${link}]] 指向不存在的页面`, hint: '改成已有页面的 slug，或删掉这个链接。' })
      } else if (target.slug !== page.slug) {
        inbound.set(target.slug, (inbound.get(target.slug) ?? 0) + 1)
      }
    }
  }

  for (const [, group] of titleCount) {
    if (group.length > 1) {
      push({ level: 'warn', code: 'duplicate_title', message: `有 ${group.length} 个页面用了同一个标题「${group[0]!.meta.title}」`, hint: '同名页面会让 [[双链]] 产生歧义。' })
    }
  }

  const orphans = pages.filter((p) => (inbound.get(p.slug) ?? 0) === 0 && p.meta.type !== 'overview')
  if (pages.length > 1) {
    for (const page of orphans) {
      push({ level: 'warn', code: 'orphan', slug: page.slug, message: `「${page.meta.title}」没有任何页面链接到它` })
    }
  }

  if (!index.trim()) {
    push({ level: 'error', code: 'missing_index', message: 'index.md 不存在', hint: '点击「重建索引」即可生成。' })
  } else {
    for (const page of pages) {
      if (!index.includes(`[[${page.slug}`) && !index.includes(`|${page.meta.title}]]`)) {
        push({ level: 'info', code: 'index_drift', slug: page.slug, message: `index.md 里没有「${page.meta.title}」`, hint: '重建索引即可修复。' })
      }
    }
  }

  const order = { error: 0, warn: 1, info: 2 }
  issues.sort((a, b) => order[a.level] - order[b.level])

  return {
    issues,
    stats: {
      pages: pages.length,
      links: linkTotal,
      broken,
      orphans: orphans.length,
      chars: pages.reduce((sum, p) => sum + p.body.length, 0),
      updatedAt: wiki.updatedAt,
    },
  }
}
