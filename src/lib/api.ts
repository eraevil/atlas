import type {
  Bootstrap,
  ChatMessage,
  Issue,
  LintReport,
  PageSummary,
  PageType,
  ChatImage,
  Provider,
  ProviderTestResult,
  RawSource,
  SearchHit,
  Expert,
  ExtractResult,
  GraphData,
  SiteConfig,
  Session,
  SessionSummary,
  Settings,
  Space,
  WikiMeta,
  WikiPage,
} from './types'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  })
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: string } } | null)?.error
    if (res.status === 401) window.dispatchEvent(new CustomEvent('atlas:unauthorized'))
    throw new ApiError(res.status, err?.message || `请求失败（${res.status}）`, err?.code)
  }
  return data as T
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

export const api = {
  health: () => request<{ ok: boolean; authRequired: boolean }>('/health'),
  me: () => request<{ authenticated: boolean; authRequired: boolean }>('/me'),
  login: (password: string) => request<{ ok: boolean }>('/login', json({ password })),
  logout: () => request<{ ok: boolean }>('/logout', { method: 'POST' }),
  bootstrap: () => request<Bootstrap>('/bootstrap'),

  createSpace: (body: { name: string; description?: string; color?: string }) =>
    request<{ space: Space }>('/spaces', json(body)),
  updateSpace: (id: string, body: Partial<{ name: string; description: string; color: string }>) =>
    request<{ space: Space }>(`/spaces/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteSpace: (id: string) => request<{ ok: true }>(`/spaces/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createWiki: (spaceId: string, body: Partial<WikiMeta>) =>
    request<{ wiki: WikiMeta }>(`/spaces/${encodeURIComponent(spaceId)}/wikis`, json(body)),
  updateWiki: (spaceId: string, wikiId: string, body: Partial<WikiMeta>) =>
    request<{ wiki: WikiMeta }>(`/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteWiki: (spaceId: string, wikiId: string) =>
    request<{ ok: true }>(`/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}`, {
      method: 'DELETE',
    }),
  reindex: (spaceId: string, wikiId: string) =>
    request<{ ok: true; index: string }>(`/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/reindex`, {
      method: 'POST',
    }),
  getWiki: (spaceId: string, wikiId: string) =>
    request<{ wiki: WikiMeta; index: string }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}`,
    ),

  listPages: (spaceId: string, wikiId: string) =>
    request<{ pages: PageSummary[] }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/pages`,
    ),
  getPage: (spaceId: string, wikiId: string, slug: string) =>
    request<{ page: WikiPage; backlinks: { slug: string; title: string }[]; wiki: WikiMeta; images: ChatImage[] }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/pages/${encodeURIComponent(slug)}`,
    ),
  createPage: (spaceId: string, wikiId: string, body: { title: string; type?: PageType; tags?: string[]; body?: string }) =>
    request<{ page: WikiPage }>(`/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/pages`, json(body)),
  updatePage: (
    spaceId: string,
    wikiId: string,
    slug: string,
    body: Partial<{ title: string; summary: string; type: PageType; tags: string[]; body: string }>,
  ) =>
    request<{ page: WikiPage }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/pages/${encodeURIComponent(slug)}`,
      { method: 'PUT', body: JSON.stringify(body) },
    ),
  deletePage: (spaceId: string, wikiId: string, slug: string) =>
    request<{ ok: true }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/pages/${encodeURIComponent(slug)}`,
      { method: 'DELETE' },
    ),

  search: (spaceId: string, q: string, wikiIds?: string[]) =>
    request<{ hits: SearchHit[] }>(
      `/search?spaceId=${encodeURIComponent(spaceId)}&q=${encodeURIComponent(q)}${
        wikiIds?.length ? `&wikiIds=${encodeURIComponent(wikiIds.join(','))}` : ''
      }`,
    ),
  lint: (spaceId: string, wikiId: string) =>
    request<LintReport>(`/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/lint`),

  listRaw: (spaceId: string, wikiId: string) =>
    request<{ sources: RawSource[] }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw`,
    ),
  getRaw: (spaceId: string, wikiId: string, rawId: string) =>
    request<{ title: string; content: string }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw/${encodeURIComponent(rawId)}`,
    ),
  extractRawImages: (spaceId: string, wikiId: string, rawId: string) =>
    request<{ count: number; warnings: string[] }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw/${encodeURIComponent(rawId)}/images`,
      { method: 'POST' },
    ),
  deleteRaw: (spaceId: string, wikiId: string, rawId: string) =>
    request<{ ok: true }>(
      `/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw/${encodeURIComponent(rawId)}`,
      { method: 'DELETE' },
    ),

  createProvider: (body: Record<string, unknown>) => request<{ provider: Provider }>('/providers', json(body)),
  updateProvider: (id: string, body: Record<string, unknown>) =>
    request<{ provider: Provider }>(`/providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteProvider: (id: string) =>
    request<{ ok: true }>(`/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testProvider: (id: string, model?: string) =>
    request<ProviderTestResult>(`/providers/${encodeURIComponent(id)}/test`, json({ model })),
  probeModels: (body: { baseUrl: string; apiKey?: string; providerId?: string; headers?: Record<string, string> }) =>
    request<{ ok: boolean; models: string[] }>('/providers/probe', json(body)),
  updateSettings: (body: Partial<Settings>) => request<{ settings: Settings }>('/settings', { method: 'PATCH', body: JSON.stringify(body) }),

  sessions: (spaceId?: string) =>
    request<{ sessions: SessionSummary[] }>(`/sessions${spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : ''}`),
  session: (id: string) => request<{ session: Session }>(`/sessions/${encodeURIComponent(id)}`),
  renameSession: (id: string, title: string) =>
    request<{ session: SessionSummary }>(`/sessions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ title }) }),
  deleteSession: (id: string) => request<{ ok: true }>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  extractFile: async (file: File): Promise<ExtractResult> => {
    const res = await fetch(`/api/extract?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    })
    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res.ok) {
      const err = (data as { error?: { message?: string; code?: string } } | null)?.error
      if (res.status === 401) window.dispatchEvent(new CustomEvent('atlas:unauthorized'))
      throw new ApiError(res.status, err?.message || `解析失败（${res.status}）`, err?.code)
    }
    return data as ExtractResult
  },
  rawFileUrl: (spaceId: string, wikiId: string, rawId: string) =>
    `/api/spaces/${encodeURIComponent(spaceId)}/wikis/${encodeURIComponent(wikiId)}/raw/${encodeURIComponent(rawId)}/file`,

  graph: () => request<GraphData>('/graph'),
  updateSite: (patch: Partial<SiteConfig>) => request<{ site: SiteConfig }>('/site', { method: 'PATCH', body: JSON.stringify(patch) }),
  experts: () => request<{ experts: Expert[] }>('/experts'),
  createExpert: (body: Record<string, unknown>) => request<{ expert: Expert }>('/experts', json(body)),
  updateExpert: (id: string, body: Record<string, unknown>) =>
    request<{ expert: Expert }>(`/experts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteExpert: (id: string) => request<{ ok: true }>(`/experts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createExpertKey: (id: string, name: string) =>
    request<{ expert: Expert; key: string }>(`/experts/${encodeURIComponent(id)}/keys`, json({ name })),
  revokeExpertKey: (id: string, keyId: string) =>
    request<{ expert: Expert }>(`/experts/${encodeURIComponent(id)}/keys/${encodeURIComponent(keyId)}`, {
      method: 'DELETE',
    }),

  demo: () => request<{ space: Space }>('/demo', { method: 'POST' }),
  fetchUrl: (url: string) => request<{ title: string; text: string; url: string }>('/fetch', json({ url })),
}

export type SseHandlers = {
  onEvent: (event: string, data: unknown) => void
}

/** POST + parse `event:`/`data:` frames. Resolves when the stream ends. */
export async function streamSse(path: string, body: unknown, handlers: SseHandlers, signal?: AbortSignal): Promise<void> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const text = await res.text()
    let message = `请求失败（${res.status}）`
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message
    } catch {
      /* keep default */
    }
    if (res.status === 401) window.dispatchEvent(new CustomEvent('atlas:unauthorized'))
    throw new ApiError(res.status, message)
  }
  if (!res.body) throw new ApiError(502, '服务器没有返回流式响应')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let split = buffer.search(/\r?\n\r?\n/)
    while (split >= 0) {
      const block = buffer.slice(0, split)
      buffer = buffer.slice(split + (buffer[split] === '\r' ? 4 : 2))
      const event = /^event:\s*(.+)$/m.exec(block)?.[1]?.trim() ?? 'message'
      const data = [...block.matchAll(/^data:\s?(.*)$/gm)].map((m) => m[1]).join('\n')
      if (data) {
        try {
          handlers.onEvent(event, JSON.parse(data))
        } catch {
          handlers.onEvent(event, data)
        }
      }
      split = buffer.search(/\r?\n\r?\n/)
    }
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return String(err)
}

export type { ChatMessage, Issue, Settings }
