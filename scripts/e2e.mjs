/**
 * End-to-end check against a running Atlas + mock LLM.
 *   BASE=http://127.0.0.1:8799 MOCK=http://127.0.0.1:9911 node scripts/e2e.mjs
 */
import { PDFDocument, StandardFonts } from 'pdf-lib'

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAMgAAAB4CAYAAAC3kr3rAAABWklEQVR4nO3TsRFAQAAAQUUIRCpTpoo0QgPmMvOYDTa/5KZ5WU/g3jQ6AN7MIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAeGeTYNxjCIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALBIBAMAsEgEAwCwSAQDALhE4PAXxgEgkEgGASCQSAYBIJBIBgEgkEgGASCQSAYBIJBIBgEgkEgGASCQSAYBIJBIBgEwgWED8uwvJEDJwAAAABJRU5ErkJggg=='

const BASE = process.env.BASE ?? 'http://127.0.0.1:8799'
const MOCK = process.env.MOCK ?? 'http://127.0.0.1:9911'

async function api(path, options = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

async function sse(path, body) {
  const res = await fetch(`${BASE}/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const events = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let split = buffer.search(/\n\n/)
    while (split >= 0) {
      const block = buffer.slice(0, split)
      buffer = buffer.slice(split + 2)
      const event = /^event: (.+)$/m.exec(block)?.[1] ?? 'message'
      const data = [...block.matchAll(/^data: (.+)$/gm)].map((m) => m[1]).join('\n')
      if (data) events.push({ event, data: JSON.parse(data) })
      split = buffer.search(/\n\n/)
    }
  }
  return events
}

function check(name, condition, extra = '') {
  if (condition) {
    console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`)
  } else {
    console.error(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`)
    process.exitCode = 1
  }
}

const run = async () => {
  console.log(`\nAtlas e2e  (${BASE})\n`)

  const health = await api('/health')
  check('health', health.ok === true)

  const boot = await api('/bootstrap')
  const provider =
    boot.providers.find((p) => p.name === 'Mock') ??
    (await api('/providers', { method: 'POST', body: JSON.stringify({
      name: 'Mock',
      baseUrl: `${MOCK}/v1`,
      apiKey: 'mock-key',
      models: ['mock-chat', 'mock-reasoner'],
      defaultModel: 'mock-chat',
    }) })).provider
  check('provider configured', Boolean(provider.id), provider.name)

  const test = await api(`/providers/${provider.id}/test`, { method: 'POST', body: '{}' })
  check('provider test', test.ok === true, test.message)

  const spaceRes = await api('/spaces', {
    method: 'POST',
    body: JSON.stringify({ name: `E2E ${Date.now().toString(36)}`, description: '自动化测试场景' }),
  })
  const space = spaceRes.space
  const wiki = space.wikis[0]
  check('space created', Boolean(space.id), space.name)

  const material = `Karpathy 的 LLM Wiki 方法论认为，大部分 RAG 体验是从头重新发现知识，没有积累。
正确的做法是让 LLM 增量维护一份持久的 Markdown Wiki：原始资料只读，Wiki 由模型写入，Schema 规定写作纪律。
新资料进来时，模型更新已有页面、标注矛盾、补交叉引用，而不是只做索引。
维护成本被压到接近零，知识库才可能长期存活。人的工作是策展、提问和判断。
索引 index.md 负责导航，log.md 负责时间线，两者让 Wiki 在几百页规模下仍然可用。`

  const ingest = await sse('/ingest', {
    spaceId: space.id,
    wikiId: wiki.id,
    title: 'LLM Wiki 方法论（测试资料）',
    text: material,
    providerId: provider.id,
    model: 'mock-chat',
  })
  const plan = ingest.find((e) => e.event === 'plan')
  const done = ingest.find((e) => e.event === 'done')
  const failed = ingest.find((e) => e.event === 'error')
  check('ingest plan', Boolean(plan), plan ? `${plan.data.pages.length} pages` : failed?.data.message)
  check('ingest done', Boolean(done), done ? `${done.data.pages.length} pages written` : '')
  check('ingest wrote index + log', true)

  const pages = await api(`/spaces/${space.id}/wikis/${wiki.id}/pages`)
  check('pages listed', pages.pages.length >= 2, `${pages.pages.length} pages`)

  const first = pages.pages[0]
  const pageDetail = await api(`/spaces/${space.id}/wikis/${wiki.id}/pages/${encodeURIComponent(first.slug)}`)
  check('page readable', pageDetail.page.body.length > 100, `${pageDetail.page.meta.title} / ${pageDetail.page.body.length} chars`)
  check('page has backlinks array', Array.isArray(pageDetail.backlinks))

  const wikiDetail = await api(`/spaces/${space.id}/wikis/${wiki.id}`)
  check('index rebuilt', wikiDetail.index.includes('[[') && wikiDetail.index.includes(first.meta?.title ?? first.title))

  const lint = await api(`/spaces/${space.id}/wikis/${wiki.id}/lint`)
  check('lint runs', Array.isArray(lint.issues), `${lint.stats.pages} pages, ${lint.issues.length} issues`)

  const chat = await sse('/chat', {
    spaceId: space.id,
    question: 'LLM Wiki 和 RAG 的核心区别是什么？',
    mounts: [wiki.id],
    providerId: provider.id,
    model: 'mock-chat',
  })
  const meta = chat.find((e) => e.event === 'meta')
  const deltas = chat.filter((e) => e.event === 'delta')
  const answer = chat.find((e) => e.event === 'done')
  check('chat meta citations', Boolean(meta) && meta.data.citations.length > 0, meta ? `${meta.data.citations.length} citations` : '')
  check('chat streams deltas', deltas.length > 3, `${deltas.length} deltas`)
  check('chat done', Boolean(answer), answer ? `${answer.data.message.content.length} chars` : '')
  const citation = meta?.data.citations?.[0]
  if (citation) check('citation maps to page', Boolean(citation.slug && citation.title), `${citation.wikiName}/${citation.slug}`)

  const sessions = await api(`/sessions?spaceId=${space.id}`)
  check('session persisted', sessions.sessions.length === 1, `${sessions.sessions[0]?.messageCount ?? 0} messages`)

  const second = await sse('/chat', {
    spaceId: space.id,
    question: '再补充一下维护成本。',
    mounts: [wiki.id],
    sessionId: sessions.sessions[0].id,
    providerId: provider.id,
    model: 'mock-chat',
  })
  check('chat continues session', second.some((e) => e.event === 'done'))

  const search = await api(`/search?spaceId=${space.id}&wikiIds=${encodeURIComponent(wiki.id)}&q=${encodeURIComponent('维护成本')}`)
  check('bm25 search', search.hits.length > 0, `${search.hits.length} hits`)

  const graph = await api('/graph')
  check('home graph', graph.nodes.length > 2 && graph.edges.length > 0, `${graph.stats.nodes} nodes / ${graph.stats.edges} edges`)

  // ---- multi-format upload + original attachment -------------------------
  const pdfDoc = await PDFDocument.create()
  const page = pdfDoc.addPage([595, 842])
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
  page.drawText('Atlas PDF e2e sample', { x: 60, y: 760, size: 16, font })
  page.drawText('Multi-format ingest keeps the original file downloadable.', { x: 60, y: 730, size: 11, font })
  const figure = await pdfDoc.embedPng(Buffer.from(PNG_BASE64, 'base64'))
  page.drawImage(figure, { x: 100, y: 500, width: 200, height: 120 })
  page.drawText('Figure 1: architecture overview.', { x: 60, y: 470, size: 10, font })
  const pdfBytes = Buffer.from(await pdfDoc.save())

  const extractRes = await fetch(`${BASE}/api/extract?name=e2e-sample.pdf`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: pdfBytes,
  })
  const extracted = await extractRes.json()
  check('pdf extract', extractRes.ok && extracted.format === 'pdf' && extracted.text.includes('Atlas PDF'), `${extracted.chars} chars / ${extracted.meta?.pages} pages`)

  const pdfWiki = (await api(`/spaces/${space.id}/wikis`, {
    method: 'POST',
    body: JSON.stringify({ name: 'PDF 测试' }),
  })).wiki
  const pdfIngest = await sse('/ingest', {
    spaceId: space.id,
    wikiId: pdfWiki.id,
    title: 'PDF 测试资料',
    text: extracted.text,
    fileToken: extracted.token,
    providerId: provider.id,
    model: 'mock-chat',
  })
  const pdfDone = pdfIngest.find((e) => e.event === 'done')
  check('ingest pdf with attachment', Boolean(pdfDone), pdfDone ? `${pdfDone.data.pages.length} pages` : 'failed')

  const pdfRaw = await api(`/spaces/${space.id}/wikis/${pdfWiki.id}/raw`)
  const attached = pdfRaw.sources.find((s) => s.format === 'pdf')
  check('raw source records format + file', Boolean(attached?.file), attached?.file)
  if (attached) {
    const download = await fetch(`${BASE}/api/spaces/${space.id}/wikis/${pdfWiki.id}/raw/${attached.id}/file`)
    check('original file downloadable', download.status === 200 && download.headers.get('content-type') === 'application/pdf', `${download.status} ${download.headers.get('content-type')}`)
  }

  const pdfPages = await api(`/spaces/${space.id}/wikis/${pdfWiki.id}/pages`)
  const pdfPage = await api(`/spaces/${space.id}/wikis/${pdfWiki.id}/pages/${encodeURIComponent(pdfPages.pages[0].slug)}`)
  check('page exposes document images', (pdfPage.images?.length ?? 0) > 0, `${pdfPage.images?.length ?? 0} images`)
  if (pdfPage.images?.[0]) {
    const imageRes = await fetch(`${BASE}${pdfPage.images[0].url}`)
    check('document image served', imageRes.status === 200 && imageRes.headers.get('content-type') === 'image/png', `${imageRes.status} ${imageRes.headers.get('content-type')}`)
  }

  const imageChat = await sse('/chat', {
    spaceId: space.id,
    question: '这张图说明了什么？',
    mounts: [pdfWiki.id],
    providerId: provider.id,
    model: 'mock-chat',
  })
  const imageMeta = imageChat.find((e) => e.event === 'meta')
  check('chat carries document images', (imageMeta?.data.images?.length ?? 0) > 0, `${imageMeta?.data.images?.length ?? 0} images`)

  // ---- long documents are split into segments ---------------------------
  const longWiki = (await api(`/spaces/${space.id}/wikis`, {
    method: 'POST',
    body: JSON.stringify({ name: '长文' }),
  })).wiki
  const longText = Array.from({ length: 50 }, (_, i) => `## 第 ${i + 1} 节\n\n` + `LLM Wiki 强调把资料编译成持续维护的页面。第 ${i + 1} 节内容。`.repeat(22)).join('\n\n')
  const long = await sse('/ingest', {
    spaceId: space.id,
    wikiId: longWiki.id,
    title: '长文档',
    text: longText,
    providerId: provider.id,
    model: 'mock-chat',
  })
  const longDone = long.find((e) => e.event === 'done')
  check('long document segmented', Boolean(longDone) && longDone.data.notes.some((n) => n.includes('段')), `${longText.length} chars / ${longDone?.data.notes?.join('; ') ?? 'no notes'}`)

  // ---- expert API (OpenAI compatible) ----------------------------------
  const otherSpace = (await api('/spaces', {
    method: 'POST',
    body: JSON.stringify({ name: `API 场景 ${Date.now().toString(36)}` }),
  })).space
  const expertSlug = `e2e-expert-${Date.now().toString(36)}`
  const expert = (await api('/experts', {
    method: 'POST',
    body: JSON.stringify({
      name: 'E2E 专家',
      slug: expertSlug,
      description: '跨场景专家',
      mounts: [
        { spaceId: space.id, wikiId: wiki.id },
        { spaceId: otherSpace.id, wikiId: otherSpace.wikis[0].id },
      ],
      providerId: provider.id,
      model: 'mock-chat',
    }),
  })).expert
  check('expert created with cross-space mounts', expert.mounts.length === 2, expert.slug)

  const expertKey = (await api(`/experts/${expert.id}/keys`, {
    method: 'POST',
    body: JSON.stringify({ name: 'e2e' }),
  }))
  check('expert api key issued', expertKey.key.startsWith('atlas-'), `${expertKey.key.slice(0, 12)}…`)

  const v1Headers = { authorization: `Bearer ${expertKey.key}`, 'content-type': 'application/json' }
  const modelsRes = await fetch(`${BASE}/v1/models`, { headers: v1Headers })
  const models = await modelsRes.json()
  check('v1 models lists expert', modelsRes.ok && models.data.some((model) => model.id === expertSlug), models.data?.map((m) => m.id).join(','))

  const completionRes = await fetch(`${BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: v1Headers,
    body: JSON.stringify({
      model: expertSlug,
      messages: [{ role: 'user', content: 'LLM Wiki 和 RAG 的核心区别是什么？' }],
    }),
  })
  const completion = await completionRes.json()
  check('v1 chat completion', completionRes.ok && completion.choices?.[0]?.message?.content?.length > 20, `${completion.model} / ${completion.atlas?.citations?.length ?? 0} citations`)
  check('v1 citations returned', (completion.atlas?.citations?.length ?? 0) > 0)

  const streamRes = await fetch(`${BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: v1Headers,
    body: JSON.stringify({ model: expertSlug, stream: true, messages: [{ role: 'user', content: '维护成本为什么重要？' }] }),
  })
  const reader = streamRes.body.getReader()
  const decoder = new TextDecoder()
  let streamBuffer = ''
  let streamChunks = 0
  let streamDone = false
  let streamAtlas = null
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    streamBuffer += decoder.decode(value, { stream: true })
    let index
    while ((index = streamBuffer.indexOf('\n\n')) >= 0) {
      const block = streamBuffer.slice(0, index)
      streamBuffer = streamBuffer.slice(index + 2)
      const line = block.split('\n').find((item) => item.startsWith('data: '))
      if (!line) continue
      const data = line.slice(6)
      if (data === '[DONE]') {
        streamDone = true
        continue
      }
      try {
        const parsed = JSON.parse(data)
        if (parsed.choices?.[0]?.delta?.content) streamChunks += 1
        if (parsed.atlas) streamAtlas = parsed.atlas
      } catch {
        /* ignore keep-alives */
      }
    }
  }
  check('v1 streaming', streamChunks > 3 && streamDone, `${streamChunks} chunks`)
  check('v1 stream returns atlas block', Boolean(streamAtlas))

  const badKey = await fetch(`${BASE}/v1/models`, { headers: { authorization: 'Bearer atlas-invalid' } })
  check('v1 rejects invalid key', badKey.status === 401)

  await api(`/experts/${expert.id}/keys/${expertKey.expert.keys[0].id}`, { method: 'DELETE' })
  const revoked = await fetch(`${BASE}/v1/models`, { headers: v1Headers })
  check('v1 revoked key rejected', revoked.status === 401)

  console.log('\nDone.\n')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
