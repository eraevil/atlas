/**
 * Minimal OpenAI-compatible mock used by the e2e script and UI screenshots.
 *   node scripts/mock-llm.mjs
 * Configure a provider with Base URL http://127.0.0.1:9911/v1 and any key.
 */
import http from 'node:http'

const PORT = Number(process.env.MOCK_PORT ?? 9911)

function json(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}

function chatAnswer() {
  return `LLM Wiki 的核心，是把「理解」编译成一份可复用的 Wiki，而不是每次提问都重新检索 [1]。

## 和 RAG 的区别

- RAG 每次查询都要重新切块、检索、拼答案，知识不会累积 [1]。
- Wiki 会在新资料进来时更新已有页面、补上交叉引用，矛盾也会被标出来 [2]。
- 于是下一次提问读到的是已经消化过的知识，而不是原始片段。

## 怎么开始

1. 先在一个场景里建出独立的 Wiki；
2. 把资料摄入进去，让模型拆页、写作、互链；
3. 提问时只挂载需要的 Wiki，答案会带着引用回来。

如果你愿意，我可以把这段对比整理成一个新的 Wiki 页面。`
}

function planAnswer(user) {
  const material = user.split('## 新资料正文')[1] ?? ''
  const topic = material.match(/[^\n]{4,40}/)?.[0]?.trim().slice(0, 20) || '新资料'
  return JSON.stringify({
    summary: `关于「${topic}」的一份资料，提炼出核心主张、边界与维护方式。`,
    pages: [
      {
        action: 'create',
        title: '核心主张',
        type: 'concept',
        summary: '资料最重要的论点，以及它成立的前提。',
        tags: ['核心', '论点'],
        outline: ['论点是什么', '为什么重要', '成立的前提'],
      },
      {
        action: 'create',
        title: 'RAG 的局限',
        type: 'concept',
        summary: '逐次检索不积累知识，复杂问题每次都要重新拼。',
        tags: ['RAG', '对比'],
        outline: ['逐次检索的问题', '知识不累积', '对复杂问题的影响'],
      },
      {
        action: 'create',
        title: '维护成本',
        type: 'synthesis',
        summary: '把记账交给模型后，知识库的长期成本结构发生了什么变化。',
        tags: ['维护', '成本'],
        outline: ['人的负担', '模型的角色', '复利效应'],
      },
    ],
  })
}

function pageAnswer(user) {
  const title = user.match(/- 标题：(.+)/)?.[1]?.trim() ?? '新页面'
  if (title.includes('RAG')) {
    return `RAG 的局限不在检索质量，而在「每次都从零开始」。同一份资料被反复切块、反复理解，知识没有沉淀下来。

## 逐次检索的问题

每次提问都要重新召回片段，召回失败就直接导致答案失败。资料越多，噪声越大。

## 与 Wiki 的分工

Wiki 把理解提前做好，见 [[核心主张|核心主张]]；检索只负责定位，不负责推理。长期看，维护成本才是关键变量（[[维护成本|维护成本]]）。

## 什么时候仍然需要 RAG

资料更新极快、且不需要跨文档综合时，纯检索更省事。`
  }
  if (title.includes('维护')) {
    return `知识库真正的敌人不是阅读，而是记账：交叉引用、过期结论、重复页面。人做这些会烦，模型不会。

## 人的负担

人只负责策展、提问和判断。维护动作被压到接近零，Wiki 才可能长期存活。

## 复利效应

每一份新资料都会让既有页面更准确，而不是堆积成一座没人整理的仓库。这也是 [[核心主张|核心主张]] 能成立的原因。`
  }
  return `这份资料的核心主张是：知识的价值来自持续维护的结构，而不是一次性的检索结果。

## 论点是什么

把理解编译成一份互相链接的 Wiki，让下一次提问直接读到已经被消化过的内容。

## 为什么重要

复杂问题往往需要综合多份资料。逐次检索必须每次重新拼装，而 Wiki 已经把这些连接保存在页面里（参见 [[RAG 的局限|RAG 的局限]]）。

## 成立的前提

需要一套稳定的 Schema 和持续摄入的资料；人负责策展，模型负责记账（[[维护成本|维护成本]]）。`
}

function stream(res, content, model) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const chunks = content.match(/[\s\S]{1,14}/g) ?? [content]
  let i = 0
  const timer = setInterval(() => {
    if (i === 0 && model.includes('reasoner')) {
      res.write(
        `data: ${JSON.stringify({ model, choices: [{ index: 0, delta: { reasoning_content: '先读索引，再检索相关片段…' } }] })}\n\n`,
      )
    }
    if (i >= chunks.length) {
      clearInterval(timer)
      res.write(`data: ${JSON.stringify({ model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 220, total_tokens: 1120 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.write(
      `data: ${JSON.stringify({ model, choices: [{ index: 0, delta: { content: chunks[i] } }] })}\n\n`,
    )
    i += 1
  }, 12)
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url?.endsWith('/models')) {
    json(res, 200, { object: 'list', data: [{ id: 'mock-chat' }, { id: 'mock-reasoner' }] })
    return
  }
  if (req.method === 'POST' && req.url?.endsWith('/chat/completions')) {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      let body = {}
      try {
        body = JSON.parse(raw)
      } catch {
        json(res, 400, { error: { message: 'bad json' } })
        return
      }
      const system = body.messages?.[0]?.content ?? ''
      const user = body.messages?.at(-1)?.content ?? ''
      let content = chatAnswer()
      if (system.includes('只输出 JSON')) content = planAnswer(user)
      else if (system.includes('只输出页面正文')) content = pageAnswer(user)
      if (body.stream) {
        stream(res, content, body.model ?? 'mock-chat')
      } else {
        json(res, 200, {
          id: 'mock-1',
          object: 'chat.completion',
          model: body.model ?? 'mock-chat',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 },
        })
      }
    })
    return
  }
  json(res, 404, { error: { message: 'not found' } })
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`mock llm listening on http://127.0.0.1:${PORT}/v1`)
})
