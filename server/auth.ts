import crypto from 'node:crypto'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import { env } from './env.js'
import { getSecret } from './store/config.js'

const COOKIE = 'atlas_auth'
const MAX_AGE = 60 * 60 * 24 * 30

export function authEnabled(): boolean {
  return Boolean(env.password)
}

async function expectedToken(): Promise<string> {
  const secret = await getSecret()
  return crypto.createHmac('sha256', secret).update(`atlas:v1:${env.password}`).digest('hex')
}

export async function authCookieValue(): Promise<string> {
  return expectedToken()
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) out[key] = decodeURIComponent(value)
  }
  return out
}

export function cookieHeaderFor(token: string, secure = false): string {
  const flags = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${MAX_AGE}`]
  if (secure) flags.push('Secure')
  return flags.join('; ')
}

export function clearCookieHeader(): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
}

export async function isAuthed(req: Request): Promise<boolean> {
  if (!authEnabled()) return true
  const token = parseCookies(req.headers.cookie)[COOKIE]
  if (!token) return false
  const expected = await expectedToken()
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

export const requireAuth: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  isAuthed(req)
    .then((ok) => {
      if (ok) return next()
      res.status(401).json({ error: { message: '需要登录', code: 'unauthorized' } })
    })
    .catch(next)
}

export function verifyPassword(input: string): boolean {
  if (!authEnabled()) return true
  const a = Buffer.from(input)
  const b = Buffer.from(env.password)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// Naive in-memory throttle for login attempts.
const attempts = new Map<string, { count: number; resetAt: number }>()

export function loginAllowed(ip: string): boolean {
  const now = Date.now()
  const record = attempts.get(ip)
  if (!record || record.resetAt < now) {
    attempts.set(ip, { count: 1, resetAt: now + 60_000 })
    return true
  }
  record.count += 1
  return record.count <= 10
}
