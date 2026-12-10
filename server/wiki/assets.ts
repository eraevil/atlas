import fsp from 'node:fs/promises'
import path from 'node:path'
import type { ChatImage, Citation, WikiPage } from '../types.js'
import { ensureDir, readJson, resolveInside, shortId, writeBufferAtomic, writeJsonAtomic } from '../util/fsx.js'
import { notFound } from '../util/http.js'
import type { ExtractedImage } from '../extract/images.js'
import { env } from '../env.js'

export type RawImageEntry = {
  file: string
  mime: string
  label: string
  width?: number
  height?: number
  page?: number
  slide?: number
}

type RawImageIndex = { images: RawImageEntry[] }

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
}

export function assetsDir(spaceId: string, wikiId: string, rawId: string): string {
  return resolveInside(path.join(env.dataDir, 'spaces'), spaceId, 'wikis', wikiId, 'raw', 'assets', rawId)
}

export function assetUrl(spaceId: string, wikiId: string, rawId: string, file: string): string {
  return `/api/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw/${encodeURIComponent(rawId)}/assets/${encodeURIComponent(file)}`
}

export async function storeRawImages(
  spaceId: string,
  wikiId: string,
  rawId: string,
  images: ExtractedImage[],
): Promise<number> {
  if (!images.length) return 0
  const dir = assetsDir(spaceId, wikiId, rawId)
  await fsp.rm(dir, { recursive: true, force: true })
  await ensureDir(dir)
  const entries: RawImageEntry[] = []
  for (const [index, image] of images.entries()) {
    const ext = /^\.[a-z0-9]{2,5}$/.test(image.ext.toLowerCase()) ? image.ext.toLowerCase() : '.png'
    const file = `${String(index + 1).padStart(2, '0')}-${shortId(4)}${ext}`
    await writeBufferAtomic(path.join(dir, file), image.data)
    entries.push({
      file,
      mime: image.mime,
      label: image.label,
      width: image.width,
      height: image.height,
      page: image.page,
      slide: image.slide,
    })
  }
  await writeJsonAtomic(path.join(dir, 'index.json'), { images: entries } satisfies RawImageIndex)
  return entries.length
}

export async function listRawImages(spaceId: string, wikiId: string, rawId: string): Promise<RawImageEntry[]> {
  const dir = assetsDir(spaceId, wikiId, rawId)
  const index = await readJson<RawImageIndex>(path.join(dir, 'index.json'), { images: [] })
  return (index.images ?? []).filter((entry) => entry && typeof entry.file === 'string' && !entry.file.includes('/'))
}

export async function getRawAsset(
  spaceId: string,
  wikiId: string,
  rawId: string,
  file: string,
): Promise<{ path: string; mime: string; name: string }> {
  const entries = await listRawImages(spaceId, wikiId, rawId)
  const entry = entries.find((item) => item.file === file)
  if (!entry) throw notFound('图片不存在')
  const target = resolveInside(assetsDir(spaceId, wikiId, rawId), entry.file)
  try {
    await fsp.access(target)
  } catch {
    throw notFound('图片文件已丢失')
  }
  return {
    path: target,
    mime: MIME_BY_EXT[path.extname(entry.file).toLowerCase()] ?? entry.mime ?? 'application/octet-stream',
    name: entry.label ? `${entry.label}${path.extname(entry.file)}` : entry.file,
  }
}

export async function deleteRawAssets(spaceId: string, wikiId: string, rawId: string): Promise<void> {
  await fsp.rm(assetsDir(spaceId, wikiId, rawId), { recursive: true, force: true })
}

function toChatImage(
  spaceId: string,
  wikiId: string,
  wikiName: string,
  rawId: string,
  entry: RawImageEntry,
): ChatImage {
  return {
    url: assetUrl(spaceId, wikiId, rawId, entry.file),
    label: entry.label || '文档图片',
    mime: entry.mime,
    width: entry.width,
    height: entry.height,
    wikiId,
    wikiName,
    rawId,
    page: entry.page,
    slide: entry.slide,
  }
}

/** Images that belong to the raw sources behind the citations of an answer. */
export async function imagesForCitations(
  spaceId: string,
  citations: Citation[],
  max = 8,
): Promise<ChatImage[]> {
  const byWiki = new Map<string, { spaceId: string; wikiId: string; sources: Set<string>; name: string }>()
  for (const citation of citations) {
    const sources = citation.sources ?? []
    if (!sources.length || !citation.spaceId) continue
    const key = `${citation.spaceId}/${citation.wikiId}`
    const bucket =
      byWiki.get(key) ?? { spaceId: citation.spaceId, wikiId: citation.wikiId, sources: new Set<string>(), name: citation.wikiName }
    for (const source of sources) bucket.sources.add(source)
    byWiki.set(key, bucket)
  }

  const images: ChatImage[] = []
  const seen = new Set<string>()
  for (const bucket of byWiki.values()) {
    for (const rawId of bucket.sources) {
      const entries = await listRawImages(bucket.spaceId, bucket.wikiId, rawId).catch(() => [])
      for (const entry of entries) {
        const key = `${bucket.spaceId}/${bucket.wikiId}/${rawId}/${entry.file}`
        if (seen.has(key)) continue
        seen.add(key)
        images.push(toChatImage(bucket.spaceId, bucket.wikiId, bucket.name, rawId, entry))
        if (images.length >= max) return images
      }
    }
  }
  return images
}

/** Fallback for questions that are explicitly about pictures. */
export async function imagesForMountedWikis(
  spaceId: string,
  wikis: { id: string; name: string }[],
  max = 4,
): Promise<ChatImage[]> {
  const images: ChatImage[] = []
  const seen = new Set<string>()
  for (const wiki of wikis) {
    const dir = path.join(env.dataDir, 'spaces', spaceId, 'wikis', wiki.id, 'raw', 'assets')
    const rawIds = await fsp.readdir(dir).catch(() => [] as string[])
    for (const rawId of rawIds.sort().reverse()) {
      const entries = await listRawImages(spaceId, wiki.id, rawId).catch(() => [])
      for (const entry of entries.slice(0, 2)) {
        const key = `${wiki.id}/${rawId}/${entry.file}`
        if (seen.has(key)) continue
        seen.add(key)
        images.push(toChatImage(spaceId, wiki.id, wiki.name, rawId, entry))
        if (images.length >= max) return images
      }
    }
  }
  return images
}

export async function imagesForPage(spaceId: string, wikiId: string, page: WikiPage, wikiName: string): Promise<ChatImage[]> {
  const images: ChatImage[] = []
  for (const rawId of page.meta.sources ?? []) {
    const entries = await listRawImages(spaceId, wikiId, rawId).catch(() => [])
    for (const entry of entries) images.push(toChatImage(spaceId, wikiId, wikiName, rawId, entry))
    if (images.length >= 8) break
  }
  return images.slice(0, 8)
}

export { MIME_BY_EXT }
