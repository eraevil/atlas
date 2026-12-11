export type Provider = {
  id: string
  name: string
  baseUrl: string
  models: string[]
  defaultModel?: string
  headers?: Record<string, string>
  temperature?: number
  createdAt: string
  updatedAt?: string
  hasKey: boolean
  keyHint: string
  resolvedFromEnv: boolean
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

export type WikiMeta = {
  id: string
  name: string
  description: string
  color: string
  schema: string
  createdAt: string
  updatedAt: string
}

export type WikiWithCount = WikiMeta & { pageCount: number }

export type Space = {
  id: string
  name: string
  description: string
  color: string
  createdAt: string
  updatedAt: string
  wikis: WikiWithCount[]
  pageCount: number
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

export type PageSummary = {
  slug: string
  title: string
  summary: string
  type: PageType
  tags: string[]
  updated: string
  createdAt: string
  chars: number
  links: number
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

export type SessionSummary = {
  id: string
  title: string
  spaceId: string
  mounts: string[]
  messageCount: number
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

export type LintReport = {
  issues: Issue[]
  stats: { pages: number; links: number; broken: number; orphans: number; chars: number; updatedAt: string }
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

export type FormatInfo = {
  id: string
  label: string
  extensions: string[]
  kind: 'document' | 'spreadsheet' | 'presentation' | 'ebook' | 'text' | 'web'
}

export type ExtractMeta = {
  pages?: number
  slides?: number
  sheets?: number
  chapters?: number
  encoding?: string
}

export type ExtractResult = {
  format: string
  title: string
  text: string
  meta: ExtractMeta
  warnings: string[]
  truncated: boolean
  chars: number
  token: string
  name: string
  size: number
}

export type SearchHit = {
  wikiId: string
  slug: string
  title: string
  heading: string
  snippet: string
  score: number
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

export type Bootstrap = {
  app: { name: string; version: string; authRequired: boolean; nodeEnv: string }
  site: SiteConfig
  spaces: Space[]
  providers: Provider[]
  settings: Settings
  formats: FormatInfo[]
}

export type ProviderTestResult = { ok: boolean; latencyMs: number; message: string; models?: string[] }

export type PlannedPage = {
  action: 'create' | 'update'
  title: string
  slug?: string
  type: PageType
  summary: string
  tags: string[]
  outline: string[]
}

export type IngestState = {
  running: boolean
  stage: string
  plan: { summary: string; pages: PlannedPage[] } | null
  pages: { title: string; status: 'start' | 'done' | 'error'; slug?: string; action?: string; message?: string }[]
  done?: { summary: string; pages: { slug: string; title: string; action: string }[]; warnings: string[]; notes?: string[] }
  error?: string
}


export type ExpertMount = {
  spaceId: string
  wikiId: string
}

export type ExpertKey = {
  id: string
  name: string
  prefix: string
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


export type GraphNode = {
  id: string
  label: string
  subtitle: string
  type: 'space' | 'wiki' | 'page'
  color: string
  size: number
  metric: number
  spaceId: string
  wikiId?: string
  slug?: string
}

export type GraphEdge = {
  source: string
  target: string
  kind: 'tree' | 'link'
}

export type GraphData = {
  nodes: GraphNode[]
  edges: GraphEdge[]
  stats: { spaces: number; wikis: number; pages: number; nodes: number; edges: number }
}
