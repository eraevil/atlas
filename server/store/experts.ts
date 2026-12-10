import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { env } from '../env.js'
import type { Expert, ExpertKey, ExpertMount, RetrievalSettings } from '../types.js'
import {
  ensureDir,
  listFiles,
  readJson,
  resolveInside,
  shortId,
  slugify,
  writeJsonAtomic,
} from '../util/fsx.js'
import { notFound } from '../util/http.js'

const EXPERTS_DIR = path.join(env.dataDir, 'experts')
const KEY_PREFIX = 'atlas-'

export type PublicExpertKey = Omit<ExpertKey, 'hash'>
export type PublicExpert = Omit<Expert, 'keys'> & { keys: PublicExpertKey[] }

export function normalizeSlug(input: string, fallback: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 48)
  return slug || fallback
}

function expertFile(id: string): string {
  return resolveInside(EXPERTS_DIR, `${id}.json`)
}

function normalizeExpert(raw: Partial<Expert>, fallbackId: string): Expert {
  const now = new Date().toISOString()
  const id = raw.id || fallbackId
  return {
    id,
    slug: normalizeSlug(raw.slug ?? raw.name ?? '', `expert-${id}`),
    name: (raw.name ?? '').trim() || '未命名专家',
    description: raw.description ?? '',
    systemPrompt: raw.systemPrompt ?? '',
    mounts: Array.isArray(raw.mounts)
      ? raw.mounts
          .filter((mount): mount is ExpertMount => Boolean(mount?.spaceId && mount?.wikiId))
          .slice(0, 50)
      : [],
    providerId: raw.providerId,
    model: raw.model,
    retrieval: raw.retrieval && typeof raw.retrieval === 'object' ? raw.retrieval : undefined,
    enabled: raw.enabled !== false,
    color: raw.color || '#e2b45c',
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
    keys: Array.isArray(raw.keys) ? raw.keys.filter((key) => key?.hash && key?.prefix) : [],
    stats: raw.stats ?? { requests: 0 },
  }
}

export async function listExperts(): Promise<Expert[]> {
  await ensureDir(EXPERTS_DIR)
  const files = await listFiles(EXPERTS_DIR, '.json')
  const out: Expert[] = []
  for (const file of files) {
    const expert = await readJson<Expert | null>(path.join(EXPERTS_DIR, file), null)
    if (expert) out.push(normalizeExpert(expert, file.replace(/\.json$/, '')))
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export async function getExpert(id: string): Promise<Expert> {
  const expert = await readJson<Expert | null>(expertFile(id), null)
  if (!expert) throw notFound('专家不存在')
  return normalizeExpert(expert, id)
}

export async function saveExpert(expert: Expert): Promise<void> {
  expert.updatedAt = new Date().toISOString()
  await ensureDir(EXPERTS_DIR)
  await writeJsonAtomic(expertFile(expert.id), expert)
}

export async function createExpert(input: Partial<Expert>): Promise<Expert> {
  const id = `exp_${shortId(8)}`
  const experts = await listExperts()
  const base = normalizeSlug(input.slug || input.name || '', `expert-${id}`)
  let slug = base
  let n = 2
  while (experts.some((expert) => expert.slug === slug)) slug = `${base}-${n++}`.slice(0, 48)
  const expert = normalizeExpert({ ...input, id, slug, keys: [], stats: { requests: 0 } }, id)
  await saveExpert(expert)
  return expert
}

export async function updateExpert(id: string, patch: Partial<Expert>): Promise<Expert> {
  const expert = await getExpert(id)
  const experts = await listExperts()
  const next: Expert = {
    ...expert,
    ...patch,
    id: expert.id,
    createdAt: expert.createdAt,
    keys: expert.keys,
    stats: expert.stats,
  }
  if (patch.slug !== undefined) {
    const base = normalizeSlug(patch.slug, `expert-${id}`)
    let slug = base
    let n = 2
    while (experts.some((candidate) => candidate.id !== id && candidate.slug === slug)) slug = `${base}-${n++}`.slice(0, 48)
    next.slug = slug
  }
  next.mounts = Array.isArray(next.mounts) ? next.mounts.slice(0, 50) : []
  next.retrieval = next.retrieval && Object.keys(next.retrieval).length ? next.retrieval : undefined
  await saveExpert(next)
  return next
}

export async function deleteExpert(id: string): Promise<void> {
  await getExpert(id)
  await fsp.rm(expertFile(id), { force: true })
}

function hashKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex')
}

export async function createExpertKey(id: string, name: string): Promise<{ expert: Expert; key: string }> {
  const expert = await getExpert(id)
  if (expert.keys.filter((key) => !key.revoked).length >= 10) {
    throw Object.assign(new Error('每个专家最多 10 个有效 Key'), { status: 400 })
  }
  const key = `${KEY_PREFIX}${crypto.randomBytes(24).toString('base64url')}`
  expert.keys.push({
    id: `key_${shortId(8)}`,
    name: name.trim() || 'default',
    prefix: key.slice(0, 14),
    hash: hashKey(key),
    createdAt: new Date().toISOString(),
    requests: 0,
  })
  await saveExpert(expert)
  return { expert, key }
}

export async function revokeExpertKey(expertId: string, keyId: string): Promise<Expert> {
  const expert = await getExpert(expertId)
  const key = expert.keys.find((item) => item.id === keyId)
  if (!key) throw notFound('Key 不存在')
  key.revoked = true
  await saveExpert(expert)
  return expert
}

export async function findExpertByApiKey(raw: string): Promise<{ expert: Expert; keyId: string } | null> {
  if (!raw || !raw.startsWith(KEY_PREFIX)) return null
  const digest = crypto.createHash('sha256').update(raw).digest()
  for (const expert of await listExperts()) {
    for (const key of expert.keys) {
      if (key.revoked) continue
      const stored = Buffer.from(key.hash, 'hex')
      if (stored.length === digest.length && crypto.timingSafeEqual(stored, digest)) {
        if (!expert.enabled) return null
        return { expert, keyId: key.id }
      }
    }
  }
  return null
}

export async function touchExpertKey(expertId: string, keyId: string): Promise<void> {
  try {
    const expert = await getExpert(expertId)
    const key = expert.keys.find((item) => item.id === keyId)
    if (!key) return
    const now = new Date().toISOString()
    key.lastUsedAt = now
    key.requests += 1
    expert.stats.requests += 1
    expert.stats.lastUsedAt = now
    await saveExpert(expert)
  } catch {
    /* usage tracking must never break a request */
  }
}

export function publicExpert(expert: Expert): PublicExpert {
  return {
    ...expert,
    keys: expert.keys.map(({ hash: _hash, ...key }) => key),
    systemPrompt: expert.systemPrompt,
  }
}

export function mergeRetrieval(
  base: RetrievalSettings,
  override?: Partial<RetrievalSettings>,
): RetrievalSettings {
  return { ...base, ...(override ?? {}) }
}
