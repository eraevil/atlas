import type { Provider } from '../types.js'
import { resolveApiKey } from '../store/config.js'
import { ApiError } from '../util/http.js'

export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type ChatOptions = {
  provider: Provider
  model: string
  messages: LlmMessage[]
  temperature?: number
  maxTokens?: number
  json?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}

export type StreamResult = {
  content: string
  reasoning: string
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
  model: string
}

export type StreamHandlers = {
  onDelta?: (text: string) => void
  onReasoning?: (text: string) => void
}

function chatEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  if (/\/chat\/completions$/.test(base)) return base
  return `${base}/chat/completions`
}

function modelsEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
  return `${base}/models`
}

function headersFor(provider: Provider): Record<string, string> {
  const key = resolveApiKey(provider)
  return {
    'Content-Type': 'application/json',
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
    ...(provider.headers ?? {}),
  }
}

function explainError(status: number, body: string): string {
  const trimmed = body.replace(/\s+/g, ' ').slice(0, 300)
  if (status === 401 || status === 403) return `认证失败（${status}）：API Key 无效、过期或没有权限。${trimmed ? ` 上游说：${trimmed}` : ''}`
  if (status === 404) return `接口不存在（404）：检查 Base URL，通常应形如 https://api.deepseek.com/v1。${trimmed ? ` 上游说：${trimmed}` : ''}`
  if (status === 429) return `触发限流（429）：稍后重试或换一个 Key。${trimmed ? ` 上游说：${trimmed}` : ''}`
  if (status >= 500) return `模型服务异常（${status}），可稍后重试。${trimmed ? ` 上游说：${trimmed}` : ''}`
  return `模型请求失败（${status}）。${trimmed ? ` 上游说：${trimmed}` : ''}`
}

function withTimeout(signal: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  if (signal?.aborted) controller.abort()
  const cleanup = () => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
  return { controller, cleanup, timedOut: () => timedOut }
}

function requestBody(options: ChatOptions, stream: boolean): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
    stream,
  }
  if (options.temperature !== undefined) body.temperature = options.temperature
  if (options.maxTokens) body.max_tokens = options.maxTokens
  if (options.json) body.response_format = { type: 'json_object' }
  return body
}

function networkError(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err)
  if (/abort|timeout/i.test(message)) throw new ApiError(504, '请求超时：模型没有在限定时间内响应', 'llm_timeout')
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(message)) throw new ApiError(502, '无法解析模型服务域名，检查 Base URL 或网络', 'llm_dns')
  if (/ECONNREFUSED/i.test(message)) throw new ApiError(502, '模型服务拒绝连接，检查地址与端口', 'llm_refused')
  throw new ApiError(502, `模型请求失败：${message}`, 'llm_network')
}

export async function streamChat(options: ChatOptions, handlers: StreamHandlers = {}): Promise<StreamResult> {
  if (!options.model) throw new ApiError(400, '没有选择模型', 'no_model')
  const { controller, cleanup, timedOut } = withTimeout(options.signal, options.timeoutMs ?? 300_000)
  try {
    let res: Response
    try {
      res = await fetch(chatEndpoint(options.provider.baseUrl), {
        method: 'POST',
        headers: headersFor(options.provider),
        body: JSON.stringify(requestBody(options, true)),
        signal: controller.signal,
      })
    } catch (err) {
      networkError(err)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new ApiError(res.status, explainError(res.status, text), 'llm_http')
    }

    const contentType = res.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      const json = (await res.json()) as {
        choices?: { message?: { content?: string; reasoning_content?: string } }[]
        usage?: StreamResult['usage']
        model?: string
      }
      const message = json.choices?.[0]?.message
      const content = message?.content ?? ''
      const reasoning = message?.reasoning_content ?? ''
      if (content) handlers.onDelta?.(content)
      return { content, reasoning, usage: json.usage, model: json.model ?? options.model }
    }

    if (!res.body) throw new ApiError(502, '模型服务返回了空响应', 'llm_empty')
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let reasoning = ''
    let usage: StreamResult['usage']
    let model = options.model

    const consume = (block: string) => {
      for (const line of block.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        let json: {
          choices?: { delta?: { content?: string; reasoning_content?: string; reasoning?: string } }[]
          usage?: StreamResult['usage']
          model?: string
        }
        try {
          json = JSON.parse(payload)
        } catch {
          continue
        }
        if (json.model) model = json.model
        if (json.usage) usage = json.usage
        const delta = json.choices?.[0]?.delta
        const piece = delta?.content
        if (piece) {
          content += piece
          handlers.onDelta?.(piece)
        }
        const thought = delta?.reasoning_content ?? delta?.reasoning
        if (thought) {
          reasoning += thought
          handlers.onReasoning?.(thought)
        }
      }
    }

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let split = buffer.search(/\r?\n\r?\n/)
      while (split >= 0) {
        const block = buffer.slice(0, split)
        buffer = buffer.slice(split + (buffer[split] === '\r' ? 4 : 2))
        consume(block)
        split = buffer.search(/\r?\n\r?\n/)
      }
    }
    if (buffer.trim()) consume(buffer)
    return { content, reasoning, usage, model }
  } catch (err) {
    if (options.signal?.aborted) throw new ApiError(499, '已取消', 'cancelled')
    if (timedOut()) throw new ApiError(504, '请求超时：模型没有在限定时间内响应', 'llm_timeout')
    if (err instanceof ApiError) throw err
    networkError(err)
  } finally {
    cleanup()
  }
}

export async function completeChat(options: ChatOptions): Promise<StreamResult> {
  if (!options.model) throw new ApiError(400, '没有选择模型', 'no_model')
  const { controller, cleanup, timedOut } = withTimeout(options.signal, options.timeoutMs ?? 180_000)
  try {
    let res: Response
    try {
      res = await fetch(chatEndpoint(options.provider.baseUrl), {
        method: 'POST',
        headers: headersFor(options.provider),
        body: JSON.stringify(requestBody(options, false)),
        signal: controller.signal,
      })
    } catch (err) {
      networkError(err)
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new ApiError(res.status, explainError(res.status, text), 'llm_http')
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string; reasoning_content?: string } }[]
      usage?: StreamResult['usage']
      model?: string
    }
    const message = json.choices?.[0]?.message
    return {
      content: message?.content ?? '',
      reasoning: message?.reasoning_content ?? '',
      usage: json.usage,
      model: json.model ?? options.model,
    }
  } catch (err) {
    if (options.signal?.aborted) throw new ApiError(499, '已取消', 'cancelled')
    if (timedOut()) throw new ApiError(504, '请求超时：模型没有在限定时间内响应', 'llm_timeout')
    if (err instanceof ApiError) throw err
    networkError(err)
  } finally {
    cleanup()
  }
}

export async function listModels(provider: Provider, timeoutMs = 8000): Promise<string[]> {
  const { controller, cleanup } = withTimeout(undefined, timeoutMs)
  try {
    const res = await fetch(modelsEndpoint(provider.baseUrl), { headers: headersFor(provider), signal: controller.signal })
    if (!res.ok) throw new ApiError(res.status, explainError(res.status, await res.text().catch(() => '')), 'llm_http')
    const json = (await res.json()) as { data?: { id?: string }[] }
    return (json.data ?? []).map((m) => m.id ?? '').filter(Boolean).sort()
  } finally {
    cleanup()
  }
}

export type TestResult = {
  ok: boolean
  latencyMs: number
  message: string
  models?: string[]
}

export async function testProvider(provider: Provider, model?: string): Promise<TestResult> {
  const started = Date.now()
  if (!provider.baseUrl) return { ok: false, latencyMs: 0, message: '请先填写 Base URL' }
  if (!resolveApiKey(provider)) return { ok: false, latencyMs: 0, message: '还没有填写 API Key（本地模型可随便填一个占位值）' }
  try {
    const models = await listModels(provider)
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `连接成功${models.length ? `，可用模型 ${models.length} 个` : ''}`,
      models,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (!/404|接口不存在/.test(message)) {
      return { ok: false, latencyMs: Date.now() - started, message }
    }
  }
  try {
    const chosen = model || provider.defaultModel || provider.models[0]
    if (!chosen) return { ok: false, latencyMs: Date.now() - started, message: '连接成功但无法列出模型，请手动填写模型名后再试' }
    const result = await completeChat({
      provider,
      model: chosen,
      messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
      maxTokens: 8,
      temperature: 0,
      timeoutMs: 15000,
    })
    return {
      ok: Boolean(result.content.trim()),
      latencyMs: Date.now() - started,
      message: result.content.trim() ? `连接成功（${chosen}）` : '连接成功，但模型返回为空',
    }
  } catch (err) {
    return { ok: false, latencyMs: Date.now() - started, message: err instanceof Error ? err.message : String(err) }
  }
}
