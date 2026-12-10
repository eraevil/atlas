import express, { type Request, type Response } from 'express'
import { DEFAULT_SYSTEM_PROMPT, loadConfig } from './store/config.js'
import { findExpertByApiKey, mergeRetrieval, touchExpertKey } from './store/experts.js'
import { getWiki } from './wiki/store.js'
import { buildContextForMounts, type MountRef } from './wiki/context.js'
import { buildChatSystemPrompt } from './llm/prompts.js'
import { completeChat, streamChat, type LlmMessage } from './llm/client.js'
import { shortId } from './util/fsx.js'
import { route } from './util/http.js'
import type { Expert } from './types.js'

type V1Message = { role: string; content: unknown }

class V1Error extends Error {
  status: number
  type: string
  code: string
  constructor(status: number, message: string, type = 'invalid_request_error', code = 'invalid_request') {
    super(message)
    this.status = status
    this.type = type
    this.code = code
  }
}

function errorBody(message: string, type: string, code: string) {
  return { error: { message, type, code, param: null } }
}

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && (part as { type?: string }).type === 'text') {
          return String((part as { text?: unknown }).text ?? '')
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

function cleanMessages(messages: unknown): { system: string; history: LlmMessage[]; lastUser: string } {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new V1Error(400, '`messages` must be a non-empty array')
  }
  const systemParts: string[] = []
  const history: LlmMessage[] = []
  let lastUser = ''
  for (const raw of messages as V1Message[]) {
    const role = raw?.role
    const text = contentToText(raw?.content).trim()
    if (!text) continue
    if (role === 'system' || role === 'developer') {
      systemParts.push(text)
      continue
    }
    if (role !== 'user' && role !== 'assistant') continue
    history.push({ role, content: text.slice(0, 12000) })
    if (role === 'user') lastUser = text
  }
  if (!lastUser) throw new V1Error(400, '`messages` must contain a user message')
  return { system: systemParts.join('\n\n'), history: history.slice(-12), lastUser }
}

function sendSse(res: Response, payload: unknown): void {
  if (res.writableEnded) return
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

export function createV1Router(): express.Router {
  const router = express.Router()

  router.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key, OpenAI-Organization')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Max-Age', '86400')
    res.setHeader('X-Atlas-API', 'v1')
    if (req.method === 'OPTIONS') {
      res.status(204).end()
      return
    }
    next()
  })

  router.use(
    route(async (req, res, next) => {
      const authorization = req.get('authorization') ?? ''
      const raw = authorization.toLowerCase().startsWith('bearer ')
        ? authorization.slice(7).trim()
        : (req.get('x-api-key') ?? '').trim()
      if (!raw) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="atlas"')
        res.status(401).json(errorBody('Missing API key. Send `Authorization: Bearer atlas-...`.', 'authentication_error', 'missing_api_key'))
        return
      }
      const found = await findExpertByApiKey(raw)
      if (!found) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="atlas"')
        res.status(401).json(errorBody('Invalid or revoked API key.', 'authentication_error', 'invalid_api_key'))
        return
      }
      res.locals.expert = found.expert
      res.locals.keyId = found.keyId
      void touchExpertKey(found.expert.id, found.keyId)
      next()
    }),
  )

  router.get(
    '/models',
    route(async (_req, res) => {
      const expert = res.locals.expert as Expert
      res.json({
        object: 'list',
        data: [
          {
            id: expert.slug,
            object: 'model',
            created: Math.floor(new Date(expert.createdAt).getTime() / 1000),
            owned_by: 'atlas',
            permission: [],
            atlas: {
              expert: expert.name,
              description: expert.description,
              mounts: expert.mounts.length,
            },
          },
        ],
      })
    }),
  )

  router.post(
    '/chat/completions',
    route(async (req, res) => {
      const expert = res.locals.expert as Expert
      const body = (req.body ?? {}) as Record<string, unknown>
      const { system: callerSystem, history, lastUser } = cleanMessages(body.messages)
      const stream = body.stream === true

      const config = await loadConfig()
      const provider =
        config.providers.find((item) => item.id === expert.providerId) ??
        config.providers.find((item) => item.id === config.settings.defaultProviderId) ??
        config.providers[0]
      if (!provider) {
        throw new V1Error(503, 'No model provider is configured on this Atlas instance.', 'server_error', 'no_provider')
      }
      const upstreamModel =
        expert.model || provider.defaultModel || provider.models[0] || config.settings.defaultModel
      if (!upstreamModel) {
        throw new V1Error(503, 'The expert/provider has no model configured.', 'server_error', 'no_model')
      }

      const mounts: MountRef[] = []
      for (const mount of expert.mounts) {
        try {
          await getWiki(mount.spaceId, mount.wikiId)
          mounts.push(mount)
        } catch {
          /* skip deleted wikis */
        }
      }

      const retrieval = mergeRetrieval(config.settings.retrieval, expert.retrieval)
      const context = mounts.length
        ? await buildContextForMounts(mounts, lastUser.slice(0, 6000), retrieval)
        : { citations: [], contextBlock: '## 当前挂载的 Wiki\n（未挂载 Wiki）', chars: 0, usedPages: 0, wikis: [] }

      const basePrompt = expert.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT
      const system = buildChatSystemPrompt(
        callerSystem ? `${basePrompt}\n\n## 调用方附加指令\n${callerSystem}` : basePrompt,
        context.contextBlock,
      )
      const upstreamMessages: LlmMessage[] = [{ role: 'system', content: system }, ...history]
      const temperature = Math.min(2, Math.max(0, Number(body.temperature ?? config.settings.temperature) || 0))
      const maxTokens = Math.min(
        32000,
        Math.max(256, Math.round(Number(body.max_tokens ?? body.max_completion_tokens ?? config.settings.maxTokens) || 4096)),
      )

      const id = `chatcmpl-${shortId(22)}`
      const created = Math.floor(Date.now() / 1000)
      const atlas = {
        expert: { id: expert.id, slug: expert.slug, name: expert.name },
        citations: context.citations.map((citation) => ({
          index: citation.index,
          spaceId: citation.spaceId,
          wikiId: citation.wikiId,
          wikiName: citation.wikiName,
          slug: citation.slug,
          title: citation.title,
          heading: citation.heading,
          excerpt: citation.excerpt,
          score: citation.score,
        })),
        context: { chars: context.chars, pages: context.usedPages, wikis: mounts.length },
      }

      if (!stream) {
        let result: Awaited<ReturnType<typeof completeChat>>
        try {
          result = await completeChat({
            provider,
            model: upstreamModel,
            messages: upstreamMessages,
            temperature,
            maxTokens,
            timeoutMs: 180_000,
          })
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          throw new V1Error(502, `模型服务调用失败：${message}`, 'server_error', 'upstream_error')
        }
        res.json({
          id,
          object: 'chat.completion',
          created,
          model: expert.slug,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: result.content },
              finish_reason: 'stop',
            },
          ],
          usage: result.usage,
          atlas,
        })
        return
      }

      res.status(200).setHeader('Content-Type', 'text/event-stream; charset=utf-8')
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders?.()

      const controller = new AbortController()
      res.on('close', () => controller.abort())
      const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) => ({
        id,
        object: 'chat.completion.chunk',
        created,
        model: expert.slug,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })

      sendSse(res, chunk({ role: 'assistant', content: '' }))
      let usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined
      try {
        const result = await streamChat(
          {
            provider,
            model: upstreamModel,
            messages: upstreamMessages,
            temperature,
            maxTokens,
            signal: controller.signal,
          },
          {
            onDelta: (text) => sendSse(res, chunk({ content: text })),
            onReasoning: (text) => sendSse(res, chunk({ reasoning_content: text })),
          },
        )
        usage = result.usage
        sendSse(res, { ...chunk({}, 'stop'), usage, atlas })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendSse(res, { error: { message, type: 'server_error', code: 'upstream_error' } })
      }
      res.write('data: [DONE]\n\n')
      res.end()
    }),
  )

  router.use((_req, res) => {
    res.status(404).json(errorBody('Unknown Atlas API route.', 'invalid_request_error', 'not_found'))
  })

  router.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (res.headersSent) {
      res.end()
      return
    }
    const status = (err as { status?: number })?.status ?? 500
    const message = err instanceof Error ? err.message : 'Internal server error'
    const type = status === 401 ? 'authentication_error' : status >= 500 ? 'server_error' : 'invalid_request_error'
    const code = (err as { code?: string })?.code ?? (status >= 500 ? 'server_error' : 'invalid_request')
    if (status >= 500) console.error('[atlas/v1]', err)
    res.status(status).json(errorBody(message, type, code))
  })

  return router
}
