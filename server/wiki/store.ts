import fsp from 'node:fs/promises'
import path from 'node:path'
import { env } from '../env.js'
import type { PageMeta, PageType, RawSource, SpaceMeta, SpaceSummary, WikiMeta, WikiPage } from '../types.js'
import {
  ensureDir,
  listDirs,
  listFiles,
  readJson,
  readText,
  removeDir,
  resolveInside,
  shortId,
  slugify,
  writeFileAtomic,
  writeJsonAtomic,
} from '../util/fsx.js'
import { notFound } from '../util/http.js'
import { consumeStaged } from '../store/uploads.js'
import { deleteRawAssets } from './assets.js'
import {
  emptyMeta,
  extractLinks,
  PAGE_TYPES,
  parsePage,
  serializePage,
  splitFrontmatter,
  TYPE_LABELS,
} from './frontmatter.js'

export const COLORS = ['#e2b45c', '#7aa2f7', '#8fce9a', '#c792ea', '#f28fad', '#7dcfff']

export const DEFAULT_SCHEMA = `# Wiki 规范

> 这份文件会随每次 ingest 一起交给模型，是让模型成为「守纪律的 Wiki 维护者」而不是普通聊天机器人的关键。按你的领域持续修改它。

## 定位
- 这个 Wiki 收录什么、服务什么场景：
- 读者是谁：
- 不收录什么：

## 页面约定
- 一个页面聚焦一个概念 / 实体 / 问题，标题用名词短语。
- 开头 2~4 句写清楚「是什么、为什么重要」。
- 用 \`[[slug|标题]]\` 建立交叉引用，只链接真实存在的页面。
- 关键事实标注来源（原始资料标题或 URL）。
- 术语保持一致，同一概念只建一个页面。

## 页面类型
- \`overview\` 总览 · \`concept\` 概念 · \`entity\` 实体 · \`source\` 来源 · \`synthesis\` 综合 · \`note\` 笔记

## 摄入流程
1. 通读原始资料，提炼 3~8 个值得独立成页的主题。
2. 优先更新已有页面，避免重复造页；确实需要时再新建。
3. 更新交叉引用，让新知识和旧知识产生连接。
4. 让 index.md 与 log.md 保持最新（Atlas 会自动重建索引）。
`

const SPACES_DIR = path.join(env.dataDir, 'spaces')

export function spaceDir(spaceId: string): string {
  return resolveInside(SPACES_DIR, spaceId)
}

export function wikiDir(spaceId: string, wikiId: string): string {
  return resolveInside(spaceDir(spaceId), 'wikis', wikiId)
}

function pagesDir(spaceId: string, wikiId: string): string {
  return path.join(wikiDir(spaceId, wikiId), 'pages')
}

function rawDir(spaceId: string, wikiId: string): string {
  return path.join(wikiDir(spaceId, wikiId), 'raw')
}

function wikiMetaFile(spaceId: string, wikiId: string): string {
  return path.join(wikiDir(spaceId, wikiId), 'wiki.json')
}

function spaceMetaFile(spaceId: string): string {
  return path.join(spaceDir(spaceId), 'space.json')
}

export async function ensureDataDirs(): Promise<void> {
  await Promise.all([
    ensureDir(SPACES_DIR),
    ensureDir(path.join(env.dataDir, 'sessions')),
    ensureDir(path.join(env.dataDir, 'tmp')),
  ])
}

// ---------------------------------------------------------------- spaces

export async function getSpace(spaceId: string): Promise<SpaceMeta> {
  const meta = await readJson<SpaceMeta | null>(spaceMetaFile(spaceId), null)
  if (!meta) throw notFound('知识库不存在')
  return meta
}

export async function listSpaces(): Promise<SpaceSummary[]> {
  const ids = await listDirs(SPACES_DIR)
  const out: SpaceSummary[] = []
  for (const id of ids) {
    const meta = await readJson<SpaceMeta | null>(spaceMetaFile(id), null)
    if (!meta) continue
    const wikis = await listWikis(id)
    const summaries = await Promise.all(
      wikis.map(async (w) => ({ ...w, pageCount: (await listFiles(path.join(wikiDir(id, w.id), 'pages'), '.md')).length })),
    )
    out.push({
      ...meta,
      wikis: summaries,
      pageCount: summaries.reduce((sum, w) => sum + w.pageCount, 0),
    })
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function createSpace(input: { name: string; description?: string; color?: string }): Promise<SpaceSummary> {
  const name = input.name.trim()
  const id = shortId(8)
  const now = new Date().toISOString()
  const space: SpaceMeta = {
    id,
    name,
    description: input.description?.trim() ?? '',
    color: input.color || COLORS[0]!,
    createdAt: now,
    updatedAt: now,
  }
  await ensureDir(spaceDir(id))
  await ensureDir(path.join(spaceDir(id), 'wikis'))
  await writeJsonAtomic(spaceMetaFile(id), space)
  const wiki = await createWiki(id, { name: '主 Wiki', description: `${name} 的核心 Wiki` })
  return { ...space, wikis: [{ ...wiki, pageCount: 0 }], pageCount: 0 }
}

export async function updateSpace(spaceId: string, patch: Partial<SpaceMeta>): Promise<SpaceMeta> {
  const space = await getSpace(spaceId)
  const next: SpaceMeta = {
    ...space,
    name: patch.name?.trim() || space.name,
    description: patch.description?.trim() ?? space.description,
    color: patch.color || space.color,
    updatedAt: new Date().toISOString(),
  }
  await writeJsonAtomic(spaceMetaFile(spaceId), next)
  return next
}

export async function deleteSpace(spaceId: string): Promise<void> {
  await getSpace(spaceId)
  await removeDir(spaceDir(spaceId))
}

// ---------------------------------------------------------------- wikis

export async function listWikis(spaceId: string): Promise<WikiMeta[]> {
  const dir = path.join(spaceDir(spaceId), 'wikis')
  const ids = await listDirs(dir)
  const wikis: WikiMeta[] = []
  for (const id of ids) {
    const meta = await readJson<WikiMeta | null>(path.join(dir, id, 'wiki.json'), null)
    if (meta) wikis.push(meta)
  }
  return wikis.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getWiki(spaceId: string, wikiId: string): Promise<WikiMeta> {
  const meta = await readJson<WikiMeta | null>(wikiMetaFile(spaceId, wikiId), null)
  if (!meta) throw notFound('Wiki 不存在')
  return meta
}

export async function createWiki(
  spaceId: string,
  input: { name: string; description?: string; color?: string; schema?: string },
): Promise<WikiMeta> {
  await getSpace(spaceId)
  const name = input.name.trim()
  const existing = await listWikis(spaceId)
  let id = slugify(name)
  let n = 2
  while (existing.some((w) => w.id === id)) id = `${slugify(name)}-${n++}`
  const now = new Date().toISOString()
  const meta: WikiMeta = {
    id: id.slice(0, 60),
    name,
    description: input.description?.trim() ?? '',
    color: input.color || COLORS[existing.length % COLORS.length]!,
    schema: input.schema?.trim() || DEFAULT_SCHEMA,
    createdAt: now,
    updatedAt: now,
  }
  await ensureDir(pagesDir(spaceId, id))
  await ensureDir(rawDir(spaceId, id))
  await writeJsonAtomic(wikiMetaFile(spaceId, id), meta)
  await rebuildIndex(spaceId, id)
  return meta
}

export async function updateWiki(spaceId: string, wikiId: string, patch: Partial<WikiMeta>): Promise<WikiMeta> {
  const meta = await getWiki(spaceId, wikiId)
  const next: WikiMeta = {
    ...meta,
    name: patch.name?.trim() || meta.name,
    description: patch.description?.trim() ?? meta.description,
    color: patch.color || meta.color,
    schema: patch.schema?.trim() || meta.schema,
    updatedAt: new Date().toISOString(),
  }
  await writeJsonAtomic(wikiMetaFile(spaceId, wikiId), next)
  if (patch.schema !== undefined) await rebuildIndex(spaceId, wikiId)
  return next
}

export async function deleteWiki(spaceId: string, wikiId: string): Promise<void> {
  await getWiki(spaceId, wikiId)
  await removeDir(wikiDir(spaceId, wikiId))
}

// ---------------------------------------------------------------- pages

function pageFile(spaceId: string, wikiId: string, slug: string): string {
  return resolveInside(pagesDir(spaceId, wikiId), `${slug}.md`)
}

export async function listPages(spaceId: string, wikiId: string): Promise<WikiPage[]> {
  const files = await listFiles(pagesDir(spaceId, wikiId), '.md')
  const pages: WikiPage[] = []
  for (const file of files) {
    const slug = file.replace(/\.md$/, '')
    try {
      const raw = await readText(path.join(pagesDir(spaceId, wikiId), file))
      const { meta, body } = parsePage(raw, slug)
      pages.push({ slug, wikiId, meta, body, links: extractLinks(body) })
    } catch {
      /* skip unreadable page */
    }
  }
  return pages.sort((a, b) => b.meta.updated.localeCompare(a.meta.updated))
}

export async function getPageBySlug(spaceId: string, wikiId: string, slug: string): Promise<WikiPage> {
  let raw: string
  try {
    raw = await readText(pageFile(spaceId, wikiId, slug))
  } catch {
    throw notFound('页面不存在')
  }
  const { meta, body } = parsePage(raw, slug)
  return { slug, wikiId, meta, body, links: extractLinks(body) }
}

export function resolvePageRef(pages: WikiPage[], ref: string): WikiPage | undefined {
  const needle = ref.trim().toLowerCase()
  return (
    pages.find((p) => p.slug.toLowerCase() === needle) ||
    pages.find((p) => p.meta.title.toLowerCase() === needle) ||
    pages.find((p) => p.slug.toLowerCase() === slugify(ref))
  )
}

export async function createPage(
  spaceId: string,
  wikiId: string,
  input: { title: string; summary?: string; type?: PageType; tags?: string[]; body?: string },
): Promise<WikiPage> {
  await getWiki(spaceId, wikiId)
  const pages = await listPages(spaceId, wikiId)
  const base = slugify(input.title)
  let slug = base
  let n = 2
  while (pages.some((p) => p.slug === slug)) slug = `${base}-${n++}`.slice(0, 80)
  const meta = emptyMeta(input.title.trim())
  meta.summary = input.summary?.trim() ?? ''
  meta.type = input.type && PAGE_TYPES.includes(input.type) ? input.type : 'note'
  meta.tags = (input.tags ?? []).slice(0, 20)
  const page: WikiPage = { slug, wikiId, meta, body: input.body ?? '', links: [] }
  await writeFileAtomic(pageFile(spaceId, wikiId, slug), serializePage(meta, page.body))
  await rebuildIndex(spaceId, wikiId)
  return page
}

export async function updatePage(
  spaceId: string,
  wikiId: string,
  slug: string,
  input: { title?: string; summary?: string; type?: PageType; tags?: string[]; body?: string; sources?: string[] },
): Promise<WikiPage> {
  const page = await getPageBySlug(spaceId, wikiId, slug)
  const meta: PageMeta = {
    ...page.meta,
    title: input.title?.trim() || page.meta.title,
    summary: input.summary !== undefined ? input.summary.trim() : page.meta.summary,
    type: input.type && PAGE_TYPES.includes(input.type) ? input.type : page.meta.type,
    tags: input.tags ?? page.meta.tags,
    sources: input.sources ?? page.meta.sources,
    updated: new Date().toISOString(),
  }
  const body = input.body !== undefined ? input.body : page.body
  await writeFileAtomic(pageFile(spaceId, wikiId, slug), serializePage(meta, body))
  const next = { ...page, meta, body, links: extractLinks(body) }
  await rebuildIndex(spaceId, wikiId)
  return next
}

export async function deletePage(spaceId: string, wikiId: string, slug: string): Promise<void> {
  await getPageBySlug(spaceId, wikiId, slug)
  await fsp.rm(pageFile(spaceId, wikiId, slug), { force: true })
  await rebuildIndex(spaceId, wikiId)
}

export async function writePageRaw(spaceId: string, wikiId: string, slug: string, meta: PageMeta, body: string): Promise<void> {
  await ensureDir(pagesDir(spaceId, wikiId))
  await writeFileAtomic(pageFile(spaceId, wikiId, slug), serializePage(meta, body))
}

export function backlinksFor(pages: WikiPage[], slug: string): WikiPage[] {
  const title = pages.find((p) => p.slug === slug)?.meta.title ?? ''
  return pages.filter((p) => p.slug !== slug && (p.links.includes(slug) || (title && p.links.includes(title))))
}

// ---------------------------------------------------------------- raw sources

function rawFile(spaceId: string, wikiId: string, id: string): string {
  return resolveInside(rawDir(spaceId, wikiId), `${id}.md`)
}

export async function addRawSource(
  spaceId: string,
  wikiId: string,
  input: {
    title: string
    content: string
    url?: string
    format?: string
    originalName?: string
    size?: number
    uploadToken?: string
  },
): Promise<RawSource> {
  await getWiki(spaceId, wikiId)
  const id = `${new Date().toISOString().slice(0, 10)}-${shortId(6)}`
  let file: string | undefined
  let format = input.format
  let originalName = input.originalName
  let size = input.size

  if (input.uploadToken) {
    const filesDir = path.join(rawDir(spaceId, wikiId), 'files')
    const consumed = await consumeStaged(input.uploadToken, filesDir, id)
    if (consumed) {
      file = `files/${consumed.filename}`
      format = consumed.meta.format
      originalName = consumed.meta.name
      size = consumed.meta.size
    }
  }

  const meta = {
    title: input.title.trim(),
    url: input.url ?? '',
    created: new Date().toISOString(),
    ...(format ? { format } : {}),
    ...(originalName ? { originalName } : {}),
    ...(size ? { size } : {}),
    ...(file ? { file } : {}),
  }
  const content = `---\n${JSON.stringify(meta, null, 2)}\n---\n\n${input.content.trim()}\n`
  await writeFileAtomic(rawFile(spaceId, wikiId, id), content)
  return {
    id,
    title: meta.title,
    url: meta.url,
    createdAt: meta.created,
    chars: input.content.length,
    format,
    originalName,
    size,
    file,
  }
}

export async function listRawSources(spaceId: string, wikiId: string): Promise<RawSource[]> {
  const files = await listFiles(rawDir(spaceId, wikiId), '.md')
  const out: RawSource[] = []
  for (const file of files) {
    const id = file.replace(/\.md$/, '')
    try {
      const raw = await readText(path.join(rawDir(spaceId, wikiId), file))
      const { data, body } = splitFrontmatter(raw)
      const assets = await readJson<{ images?: unknown[] }>(
        path.join(rawDir(spaceId, wikiId), 'assets', id, 'index.json'),
        { images: [] },
      )
      out.push({
        id,
        title: typeof data.title === 'string' ? data.title : id,
        url: typeof data.url === 'string' && data.url ? data.url : undefined,
        createdAt: typeof data.created === 'string' ? data.created : '',
        chars: body.length,
        format: typeof data.format === 'string' ? data.format : undefined,
        originalName: typeof data.originalName === 'string' ? data.originalName : undefined,
        size: typeof data.size === 'number' ? data.size : undefined,
        file: typeof data.file === 'string' ? data.file : undefined,
        imageCount: Array.isArray(assets.images) ? assets.images.length : 0,
      })
    } catch {
      /* ignore */
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function getRawSource(spaceId: string, wikiId: string, id: string): Promise<{ title: string; content: string }> {
  try {
    const raw = await readText(rawFile(spaceId, wikiId, id))
    const { data, body } = splitFrontmatter(raw)
    return { title: typeof data.title === 'string' ? data.title : id, content: body }
  } catch {
    throw notFound('原始资料不存在')
  }
}

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xlsm': 'application/vnd.ms-excel.sheet.macroEnabled.12',
  '.epub': 'application/epub+zip',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json',
  '.ipynb': 'application/x-ipynb+json',
}

export async function getRawSourceFile(
  spaceId: string,
  wikiId: string,
  id: string,
): Promise<{ path: string; name: string; mime: string }> {
  let raw: string
  try {
    raw = await readText(rawFile(spaceId, wikiId, id))
  } catch {
    throw notFound('原始资料不存在')
  }
  const { data } = splitFrontmatter(raw)
  const rel = typeof data.file === 'string' ? data.file : ''
  if (!rel) throw notFound('这份资料没有关联的原始文件')
  const segments = rel.split('/').filter(Boolean)
  if (!segments.length) throw notFound('原始文件路径为空')
  const target = resolveInside(rawDir(spaceId, wikiId), ...segments)
  try {
    await fsp.access(target)
  } catch {
    throw notFound('原始文件已被删除')
  }
  const ext = path.extname(target).toLowerCase()
  return {
    path: target,
    name: typeof data.originalName === 'string' ? data.originalName : `${id}${ext}`,
    mime: MIME[ext] ?? 'application/octet-stream',
  }
}

export async function deleteRawSource(spaceId: string, wikiId: string, id: string): Promise<void> {
  await deleteRawAssets(spaceId, wikiId, id).catch(() => {})
  try {
    const raw = await readText(rawFile(spaceId, wikiId, id))
    const { data } = splitFrontmatter(raw)
    const rel = typeof data.file === 'string' ? data.file : ''
    if (rel) {
      const segments = rel.split('/').filter(Boolean)
      if (segments.length && !segments.includes('..')) {
        await fsp.rm(resolveInside(rawDir(spaceId, wikiId), ...segments), { force: true })
      }
    }
  } catch {
    /* the metadata file may be missing; deletion below is best-effort */
  }
  await fsp.rm(rawFile(spaceId, wikiId, id), { force: true })
}

// ---------------------------------------------------------------- index & log

export async function rebuildIndex(spaceId: string, wikiId: string): Promise<void> {
  const wiki = await getWiki(spaceId, wikiId)
  const pages = await listPages(spaceId, wikiId)
  const byType = new Map<PageType, WikiPage[]>()
  for (const page of pages) {
    const list = byType.get(page.meta.type) ?? []
    list.push(page)
    byType.set(page.meta.type, list)
  }
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  const lines: string[] = [
    `# ${wiki.name} · 索引`,
    '',
    `> 由 Atlas 自动维护 · 共 ${pages.length} 个页面 · 更新于 ${stamp}`,
    '>',
    `> 此目录可直接用 Obsidian 打开，\`[[双链]]\` 可用。`,
    '',
  ]
  if (pages.length === 0) {
    lines.push('_还没有页面。去「摄入」里丢一份资料，或者手动新建一页。_', '')
  }
  for (const type of PAGE_TYPES) {
    const group = byType.get(type)
    if (!group?.length) continue
    lines.push(`## ${TYPE_LABELS[type]}`, '')
    for (const page of group.sort((a, b) => a.meta.title.localeCompare(b.meta.title, 'zh'))) {
      const summary = page.meta.summary ? ` — ${page.meta.summary}` : ''
      lines.push(`- [[${page.slug}|${page.meta.title}]]${summary}`)
    }
    lines.push('')
  }
  if (pages.length) {
    lines.push('## 最近更新', '')
    for (const page of pages.slice(0, 8)) {
      lines.push(`- [[${page.slug}|${page.meta.title}]] · ${page.meta.updated.slice(0, 10)}`)
    }
    lines.push('')
  }
  await writeFileAtomic(path.join(wikiDir(spaceId, wikiId), 'index.md'), lines.join('\n'))
}

export async function appendLog(
  spaceId: string,
  wikiId: string,
  entry: { action: string; title: string; lines?: string[] },
): Promise<void> {
  const file = path.join(wikiDir(spaceId, wikiId), 'log.md')
  let existing = '# 变更日志\n'
  try {
    existing = await readText(file)
  } catch {
    /* first entry */
  }
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
  const block = [`## [${stamp}] ${entry.action} | ${entry.title}`, ...(entry.lines ?? []).map((l) => `- ${l}`), ''].join('\n')
  const header = '# 变更日志\n\n'
  const body = existing.startsWith('# 变更日志') ? existing.slice(existing.indexOf('\n') + 1).trimStart() : existing
  await writeFileAtomic(file, `${header}${block}\n${body}`.trimEnd() + '\n')
}

export async function readIndex(spaceId: string, wikiId: string): Promise<string> {
  try {
    return await readText(path.join(wikiDir(spaceId, wikiId), 'index.md'))
  } catch {
    return ''
  }
}
