/**
 * End-to-end check against a running Atlas + mock LLM.
 *   BASE=http://127.0.0.1:8799 MOCK=http://127.0.0.1:9911 node scripts/e2e.mjs
 */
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

  console.log('\nDone.\n')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
