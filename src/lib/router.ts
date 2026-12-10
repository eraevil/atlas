import { useEffect, useState } from 'react'

export type SpaceTab = 'chat' | 'wiki' | 'ingest' | 'lint' | 'settings'

export type Route =
  | { name: 'home' }
  | { name: 'settings' }
  | { name: 'admin' }
  | { name: 'experts' }
  | { name: 'space'; spaceId: string; tab: SpaceTab; wikiId?: string; slug?: string }

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parseRoute(hash: string): Route {
  const clean = hash.replace(/^#\/?/, '')
  const parts = clean.split('/').filter(Boolean).map(safeDecode)
  if (!parts.length) return { name: 'home' }
  if (parts[0] === 'settings') return { name: 'settings' }
  if (parts[0] === 'admin') return { name: 'admin' }
  if (parts[0] === 'experts') return { name: 'experts' }
  if (parts[0] === 'space' && parts[1]) {
    const tab = (['chat', 'wiki', 'ingest', 'lint', 'settings'] as SpaceTab[]).includes(parts[2] as SpaceTab)
      ? (parts[2] as SpaceTab)
      : 'chat'
    return { name: 'space', spaceId: parts[1], tab, wikiId: parts[3], slug: parts[4] }
  }
  return { name: 'home' }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function navigate(hash: string): void {
  if (window.location.hash === hash) return
  window.location.hash = hash
}

export function spacePath(spaceId: string, tab: SpaceTab = 'chat', wikiId?: string, slug?: string): string {
  let path = `#/space/${encodeURIComponent(spaceId)}/${tab}`
  if (wikiId) path += `/${encodeURIComponent(wikiId)}`
  if (wikiId && slug) path += `/${encodeURIComponent(slug)}`
  return path
}
