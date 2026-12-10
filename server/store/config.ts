import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { env } from '../env.js'
import type { Config, Provider, PublicProvider, RetrievalSettings, Settings, SiteConfig } from '../types.js'
import { ensureDir, readJson, shortId, writeJsonAtomic } from '../util/fsx.js'
import { badRequest } from '../util/http.js'

const CONFIG_FILE = path.join(env.dataDir, 'config.json')
const SECRET_FILE = path.join(env.dataDir, '.secret')

export const DEFAULT_SYSTEM_PROMPT = `你是 Atlas，一个严谨的个人知识库助手。用户会把若干个 Wiki 挂载给你，你要基于这些 Wiki 回答问题。

规则：
1. 只依据挂载 Wiki 中的资料作答；资料不足时明确说明缺什么，不要用常识补全关键事实。
2. 每个结论后用 [1]、[2] 这样的编号标注来源，编号必须来自提供的资料列表，可以多个并列。
3. 优先给出综合、有条理的答案；需要比较时用表格，需要步骤时用有序列表。
4. 用与用户提问相同的语言回答。回答保持简洁，不要复述资料原文。
5. 如果发现 Wiki 中互相矛盾的说法，指出矛盾并标明各自的来源编号。`

export const DEFAULT_SITE: SiteConfig = {
  name: env.appName || 'Atlas',
  tagline: 'LLM WIKI',
  homeTitle: '知识不是收藏，是生长。',
  homeSubtitle: '把资料整理成按场景组织的 Wiki，让每一次回答都有出处。',
  description: '本地优先、按场景组织的 Wiki 知识库。',
  copyright: `© ${new Date().getFullYear()} Atlas`,
  icp: '',
  contactEmail: '',
}

function normalizeSite(raw: Partial<SiteConfig>): SiteConfig {
  const clean = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max)
  return {
    name: clean(raw.name, 40) || DEFAULT_SITE.name,
    tagline: clean(raw.tagline, 40),
    homeTitle: clean(raw.homeTitle, 40) || DEFAULT_SITE.homeTitle,
    homeSubtitle: clean(raw.homeSubtitle, 120),
    description: clean(raw.description, 300),
    copyright: clean(raw.copyright, 200),
    icp: clean(raw.icp, 60),
    contactEmail: clean(raw.contactEmail, 120),
  }
}

export function defaultConfig(): Config {
  return {
    version: 1,
    providers: [],
    settings: {
      temperature: 0.3,
      maxTokens: 4096,
      retrieval: { topK: 8, maxChars: 16000, perWiki: 4, includeIndex: true },
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
    },
    site: { ...DEFAULT_SITE },
  }
}

let cache: Config | null = null
let writing: Promise<void> = Promise.resolve()

export async function loadConfig(): Promise<Config> {
  if (cache) return cache
  await ensureDir(env.dataDir)
  const raw = await readJson<Partial<Config>>(CONFIG_FILE, {})
  const base = defaultConfig()
  cache = {
    version: 1,
    providers: Array.isArray(raw.providers) ? raw.providers.map(normalizeProvider) : [],
    settings: {
      ...base.settings,
      ...(raw.settings ?? {}),
      retrieval: { ...base.settings.retrieval, ...(raw.settings?.retrieval ?? {}) },
      systemPrompt: raw.settings?.systemPrompt || base.settings.systemPrompt,
    },
    site: normalizeSite({ ...DEFAULT_SITE, ...(raw.site ?? {}) }),
  }
  return cache
}

export async function saveConfig(next: Config): Promise<void> {
  cache = next
  writing = writing.then(async () => {
    await writeJsonAtomic(CONFIG_FILE, next)
    // The file may contain API keys.
    await fsp.chmod(CONFIG_FILE, 0o600).catch(() => {})
  })
  await writing
}

function normalizeProvider(p: Partial<Provider>): Provider {
  return {
    id: p.id || shortId(),
    name: p.name || '未命名供应商',
    baseUrl: (p.baseUrl || '').replace(/\/+$/, ''),
    apiKey: p.apiKey || '',
    models: Array.isArray(p.models) ? p.models.filter(Boolean).slice(0, 60) : [],
    defaultModel: p.defaultModel || p.models?.[0] || '',
    headers: p.headers && typeof p.headers === 'object' ? p.headers : {},
    temperature: typeof p.temperature === 'number' ? p.temperature : undefined,
    createdAt: p.createdAt || new Date().toISOString(),
    updatedAt: p.updatedAt,
  }
}

/** apiKey may literally be `env:MY_KEY` so secrets can live in the environment. */
export function resolveApiKey(provider: Provider): string {
  const key = (provider.apiKey || '').trim()
  if (!key) return ''
  const envMatch = key.match(/^env:([A-Za-z_][A-Za-z0-9_]*)$/)
  if (envMatch) return process.env[envMatch[1]!] ?? ''
  const braceMatch = key.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/)
  if (braceMatch) return process.env[braceMatch[1]!] ?? ''
  return key
}

export function publicProvider(p: Provider): PublicProvider {
  const key = resolveApiKey(p)
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    models: p.models,
    defaultModel: p.defaultModel,
    headers: p.headers,
    temperature: p.temperature,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    hasKey: Boolean(key),
    keyHint: key ? `••••${key.slice(-4)}` : '',
    resolvedFromEnv: p.apiKey.startsWith('env:') || p.apiKey.startsWith('${'),
  }
}

export async function listProvidersPublic(): Promise<PublicProvider[]> {
  const cfg = await loadConfig()
  return cfg.providers.map(publicProvider)
}

export async function getProvider(id: string): Promise<Provider> {
  const cfg = await loadConfig()
  const provider = cfg.providers.find((p) => p.id === id)
  if (!provider) throw badRequest('模型供应商不存在，请先在设置中配置')
  return provider
}

export async function upsertProvider(input: Partial<Provider> & { name?: string; baseUrl?: string }, id?: string): Promise<Provider> {
  const cfg = await loadConfig()
  const now = new Date().toISOString()
  const baseUrl = (input.baseUrl ?? '').trim().replace(/\/+$/, '')
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) throw badRequest('Base URL 必须以 http:// 或 https:// 开头')
  if (id) {
    const idx = cfg.providers.findIndex((p) => p.id === id)
    if (idx < 0) throw badRequest('供应商不存在')
    const prev = cfg.providers[idx]!
    const next = normalizeProvider({
      ...prev,
      ...input,
      // an empty apiKey field from the UI means "keep the old key"
      apiKey: input.apiKey === '' || input.apiKey === undefined ? prev.apiKey : input.apiKey,
      id: prev.id,
      createdAt: prev.createdAt,
      updatedAt: now,
    })
    cfg.providers[idx] = next
    await saveConfig(cfg)
    return next
  }
  const created = normalizeProvider({ ...input, id: shortId(), createdAt: now })
  cfg.providers.push(created)
  await saveConfig(cfg)
  return created
}

export async function deleteProvider(id: string): Promise<void> {
  const cfg = await loadConfig()
  cfg.providers = cfg.providers.filter((p) => p.id !== id)
  if (cfg.settings.defaultProviderId === id) {
    cfg.settings.defaultProviderId = cfg.providers[0]?.id
    cfg.settings.defaultModel = cfg.providers[0]?.defaultModel
  }
  await saveConfig(cfg)
}

export async function updateSite(patch: Partial<SiteConfig>): Promise<SiteConfig> {
  const cfg = await loadConfig()
  cfg.site = normalizeSite({ ...cfg.site, ...patch })
  await saveConfig(cfg)
  return cfg.site
}

export async function updateSettings(
  patch: Partial<Omit<Settings, 'retrieval'>> & { retrieval?: Partial<RetrievalSettings> },
): Promise<Settings> {
  const cfg = await loadConfig()
  const next: Settings = {
    ...cfg.settings,
    ...patch,
    retrieval: { ...cfg.settings.retrieval, ...(patch.retrieval ?? {}) },
  }
  next.temperature = Math.min(2, Math.max(0, Number(next.temperature) || 0))
  next.maxTokens = Math.min(32000, Math.max(256, Math.round(Number(next.maxTokens) || 4096)))
  next.retrieval.topK = Math.min(30, Math.max(1, Math.round(Number(next.retrieval.topK) || 8)))
  next.retrieval.perWiki = Math.min(12, Math.max(1, Math.round(Number(next.retrieval.perWiki) || 4)))
  next.retrieval.maxChars = Math.min(80000, Math.max(2000, Math.round(Number(next.retrieval.maxChars) || 16000)))
  next.retrieval.includeIndex = next.retrieval.includeIndex !== false
  cfg.settings = next
  await saveConfig(cfg)
  return next
}

let secretCache = ''
export async function getSecret(): Promise<string> {
  if (secretCache) return secretCache
  if (process.env.ATLAS_SECRET) {
    secretCache = process.env.ATLAS_SECRET
    return secretCache
  }
  try {
    secretCache = (await fsp.readFile(SECRET_FILE, 'utf8')).trim()
  } catch {
    secretCache = crypto.randomBytes(32).toString('hex')
    await ensureDir(env.dataDir)
    await fsp.writeFile(SECRET_FILE, secretCache, { encoding: 'utf8', mode: 0o600 })
  }
  return secretCache
}
