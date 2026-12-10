import express, { type Request, type Response } from 'express'
import {
  authCookieValue,
  authEnabled,
  clearCookieHeader,
  cookieHeaderFor,
  isAuthed,
  loginAllowed,
  requireAuth,
  verifyPassword,
} from './auth.js'
import { env } from './env.js'
import { createDemoSpace } from './demo.js'
import { runIngest } from './ingest.js'
import { listModels, streamChat, testProvider, type LlmMessage } from './llm/client.js'
import { buildChatSystemPrompt } from './llm/prompts.js'
import {
  deleteProvider,
  getProvider,
  listProvidersPublic,
  loadConfig,
  publicProvider,
  updateSettings,
  updateSite,
  upsertProvider,
} from './store/config.js'
import * as sessions from './store/sessions.js'
import type { ChatMessage, ExpertMount, Provider, RetrievalSettings, Session, WikiPage } from './types.js'
import { ApiError, badRequest, clampNumber, openSse, route, str, strList } from './util/http.js'
import { fetchUrl } from './util/fetchPage.js'
import { extractBuffer, FORMATS, MAX_UPLOAD_BYTES } from './extract/index.js'
import { getRawAsset, imagesForCitations, imagesForMountedWikis, imagesForPage, storeRawImages } from './wiki/assets.js'
import { extractImages } from './extract/images.js'
import {
  createExpert,
  createExpertKey,
  deleteExpert,
  getExpert,
  listExperts,
  publicExpert,
  revokeExpertKey,
  updateExpert,
} from './store/experts.js'
import fsp from 'node:fs/promises'
import { discardStaged, readStaged, stageUpload } from './store/uploads.js'
import { assertSafeSegment } from './util/fsx.js'
import { buildContext } from './wiki/context.js'
import { isPageType } from './wiki/frontmatter.js'
import { lintWiki } from './wiki/lint.js'
import { searchWiki } from './wiki/search.js'
import * as store from './wiki/store.js'

export function createRouter(): express.Router {
  const api = express.Router()

  // ------------------------------------------------------------ public

  api.get('/health', (_req, res) => {
    res.json({ ok: true, name: env.appName, version: env.version, authRequired: authEnabled() })
  })

  api.get('/me', async (req, res) => {
    res.json({ authenticated: await isAuthed(req), authRequired: authEnabled() })
  })

  api.post('/login', route(async (req, res) => {
    const ip = req.ip ?? 'unknown'
    if (!loginAllowed(ip)) throw new ApiError(429, '尝试次数过多，请一分钟后再试', 'too_many_attempts')
    const password = str((req.body as Record<string, unknown>)?.password, '密码', { max: 200 })
    if (!verifyPassword(password)) throw new ApiError(401, '密码不正确', 'bad_password')
    const token = await authCookieValue()
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https'
    res.setHeader('Set-Cookie', cookieHeaderFor(token, secure))
    res.json({ ok: true })
  }))

  api.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', clearCookieHeader())
    res.json({ ok: true })
  })

  api.use(requireAuth)

  // ------------------------------------------------------------ bootstrap

  api.get('/bootstrap', route(async (_req, res) => {
    const [spaces, providers, config] = await Promise.all([store.listSpaces(), listProvidersPublic(), loadConfig()])
    res.json({
      app: {
        name: env.appName,
        version: env.version,
        authRequired: authEnabled(),
        nodeEnv: env.nodeEnv,
      },
      spaces,
      providers,
      settings: config.settings,
      site: config.site,
      formats: FORMATS,
    })
  }))

  // ------------------------------------------------------------ spaces

  api.get('/spaces', route(async (_req, res) => {
    res.json({ spaces: await store.listSpaces() })
  }))

  api.post('/spaces', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const space = await store.createSpace({
      name: str(body.name, '场景名称', { max: 60 }),
      description: str(body.description, '描述', { max: 300, optional: true }),
      color: str(body.color, '颜色', { max: 20, optional: true }),
    })
    res.status(201).json({ space })
  }))

  api.patch('/spaces/:spaceId', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const space = await store.updateSpace(req.params.spaceId!, {
      name: body.name === undefined ? undefined : str(body.name, '场景名称', { max: 60 }),
      description: body.description === undefined ? undefined : str(body.description, '描述', { max: 300, optional: true }),
      color: body.color === undefined ? undefined : str(body.color, '颜色', { max: 20, optional: true }),
    })
    res.json({ space })
  }))

  api.delete('/spaces/:spaceId', route(async (req, res) => {
    await store.deleteSpace(req.params.spaceId!)
    res.json({ ok: true })
  }))

  // ------------------------------------------------------------ wikis

  api.post('/spaces/:spaceId/wikis', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const wiki = await store.createWiki(req.params.spaceId!, {
      name: str(body.name, 'Wiki 名称', { max: 60 }),
      description: str(body.description, '描述', { max: 300, optional: true }),
      color: str(body.color, '颜色', { max: 20, optional: true }),
      schema: str(body.schema, 'Schema', { max: 20000, optional: true }),
    })
    res.status(201).json({ wiki })
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId', route(async (req, res) => {
    const wiki = await store.getWiki(req.params.spaceId!, req.params.wikiId!)
    res.json({ wiki, index: await store.readIndex(req.params.spaceId!, req.params.wikiId!) })
  }))

  api.patch('/spaces/:spaceId/wikis/:wikiId', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const wiki = await store.updateWiki(req.params.spaceId!, req.params.wikiId!, {
      name: body.name === undefined ? undefined : str(body.name, 'Wiki 名称', { max: 60 }),
      description: body.description === undefined ? undefined : str(body.description, '描述', { max: 300, optional: true }),
      color: body.color === undefined ? undefined : str(body.color, '颜色', { max: 20, optional: true }),
      schema: body.schema === undefined ? undefined : str(body.schema, 'Schema', { max: 20000, optional: true }),
    })
    res.json({ wiki })
  }))

  api.delete('/spaces/:spaceId/wikis/:wikiId', route(async (req, res) => {
    await store.deleteWiki(req.params.spaceId!, req.params.wikiId!)
    res.json({ ok: true })
  }))

  api.post('/spaces/:spaceId/wikis/:wikiId/reindex', route(async (req, res) => {
    await store.rebuildIndex(req.params.spaceId!, req.params.wikiId!)
    res.json({ ok: true, index: await store.readIndex(req.params.spaceId!, req.params.wikiId!) })
  }))

  // ------------------------------------------------------------ pages

  const pageSummary = (page: WikiPage) => ({
    slug: page.slug,
    title: page.meta.title,
    summary: page.meta.summary,
    type: page.meta.type,
    tags: page.meta.tags,
    updated: page.meta.updated,
    createdAt: page.meta.created,
    chars: page.body.length,
    links: page.links.length,
  })

  api.get('/spaces/:spaceId/wikis/:wikiId/pages', route(async (req, res) => {
    const pages = await store.listPages(req.params.spaceId!, req.params.wikiId!)
    res.json({ pages: pages.map(pageSummary) })
  }))

  api.post('/spaces/:spaceId/wikis/:wikiId/pages', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const page = await store.createPage(req.params.spaceId!, req.params.wikiId!, {
      title: str(body.title, '页面标题', { max: 120 }),
      summary: str(body.summary, '摘要', { max: 300, optional: true }),
      type: isPageType(String(body.type)) ? (body.type as WikiPage['meta']['type']) : 'note',
      tags: strList(body.tags, '标签', 20),
      body: str(body.body, '正文', { max: 400000, optional: true }),
    })
    res.status(201).json({ page })
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId/pages/:slug', route(async (req, res) => {
    const { spaceId, wikiId } = req.params as { spaceId: string; wikiId: string; slug: string }
    const slug = assertSafeSegment(req.params.slug!, 'slug')
    const page = await store.getPageBySlug(spaceId, wikiId, slug)
    const pages = await store.listPages(spaceId, wikiId)
    const wiki = await store.getWiki(spaceId, wikiId)
    res.json({
      page,
      backlinks: store.backlinksFor(pages, slug).map((p) => ({ slug: p.slug, title: p.meta.title })),
      wiki,
      images: await imagesForPage(spaceId, wikiId, page, wiki.name),
    })
  }))

  api.put('/spaces/:spaceId/wikis/:wikiId/pages/:slug', route(async (req, res) => {
    const slug = assertSafeSegment(req.params.slug!, 'slug')
    const body = req.body as Record<string, unknown>
    const page = await store.updatePage(req.params.spaceId!, req.params.wikiId!, slug, {
      title: body.title === undefined ? undefined : str(body.title, '页面标题', { max: 120 }),
      summary: body.summary === undefined ? undefined : str(body.summary, '摘要', { max: 300, optional: true }),
      type: isPageType(String(body.type)) ? (body.type as WikiPage['meta']['type']) : undefined,
      tags: body.tags === undefined ? undefined : strList(body.tags, '标签', 20),
      body: body.body === undefined ? undefined : str(body.body, '正文', { max: 400000, optional: true }),
    })
    res.json({ page })
  }))

  api.delete('/spaces/:spaceId/wikis/:wikiId/pages/:slug', route(async (req, res) => {
    await store.deletePage(req.params.spaceId!, req.params.wikiId!, assertSafeSegment(req.params.slug!, 'slug'))
    res.json({ ok: true })
  }))

  // ------------------------------------------------------------ search / lint

  api.get('/search', route(async (req, res) => {
    const q = String(req.query.q ?? '').trim()
    const spaceId = String(req.query.spaceId ?? '')
    if (!spaceId) throw badRequest('缺少 spaceId')
    let wikiIds = String(req.query.wikiIds ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    if (!wikiIds.length) wikiIds = (await store.listWikis(spaceId)).map((w) => w.id)
    res.json({ hits: q ? await searchWiki(spaceId, wikiIds, q, 30) : [] })
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId/lint', route(async (req, res) => {
    res.json(await lintWiki(req.params.spaceId!, req.params.wikiId!))
  }))

  // ------------------------------------------------------------ raw sources

  api.get('/spaces/:spaceId/wikis/:wikiId/raw', route(async (req, res) => {
    res.json({ sources: await store.listRawSources(req.params.spaceId!, req.params.wikiId!) })
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId/raw/:rawId', route(async (req, res) => {
    res.json(await store.getRawSource(req.params.spaceId!, req.params.wikiId!, req.params.rawId!))
  }))

  api.post('/spaces/:spaceId/wikis/:wikiId/raw/:rawId/images', route(async (req, res) => {
    const { spaceId, wikiId, rawId } = req.params as { spaceId: string; wikiId: string; rawId: string }
    const file = await store.getRawSourceFile(spaceId, wikiId, rawId)
    const buffer = await fsp.readFile(file.path)
    const extracted = await extractImages(buffer, file.name)
    const count = await storeRawImages(spaceId, wikiId, rawId, extracted.images)
    res.json({ count, warnings: extracted.warnings })
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId/raw/:rawId/assets/:file', route(async (req, res) => {
    const file = await getRawAsset(
      req.params.spaceId!,
      req.params.wikiId!,
      req.params.rawId!,
      assertSafeSegment(req.params.file!, 'file'),
    )
    const download = req.query.download === '1'
    res.setHeader('Content-Type', file.mime)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', 'sandbox')
    res.setHeader('Cache-Control', 'private, max-age=86400')
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(file.name)}`)
    res.sendFile(file.path)
  }))

  api.get('/spaces/:spaceId/wikis/:wikiId/raw/:rawId/file', route(async (req, res) => {
    const file = await store.getRawSourceFile(req.params.spaceId!, req.params.wikiId!, req.params.rawId!)
    res.setHeader('Content-Type', file.mime)
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
    res.sendFile(file.path)
  }))

  api.post('/spaces/:spaceId/wikis/:wikiId/raw', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const source = await store.addRawSource(req.params.spaceId!, req.params.wikiId!, {
      title: str(body.title, '资料标题', { max: 200 }),
      content: str(body.content, '资料内容', { max: 2000000 }),
      url: str(body.url, 'URL', { max: 2000, optional: true }),
    })
    res.status(201).json({ source })
  }))

  api.delete('/spaces/:spaceId/wikis/:wikiId/raw/:rawId', route(async (req, res) => {
    await store.deleteRawSource(req.params.spaceId!, req.params.wikiId!, req.params.rawId!)
    res.json({ ok: true })
  }))

  // ------------------------------------------------------------ providers & settings

  api.get('/providers', route(async (_req, res) => {
    res.json({ providers: await listProvidersPublic() })
  }))

  api.post('/providers', route(async (req, res) => {
    const input = providerInput(req.body as Record<string, unknown>)
    const provider = await upsertProvider(input)
    res.status(201).json({ provider: publicProvider(provider) })
  }))

  api.patch('/providers/:providerId', route(async (req, res) => {
    const provider = await upsertProvider(providerInput(req.body as Record<string, unknown>), req.params.providerId)
    res.json({ provider: publicProvider(provider) })
  }))

  api.delete('/providers/:providerId', route(async (req, res) => {
    await deleteProvider(req.params.providerId!)
    res.json({ ok: true })
  }))

  api.post('/providers/probe', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const provider = await buildProbeProvider(body)
    try {
      res.json({ ok: true, models: await listModels(provider) })
    } catch (err) {
      throw err instanceof ApiError ? err : new ApiError(502, err instanceof Error ? err.message : String(err), 'llm_http')
    }
  }))

  api.post('/providers/:providerId/test', route(async (req, res) => {
    const provider = await getProvider(req.params.providerId!)
    const model = str((req.body as Record<string, unknown>)?.model, '模型', { max: 120, optional: true }) || provider.defaultModel
    res.json(await testProvider(provider, model))
  }))

  api.get('/providers/:providerId/models', route(async (req, res) => {
    const provider = await getProvider(req.params.providerId!)
    res.json({ models: await listModels(provider) })
  }))

  api.patch('/site', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const site = await updateSite({
      name: body.name === undefined ? undefined : String(body.name),
      tagline: body.tagline === undefined ? undefined : String(body.tagline),
      homeTitle: body.homeTitle === undefined ? undefined : String(body.homeTitle),
      homeSubtitle: body.homeSubtitle === undefined ? undefined : String(body.homeSubtitle),
      description: body.description === undefined ? undefined : String(body.description),
      copyright: body.copyright === undefined ? undefined : String(body.copyright),
      icp: body.icp === undefined ? undefined : String(body.icp),
      contactEmail: body.contactEmail === undefined ? undefined : String(body.contactEmail),
    })
    res.json({ site })
  }))

  api.patch('/settings', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const settings = await updateSettings({
      defaultProviderId: body.defaultProviderId as string | undefined,
      defaultModel: body.defaultModel as string | undefined,
      temperature: body.temperature === undefined ? undefined : Number(body.temperature),
      maxTokens: body.maxTokens === undefined ? undefined : Number(body.maxTokens),
      systemPrompt: body.systemPrompt === undefined ? undefined : str(body.systemPrompt, '系统提示词', { max: 20000 }),
      retrieval:
        body.retrieval && typeof body.retrieval === 'object'
          ? (body.retrieval as Record<string, unknown>)
          : undefined,
    })
    res.json({ settings })
  }))

  // ------------------------------------------------------------ knowledge graph

  api.get('/graph', route(async (_req, res) => {
    res.json(await buildGraph())
  }))

  // ------------------------------------------------------------ experts / API

  api.get('/experts', route(async (_req, res) => {
    res.json({ experts: (await listExperts()).map(publicExpert) })
  }))

  api.get('/experts/:expertId', route(async (req, res) => {
    res.json({ expert: publicExpert(await getExpert(req.params.expertId!)) })
  }))

  api.post('/experts', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const mounts = await parseExpertMounts(body.mounts)
    const providerId = str(body.providerId, '供应商', { max: 60, optional: true })
    if (providerId) await getProvider(providerId)
    const expert = await createExpert({
      name: str(body.name, '专家名称', { max: 60 }),
      slug: str(body.slug, '模型 ID', { max: 60, optional: true }),
      description: str(body.description, '描述', { max: 600, optional: true }),
      systemPrompt: str(body.systemPrompt, '系统提示词', { max: 20000, optional: true }),
      mounts,
      providerId: providerId || undefined,
      model: str(body.model, '模型', { max: 120, optional: true }),
      retrieval: parseRetrievalOverride(body.retrieval),
      enabled: body.enabled !== false,
      color: str(body.color, '颜色', { max: 20, optional: true }),
    })
    res.status(201).json({ expert: publicExpert(expert) })
  }))

  api.patch('/experts/:expertId', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (body.name !== undefined) patch.name = str(body.name, '专家名称', { max: 60 })
    if (body.slug !== undefined) patch.slug = str(body.slug, '模型 ID', { max: 60, optional: true })
    if (body.description !== undefined) patch.description = str(body.description, '描述', { max: 600, optional: true })
    if (body.systemPrompt !== undefined) patch.systemPrompt = str(body.systemPrompt, '系统提示词', { max: 20000, optional: true })
    if (body.mounts !== undefined) patch.mounts = await parseExpertMounts(body.mounts)
    if (body.providerId !== undefined) {
      const providerId = str(body.providerId, '供应商', { max: 60, optional: true })
      if (providerId) await getProvider(providerId)
      patch.providerId = providerId || undefined
    }
    if (body.model !== undefined) patch.model = str(body.model, '模型', { max: 120, optional: true })
    if (body.retrieval !== undefined) patch.retrieval = parseRetrievalOverride(body.retrieval)
    if (body.enabled !== undefined) patch.enabled = body.enabled !== false
    if (body.color !== undefined) patch.color = str(body.color, '颜色', { max: 20, optional: true })
    const expert = await updateExpert(req.params.expertId!, patch)
    res.json({ expert: publicExpert(expert) })
  }))

  api.delete('/experts/:expertId', route(async (req, res) => {
    await deleteExpert(req.params.expertId!)
    res.json({ ok: true })
  }))

  api.post('/experts/:expertId/keys', route(async (req, res) => {
    const name = str((req.body as Record<string, unknown>)?.name, 'Key 名称', { max: 60, optional: true }) || 'default'
    const { expert, key } = await createExpertKey(req.params.expertId!, name)
    res.status(201).json({ expert: publicExpert(expert), key })
  }))

  api.delete('/experts/:expertId/keys/:keyId', route(async (req, res) => {
    const expert = await revokeExpertKey(req.params.expertId!, req.params.keyId!)
    res.json({ expert: publicExpert(expert) })
  }))

  // ------------------------------------------------------------ demo / fetch

  api.post(
    '/extract',
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    route(async (req, res) => {
      const name = str(req.query.name, '文件名', { max: 200 })
      const buffer = req.body as Buffer
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest('没有收到文件内容')
      const result = await extractBuffer(buffer, name)
      const staged = await stageUpload(buffer, name, result.format)
      res.json({ ...result, token: staged.token, name: staged.meta.name, size: staged.meta.size })
    }),
  )

  api.post('/demo', route(async (_req, res) => {
    res.json({ space: await createDemoSpace() })
  }))

  api.post('/fetch', route(async (req, res) => {
    const url = str((req.body as Record<string, unknown>)?.url, 'URL', { max: 2000 })
    res.json(await fetchUrl(url))
  }))

  // ------------------------------------------------------------ sessions

  const sessionSummary = (session: Session): sessions.SessionSummary => ({
    id: session.id,
    title: session.title,
    spaceId: session.spaceId,
    mounts: session.mounts,
    messageCount: session.messages.length,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  })

  api.get('/sessions', route(async (req, res) => {
    const spaceId = req.query.spaceId ? String(req.query.spaceId) : undefined
    res.json({ sessions: await sessions.listSessions(spaceId) })
  }))

  api.get('/sessions/:sessionId', route(async (req, res) => {
    const session = await sessions.getSession(req.params.sessionId!)
    if (!session) throw new ApiError(404, '对话不存在', 'not_found')
    res.json({ session })
  }))

  api.patch('/sessions/:sessionId', route(async (req, res) => {
    const session = await sessions.getSession(req.params.sessionId!)
    if (!session) throw new ApiError(404, '对话不存在', 'not_found')
    const title = str((req.body as Record<string, unknown>)?.title, '标题', { max: 120 })
    session.title = title
    await sessions.saveSession(session)
    res.json({ session: sessionSummary(session) })
  }))

  api.delete('/sessions/:sessionId', route(async (req, res) => {
    await sessions.deleteSession(req.params.sessionId!)
    res.json({ ok: true })
  }))

  // ------------------------------------------------------------ chat (SSE)

  api.post('/chat', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const spaceId = str(body.spaceId, 'spaceId', { max: 40 })
    const question = str(body.question, '问题', { max: 20000 })
    const mounts = strList(body.mounts, 'mounted wikis', 20)
    await store.getSpace(spaceId)
    const wikiMetas = await store.listWikis(spaceId)
    if (mounts.length) {
      const unknown = mounts.filter((id) => !wikiMetas.some((w) => w.id === id))
      if (unknown.length) throw badRequest(`挂载的 Wiki 不存在：${unknown.join(', ')}`)
    }

    const config = await loadConfig()
    const { provider, model } = await resolveModel(config.providers, config.settings, body.providerId, body.model)
    const temperature = body.temperature === undefined ? config.settings.temperature : clampNumber(body.temperature, config.settings.temperature, 0, 2)

    let session: Session
    if (body.sessionId) {
      const found = await sessions.getSession(String(body.sessionId))
      if (!found) throw new ApiError(404, '对话不存在', 'not_found')
      if (found.spaceId !== spaceId) throw badRequest('这个对话属于另一个场景')
      session = found
    } else {
      session = await sessions.createSession({
        spaceId,
        mounts,
        providerId: provider.id,
        model,
        title: sessions.titleFromQuestion(question),
      })
    }

    const context = await buildContext(spaceId, mounts, question, config.settings.retrieval)
    let images = await imagesForCitations(spaceId, context.citations)
    if (!images.length && /图片|图像|截图|图表|示意图|流程图|架构图|照片|插图|这张图|那张图|图中|下图|上图|图示|image|figure|chart|diagram|photo/i.test(question)) {
      images = await imagesForMountedWikis(
        spaceId,
        wikiMetas.filter((wiki) => mounts.includes(wiki.id)),
        4,
      )
    }
    const history: LlmMessage[] = session.messages
      .slice(-10)
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }))
    const system = buildChatSystemPrompt(config.settings.systemPrompt, context.contextBlock)

    const sse = openSse(req, res)
    const controller = new AbortController()
    res.on('close', () => controller.abort())

    sse.event('meta', {
      sessionId: session.id,
      title: session.title,
      citations: context.citations,
      images,
      model,
      providerName: provider.name,
      wikiCount: mounts.length,
      contextChars: context.chars,
      contextPages: context.usedPages,
    })

    const started = Date.now()
    let content = ''
    let reasoning = ''
    let failed: string | null = null

    try {
      const result = await streamChat(
        {
          provider,
          model,
          messages: [{ role: 'system', content: system }, ...history, { role: 'user', content: question }],
          temperature,
          maxTokens: config.settings.maxTokens,
          signal: controller.signal,
        },
        {
          onDelta: (text) => {
            content += text
            sse.event('delta', { text })
          },
          onReasoning: (text) => {
            reasoning += text
            sse.event('reasoning', { text })
          },
        },
      )
      if (!content.trim() && result.content) content = result.content
    } catch (err) {
      failed = err instanceof Error ? err.message : String(err)
    }

    const userMessage = sessions.newMessage('user', question)
    session.messages.push(userMessage)
    const assistantMessage: ChatMessage = sessions.newMessage('assistant', failed ? content : content || '（模型没有返回内容）', {
      citations: context.citations,
      images,
      providerName: provider.name,
      model,
      reasoning: reasoning || undefined,
      error: Boolean(failed),
    })
    if (failed && !content) assistantMessage.content = failed
    session.messages.push(assistantMessage)
    session.mounts = mounts
    session.providerId = provider.id
    session.model = model
    if (session.title === '新对话') session.title = sessions.titleFromQuestion(question)
    await sessions.saveSession(session)

    if (failed) {
      sse.event('error', { message: failed, sessionId: session.id, messageId: assistantMessage.id })
    } else {
      sse.event('done', {
        sessionId: session.id,
        title: session.title,
        message: assistantMessage,
        elapsedMs: Date.now() - started,
      })
    }
    sse.close()
  }))

  // ------------------------------------------------------------ ingest (SSE)

  api.post('/ingest', route(async (req, res) => {
    const body = req.body as Record<string, unknown>
    const spaceId = str(body.spaceId, 'spaceId', { max: 40 })
    const wikiId = str(body.wikiId, 'wikiId', { max: 80 })
    const title = str(body.title, '资料标题', { max: 200 })
    const content = str(body.text, '资料内容', { max: 2000000 })
    if (content.trim().length < 60) throw badRequest('资料太短，至少 60 个字符')
    await store.getWiki(spaceId, wikiId)

    const candidateToken =
      typeof body.fileToken === 'string' && /^[a-z0-9]{10,32}$/.test(body.fileToken) ? body.fileToken : undefined
    // A stale token only means the original attachment is gone; the extracted text is still valid.
    const fileToken = candidateToken && (await readStaged(candidateToken)) ? candidateToken : undefined

    const config = await loadConfig()
    const { provider, model } = await resolveModel(config.providers, config.settings, body.providerId, body.model)

    const sse = openSse(req, res)
    const controller = new AbortController()
    res.on('close', () => controller.abort())
    const heartbeat = setInterval(() => sse.comment('ping'), 15000)

    try {
      await runIngest({
        spaceId,
        wikiId,
        title,
        content,
        url: typeof body.url === 'string' ? body.url : undefined,
        uploadToken: fileToken,
        provider,
        model,
        temperature: body.temperature === undefined ? undefined : clampNumber(body.temperature, 0.4, 0, 2),
        maxTokens: config.settings.maxTokens,
        signal: controller.signal,
        emit: (event) => sse.event(event.type, event),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      sse.event('error', { type: 'error', message })
    } finally {
      clearInterval(heartbeat)
      if (fileToken) await discardStaged(fileToken).catch(() => {})
      sse.close()
    }
  }))

  return api
}

function providerInput(body: Record<string, unknown>) {
  const models = Array.isArray(body.models)
    ? body.models.map(String)
    : String(body.models ?? '')
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
  return {
    name: str(body.name, '名称', { max: 60 }),
    baseUrl: str(body.baseUrl, 'Base URL', { max: 500 }),
    apiKey: typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined,
    models: models.slice(0, 60),
    defaultModel: str(body.defaultModel, '默认模型', { max: 120, optional: true }) || models[0],
    headers: body.headers && typeof body.headers === 'object' ? (body.headers as Record<string, string>) : undefined,
    temperature: body.temperature === undefined ? undefined : Number(body.temperature),
  }
}

async function buildProbeProvider(body: Record<string, unknown>): Promise<Provider> {
  let apiKey = typeof body.apiKey === 'string' ? body.apiKey : ''
  if (!apiKey && body.providerId) {
    try {
      const existing = await getProvider(String(body.providerId))
      apiKey = existing.apiKey
    } catch {
      apiKey = ''
    }
  }
  return {
    id: 'probe',
    name: 'probe',
    baseUrl: str(body.baseUrl, 'Base URL', { max: 500 }).replace(/\/+$/, ''),
    apiKey,
    models: [],
    headers: body.headers && typeof body.headers === 'object' ? (body.headers as Record<string, string>) : {},
    createdAt: new Date().toISOString(),
  }
}

type GraphNode = {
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

type GraphEdge = { source: string; target: string; kind: 'tree' | 'link' }

let graphCache: { at: number; data: { nodes: GraphNode[]; edges: GraphEdge[]; stats: Record<string, number> } } | null = null

async function buildGraph() {
  if (graphCache && Date.now() - graphCache.at < 15000) return graphCache.data
  const spaces = await store.listSpaces()
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const seenEdges = new Set<string>()
  const addEdge = (source: string, target: string, kind: GraphEdge['kind']) => {
    const key = `${kind}:${source}->${target}`
    if (seenEdges.has(key) || source === target) return
    seenEdges.add(key)
    edges.push({ source, target, kind })
  }

  const MAX_NODES = 170
  for (const space of spaces.slice(0, 12)) {
    if (nodes.length >= MAX_NODES) break
    const spaceNode: GraphNode = {
      id: `space:${space.id}`,
      label: space.name,
      subtitle: `${space.wikis.length} wiki · ${space.pageCount} 页`,
      type: 'space',
      color: space.color,
      size: 24 + Math.min(10, Math.sqrt(space.pageCount + space.wikis.length) * 1.4),
      metric: space.pageCount,
      spaceId: space.id,
    }
    nodes.push(spaceNode)

    for (const wiki of space.wikis.slice(0, 6)) {
      if (nodes.length >= MAX_NODES) break
      const wikiNode: GraphNode = {
        id: `wiki:${space.id}:${wiki.id}`,
        label: wiki.name,
        subtitle: `${wiki.pageCount} 页`,
        type: 'wiki',
        color: wiki.color,
        size: 8 + Math.min(5, Math.sqrt(wiki.pageCount)),
        metric: wiki.pageCount,
        spaceId: space.id,
        wikiId: wiki.id,
      }
      nodes.push(wikiNode)
      addEdge(spaceNode.id, wikiNode.id, 'tree')

      const pages = await store.listPages(space.id, wiki.id)
      const sampled = [...pages]
        .sort((a, b) => b.links.length - a.links.length || b.meta.updated.localeCompare(a.meta.updated))
        .slice(0, 24)
      for (const page of sampled) {
        if (nodes.length >= MAX_NODES) break
        const id = `page:${space.id}:${wiki.id}:${page.slug}`
        nodes.push({
          id,
          label: page.meta.title,
          subtitle: page.links.length ? `${page.links.length} 条双链` : '页面',
          type: 'page',
          color: '#8fd3ff',
          size: 3 + Math.min(4, page.links.length * 0.8),
          metric: page.links.length,
          spaceId: space.id,
          wikiId: wiki.id,
          slug: page.slug,
        })
        addEdge(wikiNode.id, id, 'tree')
      }

      for (const page of sampled) {
        const source = `page:${space.id}:${wiki.id}:${page.slug}`
        if (!nodes.some((node) => node.id === source)) continue
        for (const link of page.links) {
          const target = store.resolvePageRef(sampled, link)
          if (!target || target.slug === page.slug) continue
          const targetId = `page:${space.id}:${wiki.id}:${target.slug}`
          if (!nodes.some((node) => node.id === targetId)) continue
          addEdge(source, targetId, 'link')
        }
      }
    }
  }

  const data = {
    nodes,
    edges,
    stats: {
      spaces: spaces.length,
      wikis: spaces.reduce((sum, space) => sum + space.wikis.length, 0),
      pages: spaces.reduce((sum, space) => sum + space.pageCount, 0),
      nodes: nodes.length,
      edges: edges.length,
    },
  }
  graphCache = { at: Date.now(), data }
  return data
}

async function parseExpertMounts(raw: unknown): Promise<ExpertMount[]> {
  if (!Array.isArray(raw)) return []
  const mounts: ExpertMount[] = []
  for (const item of raw.slice(0, 80)) {
    const entry = item as Record<string, unknown>
    const spaceId = typeof entry.spaceId === 'string' ? entry.spaceId : ''
    const wikiId = typeof entry.wikiId === 'string' ? entry.wikiId : ''
    if (!spaceId || !wikiId) continue
    await store.getSpace(spaceId)
    await store.getWiki(spaceId, wikiId)
    if (!mounts.some((mount) => mount.spaceId === spaceId && mount.wikiId === wikiId)) mounts.push({ spaceId, wikiId })
  }
  return mounts
}

function parseRetrievalOverride(raw: unknown): Partial<RetrievalSettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const body = raw as Record<string, unknown>
  const retrieval: Partial<RetrievalSettings> = {}
  if (body.topK !== undefined) retrieval.topK = Math.min(30, Math.max(1, Math.round(Number(body.topK) || 8)))
  if (body.perWiki !== undefined) retrieval.perWiki = Math.min(12, Math.max(1, Math.round(Number(body.perWiki) || 4)))
  if (body.maxChars !== undefined) retrieval.maxChars = Math.min(80000, Math.max(2000, Math.round(Number(body.maxChars) || 16000)))
  if (body.includeIndex !== undefined) retrieval.includeIndex = body.includeIndex !== false
  return Object.keys(retrieval).length ? retrieval : undefined
}

async function resolveModel(
  providers: Provider[],
  settings: { defaultProviderId?: string; defaultModel?: string },
  providerId: unknown,
  model: unknown,
): Promise<{ provider: Provider; model: string }> {
  if (!providers.length) throw new ApiError(400, '还没有配置模型供应商，请先去「设置」添加一个', 'no_provider')
  const provider =
    providers.find((p) => p.id === providerId) ??
    providers.find((p) => p.id === settings.defaultProviderId) ??
    providers[0]!
  const chosen = (typeof model === 'string' && model.trim()) || provider.defaultModel || provider.models[0] || settings.defaultModel
  if (!chosen) throw new ApiError(400, '这个供应商还没有填写模型名，请去「设置」补齐', 'no_model')
  return { provider, model: chosen }
}
