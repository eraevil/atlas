import type { PageType, Provider, WikiPage } from './types.js'
import { ApiError } from './util/http.js'
import { slugify } from './util/fsx.js'
import { completeChat, type ChatOptions } from './llm/client.js'
import { INGEST_PAGE_SYSTEM, INGEST_PLAN_SYSTEM, ingestPageUser, ingestPlanUser } from './llm/prompts.js'
import {
  addRawSource,
  appendLog,
  getWiki,
  listPages,
  rebuildIndex,
  updatePage,
  writePageRaw,
} from './wiki/store.js'
import { emptyMeta, isPageType } from './wiki/frontmatter.js'
import { invalidateIndex } from './wiki/search.js'

export type PlannedPage = {
  action: 'create' | 'update'
  title: string
  slug?: string
  type: PageType
  summary: string
  tags: string[]
  outline: string[]
}

export type IngestEvent =
  | { type: 'stage'; stage: 'prepare' | 'plan' | 'write' | 'index'; message: string }
  | { type: 'plan'; summary: string; pages: PlannedPage[] }
  | { type: 'page'; status: 'start' | 'done' | 'error'; index: number; total: number; title: string; slug?: string; action?: string; message?: string }
  | { type: 'done'; summary: string; pages: { slug: string; title: string; action: string }[]; warnings: string[] }
  | { type: 'error'; message: string }

export type IngestOptions = {
  spaceId: string
  wikiId: string
  title: string
  content: string
  url?: string
  provider: Provider
  model: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  emit: (event: IngestEvent) => void
}

export function parseJsonLoose(text: string): unknown {
  let candidate = text.trim()
  if (candidate.startsWith('```')) candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) throw new ApiError(502, '模型返回的不是 JSON，无法解析摄入计划', 'ingest_parse')
  const slice = candidate.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1')
  try {
    return JSON.parse(slice)
  } catch {
    throw new ApiError(502, '模型返回的 JSON 格式不合法，请重试或换一个模型', 'ingest_parse')
  }
}

function coercePlan(raw: unknown, existing: WikiPage[]): { summary: string; pages: PlannedPage[] } {
  const data = raw as { summary?: unknown; pages?: unknown }
  const list = Array.isArray(data?.pages) ? data.pages : []
  const titles = new Set(existing.map((p) => p.meta.title.toLowerCase()))
  const pages: PlannedPage[] = []
  for (const item of list.slice(0, 8)) {
    const entry = item as Record<string, unknown>
    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    if (!title) continue
    if (pages.some((p) => p.title.toLowerCase() === title.toLowerCase())) continue
    const action = entry.action === 'update' && typeof entry.slug === 'string' ? 'update' : 'create'
    const slug = typeof entry.slug === 'string' ? entry.slug.trim() : undefined
    if (action === 'update' && (!slug || !existing.some((p) => p.slug === slug))) continue
    if (action === 'create' && titles.has(title.toLowerCase())) continue
    const type = typeof entry.type === 'string' && isPageType(entry.type) ? entry.type : 'concept'
    pages.push({
      action,
      title,
      slug: action === 'update' ? slug : undefined,
      type,
      summary: typeof entry.summary === 'string' ? entry.summary.trim() : '',
      tags: Array.isArray(entry.tags) ? entry.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8) : [],
      outline: Array.isArray(entry.outline) ? entry.outline.map((t) => String(t).trim()).filter(Boolean).slice(0, 10) : [],
    })
  }
  if (!pages.length) {
    throw new ApiError(502, '模型没有规划出可用的页面，建议换一个更强的模型或缩短资料', 'ingest_empty_plan')
  }
  const summary = typeof data?.summary === 'string' ? data.summary.trim() : ''
  return { summary, pages }
}

function cleanGenerated(text: string, title: string): string {
  let body = text.trim()
  body = body.replace(/^```(?:markdown|md)?\s*\n?/i, '').replace(/\n?```\s*$/, '')
  if (body.startsWith('---')) {
    const end = body.indexOf('\n---', 3)
    if (end > 0) body = body.slice(end + 4).replace(/^\r?\n/, '')
  }
  const lines = body.split('\n')
  if (lines[0]?.match(/^#\s+/) && lines[0].replace(/^#\s+/, '').trim() === title.trim()) {
    body = lines.slice(1).join('\n').trim()
  }
  return body || `_模型没有生成内容。_`
}

function uniqueSlug(title: string, existing: WikiPage[]): string {
  const base = slugify(title)
  let slug = base
  let n = 2
  while (existing.some((p) => p.slug === slug)) slug = `${base}-${n++}`.slice(0, 80)
  return slug
}

async function completeJson(options: ChatOptions): Promise<string> {
  try {
    const result = await completeChat({ ...options, json: true })
    return result.content
  } catch (err) {
    // Some OpenAI-compatible gateways reject response_format; retry plainly.
    if (err instanceof ApiError && err.status === 400) {
      const result = await completeChat(options)
      return result.content
    }
    throw err
  }
}

export async function runIngest(opts: IngestOptions): Promise<void> {
  const { spaceId, wikiId, emit, signal } = opts
  const ensureAlive = () => {
    if (signal?.aborted) throw new ApiError(499, '已取消', 'cancelled')
  }

  emit({ type: 'stage', stage: 'prepare', message: '保存原始资料…' })
  const raw = await addRawSource(spaceId, wikiId, { title: opts.title, content: opts.content, url: opts.url })
  const wiki = await getWiki(spaceId, wikiId)
  const existing = await listPages(spaceId, wikiId)

  ensureAlive()
  emit({ type: 'stage', stage: 'plan', message: '分析资料，规划 Wiki 页面…' })
  const planText = await completeJson({
    provider: opts.provider,
    model: opts.model,
    temperature: 0.2,
    maxTokens: Math.min(4096, opts.maxTokens ?? 4096),
    signal,
    messages: [
      { role: 'system', content: INGEST_PLAN_SYSTEM },
      { role: 'user', content: ingestPlanUser({ wiki, existing, sourceTitle: opts.title, sourceText: opts.content }) },
    ],
  })

  const { summary, pages } = coercePlan(parseJsonLoose(planText), existing)
  emit({ type: 'plan', summary, pages })

  const created: { slug: string; title: string; action: string }[] = []
  const warnings: string[] = []
  const working = [...existing]

  for (let i = 0; i < pages.length; i++) {
    const item = pages[i]!
    ensureAlive()
    emit({ type: 'page', status: 'start', index: i + 1, total: pages.length, title: item.title, action: item.action })
    const target = item.action === 'update' ? working.find((p) => p.slug === item.slug) : undefined
    const related = target ? [{ title: target.meta.title, body: target.body }] : []
    try {
      emit({ type: 'stage', stage: 'write', message: `写作 ${i + 1}/${pages.length}：${item.title}` })
      const result = await completeChat({
        provider: opts.provider,
        model: opts.model,
        temperature: opts.temperature ?? 0.4,
        maxTokens: Math.min(4096, opts.maxTokens ?? 4096),
        signal,
        messages: [
          { role: 'system', content: INGEST_PAGE_SYSTEM },
          {
            role: 'user',
            content: ingestPageUser({
              wiki,
              page: item,
              existingTitles: working.map((p) => ({ slug: p.slug, title: p.meta.title })),
              relatedBodies: related.filter((r) => r.body.length > 0),
              sourceTitle: opts.title,
              sourceText: opts.content,
            }),
          },
        ],
      })
      const body = cleanGenerated(result.content, item.title)
      const now = new Date().toISOString()

      if (target) {
        const merged = `${target.body.trim()}\n\n## 更新 · ${now.slice(0, 10)}\n\n${body}`
        const updated = await updatePage(spaceId, wikiId, target.slug, {
          body: merged,
          summary: target.meta.summary || item.summary,
          sources: [...new Set([...target.meta.sources, raw.id])],
        })
        const idx = working.findIndex((p) => p.slug === target.slug)
        if (idx >= 0) working[idx] = updated
        created.push({ slug: target.slug, title: target.meta.title, action: 'update' })
        emit({ type: 'page', status: 'done', index: i + 1, total: pages.length, title: target.meta.title, slug: target.slug, action: 'update' })
      } else {
        const slug = uniqueSlug(item.title, working)
        const meta = emptyMeta(item.title)
        meta.summary = item.summary
        meta.type = item.type
        meta.tags = item.tags
        meta.sources = [raw.id]
        meta.created = now
        meta.updated = now
        await writePageRaw(spaceId, wikiId, slug, meta, body)
        working.push({ slug, wikiId, meta, body, links: [] })
        created.push({ slug, title: item.title, action: 'create' })
        emit({ type: 'page', status: 'done', index: i + 1, total: pages.length, title: item.title, slug, action: 'create' })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err instanceof ApiError && err.code === 'cancelled') throw err
      warnings.push(`${item.title}：${message}`)
      emit({ type: 'page', status: 'error', index: i + 1, total: pages.length, title: item.title, message })
    }
  }

  invalidateIndex(spaceId, wikiId)
  emit({ type: 'stage', stage: 'index', message: '更新索引与日志…' })
  await rebuildIndex(spaceId, wikiId)
  await appendLog(spaceId, wikiId, {
    action: 'ingest',
    title: opts.title,
    lines: [
      `原始资料：\`${raw.id}\`（${opts.content.length} 字）`,
      ...created.map((p) => `${p.action === 'update' ? '更新' : '新建'} [[${p.slug}|${p.title}]]`),
      ...(warnings.length ? [`失败 ${warnings.length} 项`] : []),
    ],
  })

  if (created.length === 0) {
    throw new ApiError(502, `所有页面都生成失败：${warnings[0] ?? '未知错误'}`, 'ingest_failed')
  }

  emit({ type: 'done', summary, pages: created, warnings })
}
