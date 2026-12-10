import type { Request, Response, NextFunction } from 'express'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code = 'error') {
    super(message)
    this.status = status
    this.code = code
  }
}

export function badRequest(message: string): ApiError {
  return new ApiError(400, message, 'bad_request')
}

export function notFound(message = '资源不存在'): ApiError {
  return new ApiError(404, message, 'not_found')
}

export function str(value: unknown, label: string, opts: { max?: number; optional?: boolean; fallback?: string } = {}): string {
  if (value === undefined || value === null || value === '') {
    if (opts.optional) return opts.fallback ?? ''
    throw badRequest(`${label} 不能为空`)
  }
  if (typeof value !== 'string') throw badRequest(`${label} 必须是字符串`)
  if (opts.max && value.length > opts.max) throw badRequest(`${label} 太长（最多 ${opts.max} 字）`)
  return value
}

export function strList(value: unknown, label: string, max = 200): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw badRequest(`${label} 必须是数组`)
  return value.slice(0, max).map((v) => String(v).trim()).filter(Boolean)
}

export function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/** Express 4 does not forward rejected promises; wrap every async handler. */
export function route(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next)
  }
}

export async function readBody<T = Record<string, unknown>>(req: Request, limit = 8 * 1024 * 1024): Promise<T> {
  const raw = await new Promise<string>((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new ApiError(413, '请求内容过大', 'payload_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
  if (!raw.trim()) return {} as T
  try {
    return JSON.parse(raw) as T
  } catch {
    throw badRequest('请求体不是合法 JSON')
  }
}

export type Sse = {
  event: (name: string, data: unknown) => void
  comment: (text: string) => void
  close: () => void
  closed: () => boolean
}

export function openSse(req: Request, res: Response): Sse {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders?.()
  let isClosed = false
  const close = () => {
    if (!isClosed) {
      isClosed = true
      res.end()
    }
  }
  req.on('close', close)
  return {
    event(name, data) {
      if (isClosed) return
      res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
    },
    comment(text) {
      if (isClosed) return
      res.write(`: ${text}\n\n`)
    },
    close,
    closed: () => isClosed,
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}
