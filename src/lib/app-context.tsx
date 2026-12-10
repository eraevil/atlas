import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, errorMessage } from './api'
import type { Bootstrap } from './types'

type AppContextValue = {
  data: Bootstrap | null
  loading: boolean
  authed: boolean
  error: string | null
  refresh: () => Promise<void>
  retry: () => void
  setAuthed: (value: boolean) => void
}

const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Bootstrap | null>(null)
  const [loading, setLoading] = useState(true)
  const [authed, setAuthed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const refresh = useCallback(async () => {
    const next = await api.bootstrap()
    setData(next)
    setAuthed(true)
    setError(null)
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    ;(async () => {
      try {
        const me = await api.me()
        if (!alive) return
        if (!me.authenticated) {
          setAuthed(false)
          return
        }
        await refresh()
      } catch (err) {
        if (!alive) return
        setError(errorMessage(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    const onUnauthorized = () => setAuthed(false)
    window.addEventListener('atlas:unauthorized', onUnauthorized)
    return () => {
      alive = false
      window.removeEventListener('atlas:unauthorized', onUnauthorized)
    }
  }, [refresh, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  return (
    <AppContext.Provider value={{ data, loading, authed, error, refresh, retry, setAuthed }}>
      {children}
    </AppContext.Provider>
  )
}
