import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { env } from '../env.js'
import { ensureDir, writeBufferAtomic, writeJsonAtomic } from '../util/fsx.js'
import { badRequest } from '../util/http.js'

const TMP_DIR = path.join(env.dataDir, 'tmp')
const MAX_AGE_MS = 6 * 60 * 60 * 1000

export type StagedMeta = {
  name: string
  format: string
  size: number
  ext: string
  createdAt: string
}

export type StagedUpload = {
  token: string
  meta: StagedMeta
  binPath: string
}

function safeExt(name: string): string {
  const ext = path.extname(name).toLowerCase()
  return /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : '.bin'
}

function tokenFile(token: string, suffix: string): string {
  if (!/^[a-z0-9]{10,32}$/.test(token)) throw badRequest('无效的文件令牌')
  return path.join(TMP_DIR, `${token}${suffix}`)
}

export async function stageUpload(buffer: Buffer, name: string, format: string): Promise<StagedUpload> {
  await ensureDir(TMP_DIR)
  const token = crypto.randomBytes(12).toString('hex').slice(0, 20)
  const meta: StagedMeta = {
    name: path.basename(name),
    format,
    size: buffer.length,
    ext: safeExt(name),
    createdAt: new Date().toISOString(),
  }
  await writeBufferAtomic(path.join(TMP_DIR, `${token}.bin`), buffer)
  await writeJsonAtomic(path.join(TMP_DIR, `${token}.json`), meta)
  cleanupStaleUploads().catch(() => {})
  return { token, meta, binPath: path.join(TMP_DIR, `${token}.bin`) }
}

export async function readStaged(token: string): Promise<StagedUpload | null> {
  try {
    const meta = JSON.parse(await fsp.readFile(tokenFile(token, '.json'), 'utf8')) as StagedMeta
    const binPath = tokenFile(token, '.bin')
    await fsp.access(binPath)
    return { token, meta, binPath }
  } catch {
    return null
  }
}

/** Move a staged upload into the wiki's raw/files directory. */
export async function consumeStaged(
  token: string,
  destDir: string,
  baseName: string,
): Promise<{ filename: string; meta: StagedMeta } | null> {
  const staged = await readStaged(token)
  if (!staged) return null
  await ensureDir(destDir)
  const filename = `${baseName}${staged.meta.ext}`
  await fsp.copyFile(staged.binPath, path.join(destDir, filename))
  await discardStaged(token)
  return { filename, meta: staged.meta }
}

export async function discardStaged(token: string): Promise<void> {
  await Promise.all([
    fsp.rm(tokenFile(token, '.bin'), { force: true }).catch(() => {}),
    fsp.rm(tokenFile(token, '.json'), { force: true }).catch(() => {}),
  ])
}

export async function cleanupStaleUploads(): Promise<void> {
  let entries: string[]
  try {
    entries = await fsp.readdir(TMP_DIR)
  } catch {
    return
  }
  const now = Date.now()
  await Promise.all(
    entries.map(async (entry) => {
      if (!/^[a-z0-9]{10,32}\.(bin|json)$/.test(entry)) return
      const file = path.join(TMP_DIR, entry)
      try {
        const stat = await fsp.stat(file)
        if (now - stat.mtimeMs > MAX_AGE_MS) await fsp.rm(file, { force: true })
      } catch {
        /* ignore */
      }
    }),
  )
}
