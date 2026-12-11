import fsp from 'node:fs/promises'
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
import { extractImages } from './extract/images.js'
import { XLSX_MERGE_PREFIX } from './extract/xlsx.js'
import { storeRawImages } from './wiki/assets.js'
import { isMarkdownTable, splitMarkdownTables, tableToMarkdown } from './util/tables.js'
import { readStaged } from './store/uploads.js'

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
  | { type: 'done'; summary: string; pages: { slug: string; title: string; action: string }[]; warnings: string[]; notes: string[] }
  | { type: 'error'; message: string }

type PlannedWithSegments = PlannedPage & { segments: number[] }

const SEGMENT_CHARS = 24_000
const MAX_SEGMENTS = 6

/**
 * Long PDFs/books are split at paragraph boundaries so every section can be
 * planned and cited, instead of silently dropping everything after 30k chars.
 */
export function splitSource(text: string, size = SEGMENT_CHARS, max = MAX_SEGMENTS): { segments: string[]; truncated: boolean } {
  const segments: string[] = []
  let rest = splitMarkdownTables(text, size).trim()
  while (rest.length > 0 && segments.length < max) {
    if (rest.length <= size) {
      segments.push(rest)
      rest = ''
      break
    }
    let cut = rest.lastIndexOf('\n\n', size)
    const nextBlock = rest.indexOf('\n\n', size)
    const block = rest.slice(cut < 0 ? 0 : cut + 2, nextBlock < 0 ? undefined : nextBlock)
    if (isMarkdownTable(block)) {
      if (cut < 0) cut = nextBlock < 0 ? rest.length : nextBlock
    } else {
      if (cut < size * 0.5) cut = rest.lastIndexOf('\n', size)
      if (cut < size * 0.5) cut = size
    }
    segments.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  return { segments: segments.filter(Boolean), truncated: rest.length > 0 }
}

export type IngestOptions = {
  spaceId: string
  wikiId: string
  title: string
  content: string
  url?: string
  uploadToken?: string
  provider: Provider
  model: string
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
  emit: (event: IngestEvent) => void
}

function completeObjectsInPages(text: string): string[] {
  const pagesIndex = text.indexOf('"pages"')
  if (pagesIndex < 0) return []
  const arrayStart = text.indexOf('[', pagesIndex)
  if (arrayStart < 0) return []
  const objects: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = arrayStart + 1; i < text.length; i++) {
    const char = text[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === ']' && depth === 0) break
    if (char === '{') {
      if (depth === 0) start = i
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0 && start >= 0) {
        objects.push(text.slice(start, i + 1))
        start = -1
      } else if (depth < 0) {
        break
      }
    }
  }
  return objects
}

/** Some gateways cut long plans off at max_tokens; keep every complete page. */
export function parsePlanLoose(text: string): unknown {
  let candidate = text.trim()
  if (candidate.startsWith('```')) candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  const start = candidate.indexOf('{')
  if (start < 0) throw new ApiError(502, '模型返回的不是 JSON，无法解析摄入计划', 'ingest_parse')
  const end = candidate.lastIndexOf('}')
  if (end > start) {
    const slice = candidate.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1')
    try {
      return JSON.parse(slice)
    } catch {
      // fall through to salvage complete page objects
    }
  }
  const pages = completeObjectsInPages(candidate)
    .map((raw) => {
      try {
        return JSON.parse(raw)
      } catch {
        return null
      }
    })
    .filter((page) => page && typeof page === 'object')
  if (pages.length) {
    const summaryMatch = candidate.match(/"summary"\s*:\s*("(?:[^"\\]|\\.)*")/)
    let summary = ''
    if (summaryMatch) {
      try {
        summary = JSON.parse(summaryMatch[1]!) as string
      } catch {
        summary = ''
      }
    }
    return { summary, pages }
  }
  throw new ApiError(502, '模型返回的 JSON 格式不合法，请重试或换一个模型', 'ingest_parse')
}

export const parseJsonLoose = parsePlanLoose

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

  const notes: string[] = []
  const staged = opts.uploadToken ? await readStaged(opts.uploadToken) : null
  const sourceBuffer = staged ? await fsp.readFile(staged.binPath).catch(() => null) : null

  emit({ type: 'stage', stage: 'prepare', message: '保存原始资料…' })
  const raw = await addRawSource(spaceId, wikiId, {
    title: opts.title,
    content: opts.content,
    url: opts.url,
    uploadToken: opts.uploadToken,
  })
  const wiki = await getWiki(spaceId, wikiId)
  const existing = await listPages(spaceId, wikiId)

  if (sourceBuffer && staged) {
    ensureAlive()
    emit({ type: 'stage', stage: 'prepare', message: '提取文档中的图片…' })
    try {
      const extracted = await extractImages(sourceBuffer, staged.meta.name)
      const count = await storeRawImages(spaceId, wikiId, raw.id, extracted.images)
      if (count > 0) notes.push(`已归档 ${count} 张文档图片，回答与页面中会展示`)
      notes.push(...extracted.warnings.slice(0, 2))
    } catch (err) {
      notes.push(`图片提取失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  ensureAlive()
  const sourceText = opts.content.replace(/^(## 工作表：[^\n]+)\n\n([\s\S]*?)(?=^## 工作表：|$(?![\s\S]))/gm, (_match, heading: string, data: string) => {
    const lines = data.replace(/\n+$/, '').split('\n')
    const mergeNote = lines[0]?.startsWith(XLSX_MERGE_PREFIX) ? `${lines.shift()}\n\n` : ''
    const table = tableToMarkdown(lines.map((line) => line.split('\t').map((text) => ({ text }))))
    return `${heading}\n\n${mergeNote}${table}\n\n`
  })
  const { segments, truncated } = splitSource(sourceText)
  if (segments.length > 1) notes.push(`资料较长，分 ${segments.length} 段进行分析`)
  if (truncated) {
    notes.push(`资料超出 ${Math.round((segments.length * SEGMENT_CHARS) / 1000)}k 字符，靠后的部分未参与分析（原文已完整保存）`)
  }

  const merged = new Map<string, PlannedWithSegments>()
  let planSummary = ''
  let lastPlanError = ''

  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    ensureAlive()
    emit({
      type: 'stage',
      stage: 'plan',
      message: segments.length > 1
        ? `分析资料 ${segmentIndex + 1}/${segments.length}，规划 Wiki 页面…`
        : '分析资料，规划 Wiki 页面…',
    })
    try {
      const planText = await completeJson({
        provider: opts.provider,
        model: opts.model,
        temperature: 0.2,
        maxTokens: Math.max(8192, Math.min(12_000, opts.maxTokens ?? 8192)),
        signal,
        messages: [
          { role: 'system', content: INGEST_PLAN_SYSTEM },
          {
            role: 'user',
            content: ingestPlanUser({
              wiki,
              existing,
              sourceTitle: opts.title,
              sourceText: segments[segmentIndex]!,
              part: { index: segmentIndex + 1, total: segments.length },
            }),
          },
        ],
      })
      const plan = coercePlan(parseJsonLoose(planText), existing)
      if (!planSummary) planSummary = plan.summary
      for (const page of plan.pages) {
        const key = page.action === 'update' ? `slug:${page.slug}` : `title:${page.title.toLowerCase()}`
        const prev = merged.get(key)
        if (prev) {
          prev.outline = [...new Set([...prev.outline, ...page.outline])].slice(0, 10)
          if (!prev.summary) prev.summary = page.summary
          if (!prev.segments.includes(segmentIndex)) prev.segments.push(segmentIndex)
        } else {
          merged.set(key, { ...page, segments: [segmentIndex] })
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'cancelled') throw err
      lastPlanError = err instanceof Error ? err.message : String(err)
      notes.push(`第 ${segmentIndex + 1}/${segments.length} 段规划失败：${lastPlanError}`)
    }
  }

  if (!merged.size) {
    throw new ApiError(502, `规划失败：${lastPlanError || '模型没有返回可用页面'}`, 'ingest_plan_failed')
  }

  const pages = [...merged.values()]
  if (pages.length > 10) {
    notes.push(`模型规划了 ${pages.length} 个页面，只处理前 10 个`)
    pages.length = 10
  }
  emit({
    type: 'plan',
    summary: planSummary,
    pages: pages.map(({ segments: _segments, ...page }) => page),
  })

  const created: { slug: string; title: string; action: string }[] = []
  const warnings: string[] = []
  const working = [...existing]

  for (let i = 0; i < pages.length; i++) {
    const item = pages[i]!
    ensureAlive()
    emit({ type: 'page', status: 'start', index: i + 1, total: pages.length, title: item.title, action: item.action })
    const target = item.action === 'update' ? working.find((p) => p.slug === item.slug) : undefined
    const related = target ? [{ title: target.meta.title, body: target.body }] : []
    const pageSource = item.segments
      .slice(0, 2)
      .map((index) => segments[index] ?? '')
      .join('\n\n---\n\n')
      .slice(0, 48_000)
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
              sourceText: pageSource,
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
      ...notes,
      ...(warnings.length ? [`失败 ${warnings.length} 项`] : []),
    ],
  })

  if (created.length === 0) {
    throw new ApiError(502, `所有页面都生成失败：${warnings[0] ?? '未知错误'}`, 'ingest_failed')
  }

  emit({ type: 'done', summary: planSummary, pages: created, warnings, notes })
}
