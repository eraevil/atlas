export type Provider = {
  id: string
  name: string
  baseUrl: string
  apiKey: string
  models: string[]
  defaultModel?: string
  headers?: Record<string, string>
  temperature?: number
  createdAt: string
  updatedAt?: string
}

export type RetrievalSettings = {
  topK: number
  maxChars: number
  perWiki: number
  includeIndex: boolean
}

export type Settings = {
  defaultProviderId?: string
  defaultModel?: string
  temperature: number
  maxTokens: number
  retrieval: RetrievalSettings
  systemPrompt: string
}

export type SiteConfig = {
  name: string
  tagline: string
  homeTitle: string
  homeSubtitle: string
  description: string
  copyright: string
  icp: string
  contactEmail: string
}

export type Config = {
  version: number
  providers: Provider[]
  settings: Settings
  site: SiteConfig
}

export type SpaceMeta = {
  id: string
  name: string
  description: string
  color: string
  createdAt: string
  updatedAt: string
}

export type WikiMeta = {
  id: string
  name: string
  description: string
  color: string
  schema: string
  createdAt: string
  updatedAt: string
}

export type PageType = 'overview' | 'concept' | 'entity' | 'source' | 'synthesis' | 'note'

export type PageMeta = {
  title: string
  summary: string
  tags: string[]
  type: PageType
  sources: string[]
  created: string
  updated: string
}

export type WikiPage = {
  slug: string
  wikiId: string
  meta: PageMeta
  body: string
  links: string[]
}

export type ChatImage = {
  url: string
  label: string
  mime: string
  width?: number
  height?: number
  wikiId: string
  wikiName: string
  rawId: string
  page?: number
  slide?: number
}

export type Citation = {
  rawId?: string
  index: number
  spaceId?: string
  wikiId: string
  wikiName: string
  slug: string
  title: string
  heading: string
  excerpt: string
  score: number
  sources?: string[]
}

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  reasoning?: string
  citations?: Citation[]
  images?: ChatImage[]
  createdAt: string
  providerName?: string
  model?: string
  error?: boolean
}

export type Session = {
  id: string
  title: string
  spaceId: string
  mounts: string[]
  providerId?: string
  model?: string
  messages: ChatMessage[]
  createdAt: string
  updatedAt: string
}

export type Issue = {
  id: string
  level: 'error' | 'warn' | 'info'
  code: string
  message: string
  slug?: string
  hint?: string
}

export type RawSource = {
  id: string
  title: string
  url?: string
  createdAt: string
  chars: number
  format?: string
  originalName?: string
  size?: number
  file?: string
  imageCount?: number
}

export type SearchHit = {
  wikiId: string
  slug: string
  title: string
  heading: string
  snippet: string
  score: number
}

export type SpaceSummary = SpaceMeta & {
  wikis: (WikiMeta & { pageCount: number })[]
  pageCount: number
}

export type PublicProvider = Omit<Provider, 'apiKey'> & {
  hasKey: boolean
  keyHint: string
  resolvedFromEnv: boolean
}


export type ExpertMount = {
  spaceId: string
  wikiId: string
}

export type ExpertKey = {
  id: string
  name: string
  prefix: string
  hash: string
  createdAt: string
  lastUsedAt?: string
  requests: number
  revoked?: boolean
}

export type Expert = {
  id: string
  slug: string
  name: string
  description: string
  systemPrompt: string
  mounts: ExpertMount[]
  providerId?: string
  model?: string
  retrieval?: Partial<RetrievalSettings>
  enabled: boolean
  color: string
  createdAt: string
  updatedAt: string
  keys: ExpertKey[]
  stats: { requests: number; lastUsedAt?: string }
}
