import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** Works both from source (server/) and from build output (dist/server/). */
function findRepoRoot(start: string): string {
  let dir = start
  for (let i = 0; i < 5; i++) {
    const pkg = path.join(dir, 'package.json')
    if (fs.existsSync(pkg)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pkg, 'utf8')) as { name?: string }
        if (parsed.name === 'atlas-wiki') return dir
      } catch {
        /* keep walking */
      }
    }
    dir = path.dirname(dir)
  }
  return path.resolve(start, '..')
}

const repoRoot = findRepoRoot(here)

// Node >= 20.12 ships process.loadEnvFile; ignore when absent (e.g. env is managed by systemd).
for (const file of [path.join(repoRoot, '.env'), path.join(process.cwd(), '.env')]) {
  if (fs.existsSync(file)) {
    try {
      const load = (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile
      if (typeof load === 'function') load.call(process, file)
      break
    } catch {
      /* ignore malformed .env */
    }
  }
}

function num(value: string | undefined, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export const env = {
  repoRoot,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  host: process.env.HOST ?? '127.0.0.1',
  port: num(process.env.PORT, 8787),
  dataDir: path.resolve(repoRoot, process.env.DATA_DIR ?? 'data'),
  webDist: process.env.WEB_DIST ? path.resolve(process.env.WEB_DIST) : '',
  password: process.env.ATLAS_PASSWORD ?? '',
  appName: 'Atlas',
  version: '1.0.0',
}

export function webDistCandidates(): string[] {
  if (env.webDist) return [env.webDist]
  return [
    path.resolve(env.repoRoot, 'dist/web'),
    path.resolve(env.repoRoot, 'web'),
  ]
}
