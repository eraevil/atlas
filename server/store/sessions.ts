import fsp from 'node:fs/promises'
import path from 'node:path'
import { env } from '../env.js'
import type { ChatMessage, Session } from '../types.js'
import { listFiles, readJson, resolveInside, shortId, writeJsonAtomic } from '../util/fsx.js'
import { notFound } from '../util/http.js'

const SESSIONS_DIR = path.join(env.dataDir, 'sessions')

export type SessionSummary = {
  id: string
  title: string
  spaceId: string
  mounts: string[]
  messageCount: number
  createdAt: string
  updatedAt: string
}

function sessionFile(id: string): string {
  return resolveInside(SESSIONS_DIR, `${id}.json`)
}

export async function listSessions(spaceId?: string): Promise<SessionSummary[]> {
  const files = await listFiles(SESSIONS_DIR, '.json')
  const out: SessionSummary[] = []
  for (const file of files) {
    const session = await readJson<Session | null>(path.join(SESSIONS_DIR, file), null)
    if (!session) continue
    if (spaceId && session.spaceId !== spaceId) continue
    out.push({
      id: session.id,
      title: session.title,
      spaceId: session.spaceId,
      mounts: session.mounts,
      messageCount: session.messages.length,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    })
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function getSession(id: string): Promise<Session | null> {
  return readJson<Session | null>(sessionFile(id), null)
}

export async function createSession(input: {
  spaceId: string
  mounts: string[]
  providerId?: string
  model?: string
  title?: string
}): Promise<Session> {
  const now = new Date().toISOString()
  const session: Session = {
    id: shortId(12),
    title: input.title || '新对话',
    spaceId: input.spaceId,
    mounts: input.mounts,
    providerId: input.providerId,
    model: input.model,
    messages: [],
    createdAt: now,
    updatedAt: now,
  }
  await writeJsonAtomic(sessionFile(session.id), session)
  return session
}

export async function saveSession(session: Session): Promise<void> {
  session.updatedAt = new Date().toISOString()
  await writeJsonAtomic(sessionFile(session.id), session)
}

export async function deleteSession(id: string): Promise<void> {
  if ((await getSession(id)) === null) throw notFound('对话不存在')
  await fsp.rm(sessionFile(id), { force: true })
}

export function newMessage(role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: shortId(12),
    role,
    content,
    createdAt: new Date().toISOString(),
    ...extra,
  }
}

export function titleFromQuestion(question: string): string {
  const clean = question.replace(/\s+/g, ' ').trim()
  return clean.length > 28 ? `${clean.slice(0, 28)}…` : clean || '新对话'
}
