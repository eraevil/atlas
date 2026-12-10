import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

export async function ensureDir(dir: string): Promise<void> {
  await fsp.mkdir(dir, { recursive: true })
}

export function exists(file: string): boolean {
  return fs.existsSync(file)
}

export async function readText(file: string): Promise<string> {
  return fsp.readFile(file, 'utf8')
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fsp.readFile(file, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Write via temp file + rename so a crash never leaves half-written JSON. */
export async function writeFileAtomic(file: string, content: string): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${crypto.randomBytes(5).toString('hex')}.tmp`
  await fsp.writeFile(tmp, content, 'utf8')
  await fsp.rename(tmp, file)
}

export async function writeBufferAtomic(file: string, content: Buffer): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${crypto.randomBytes(5).toString('hex')}.tmp`
  await fsp.writeFile(tmp, content)
  await fsp.rename(tmp, file)
}

export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n')
}

export async function listDirs(dir: string): Promise<string[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name)
  } catch {
    return []
  }
}

export async function listFiles(dir: string, ext?: string): Promise<string[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    return entries
      .filter((e) => e.isFile() && !e.name.startsWith('.') && (!ext || e.name.endsWith(ext)))
      .map((e) => e.name)
  } catch {
    return []
  }
}

export async function removeDir(dir: string): Promise<void> {
  await fsp.rm(dir, { recursive: true, force: true })
}

export function shortId(len = 10): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += alphabet[bytes[i]! % alphabet.length]
  return out
}

/** Slug that survives 中文标题: keeps unicode letters, collapses the rest to dashes. */
export function slugify(input: string): string {
  const normalized = input
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|#^[\]{}`~!@$%&+=,;]/g, ' ')
    .trim()
  const slug = normalized
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
    .toLowerCase()
  return slug || `page-${shortId(6)}`
}

/** Prevent path traversal: ids and slugs are single path segments. */
export function assertSafeSegment(value: string, label = 'id'): string {
  if (typeof value !== 'string' || !value) throw new Error(`${label} is required`)
  if (value.length > 120) throw new Error(`${label} is too long`)
  if (value === '.' || value === '..') throw new Error(`invalid ${label}`)
  if (/[\\/\u0000-\u001f]/.test(value)) throw new Error(`invalid ${label}`)
  if (value.startsWith('.')) throw new Error(`invalid ${label}`)
  return value
}

export function resolveInside(base: string, ...segments: string[]): string {
  for (const seg of segments) assertSafeSegment(seg)
  const target = path.resolve(base, ...segments)
  const rel = path.relative(base, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('path escapes data directory')
  return target
}

export async function statMtime(file: string): Promise<number> {
  try {
    return (await fsp.stat(file)).mtimeMs
  } catch {
    return 0
  }
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function today(): string {
  return new Date().toISOString().slice(0, 10)
}
