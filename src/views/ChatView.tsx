import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  History,
  Loader2,
  PanelRight,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react'
import { api, errorMessage, streamSse } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Markdown } from '../components/Markdown'
import { ImageGallery } from '../components/ImageGallery'
import { useToast } from '../components/Toast'
import { Button, EmptyState, IconButton, Modal } from '../components/ui'
import type { ChatImage, ChatMessage, Citation, SessionSummary, Space } from '../lib/types'
import { clientId, cn, formatDateTime, relativeTime } from '../lib/utils'

type Pending = { content: string; reasoning: string; citations: Citation[] }

type ChatMeta = {
  sessionId: string
  title: string
  citations: Citation[]
  model: string
  providerName: string
  contextChars: number
  contextPages: number
  images: ChatImage[]
}

export function ChatView({
  space,
  onOpenPage,
  onConfigure,
}: {
  space: Space
  onOpenPage: (wikiId: string, slug: string) => void
  onConfigure: () => void
}) {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [title, setTitle] = useState('新对话')
  const [question, setQuestion] = useState('')
  const [mounts, setMounts] = useState<string[]>(() => space.wikis.map((w) => w.id))
  const [streaming, setStreaming] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [error, setError] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [railOpen, setRailOpen] = useState(false)
  const [citation, setCitation] = useState<Citation | null>(null)
  const [meta, setMeta] = useState<ChatMeta | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])

  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')

  const abortRef = useRef<AbortController | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const contentRef = useRef('')
  const reasoningRef = useRef('')
  const citationsRef = useRef<Citation[]>([])
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const providers = data?.providers ?? []
  const settings = data?.settings
  const mountedWikis = useMemo(() => space.wikis.filter((w) => mounts.includes(w.id)), [space.wikis, mounts])
  const allMounted = mounts.length === space.wikis.length && space.wikis.length > 0

  useEffect(() => {
    sessionIdRef.current = sessionId
  }, [sessionId])

  // Model choice: per-space memory > global default > first provider.
  useEffect(() => {
    const stored = localStorage.getItem(`atlas:model:${space.id}`)
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as { providerId?: string; model?: string }
        const provider = providers.find((p) => p.id === parsed.providerId)
        if (provider) {
          setProviderId(provider.id)
          setModel(parsed.model || provider.defaultModel || provider.models[0] || '')
          return
        }
      } catch {
        /* ignore */
      }
    }
    const fallback = providers.find((p) => p.id === settings?.defaultProviderId) ?? providers[0]
    if (fallback) {
      setProviderId(fallback.id)
      setModel(fallback.defaultModel || fallback.models[0] || settings?.defaultModel || '')
    }
  }, [providers, settings?.defaultProviderId, settings?.defaultModel, space.id])

  const activeProvider = providers.find((p) => p.id === providerId)
  const modelOptions = activeProvider?.models ?? []

  const rememberModel = (nextProviderId: string, nextModel: string) => {
    setProviderId(nextProviderId)
    setModel(nextModel)
    localStorage.setItem(`atlas:model:${space.id}`, JSON.stringify({ providerId: nextProviderId, model: nextModel }))
  }

  const loadSession = useCallback(async (id: string) => {
    const { session } = await api.session(id)
    setSessionId(session.id)
    setMessages(session.messages)
    setTitle(session.title)
    if (session.mounts.length) setMounts(session.mounts.filter((m) => space.wikis.some((w) => w.id === m)))
    const last = [...session.messages].reverse().find((m) => m.citations?.length)
    setMeta((prev) => (prev ? { ...prev, citations: last?.citations ?? [] } : prev))
  }, [space.wikis])

  // Initial load: prefer the last opened conversation, else the most recent non-empty one.
  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const { sessions: list } = await api.sessions(space.id)
        if (!alive) return
        setSessions(list)
        const stored = localStorage.getItem(`atlas:session:${space.id}`)
        const pick = list.find((s) => s.id === stored) ?? list.find((s) => s.messageCount > 0) ?? list[0]
        if (pick) await loadSession(pick.id)
      } catch (err) {
        if (alive) setError(errorMessage(err))
      }
    })()
    return () => {
      alive = false
    }
  }, [space.id, loadSession])

  useEffect(() => {
    if (sessionId) localStorage.setItem(`atlas:session:${space.id}`, sessionId)
  }, [sessionId, space.id])

  // Suggestions come from real page titles so the empty state teaches the wiki.
  useEffect(() => {
    let alive = true
    const first = mounts[0]
    if (!first) {
      setSuggestions([])
      return
    }
    api
      .listPages(space.id, first)
      .then(({ pages }) => {
        if (!alive) return
        const pick = pages.slice(0, 3).map((p) => `「${p.title}」讲了什么？`)
        setSuggestions(pick)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [space.id, mounts.join(',')])

  const lastAssistantWithCitations = [...messages].reverse().find((m) => m.citations && m.citations.length > 0)
  const citations = pending?.citations.length
    ? pending.citations
    : lastAssistantWithCitations?.citations ?? []

  const scrollToBottom = () => {
    bottomRef.current?.scrollIntoView({ block: 'end', behavior: pending ? 'auto' : 'smooth' })
  }
  useEffect(scrollToBottom, [messages.length, pending?.content.length, pending?.reasoning.length])

  const toggleMount = (wikiId: string) => {
    if (streaming) return
    setMounts((prev) => {
      const next = prev.includes(wikiId) ? prev.filter((id) => id !== wikiId) : [...prev, wikiId]
      return next
    })
  }

  const newChat = () => {
    if (streaming) abortRef.current?.abort()
    setSessionId(null)
    setMessages([])
    setPending(null)
    setTitle('新对话')
    setMeta(null)
    setError('')
    localStorage.removeItem(`atlas:session:${space.id}`)
    setHistoryOpen(false)
    textareaRef.current?.focus()
  }

  const send = async (override?: string) => {
    const text = (override ?? question).trim()
    if (!text || streaming) return
    if (!providers.length) {
      onConfigure()
      return
    }
    if (!model) {
      setError('还没有选择模型，请先去设置里配置供应商。')
      return
    }
    setError('')
    setQuestion('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
    const userMessage: ChatMessage = {
      id: clientId(),
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, userMessage])
    setPending({ content: '', reasoning: '', citations: [] })
    contentRef.current = ''
    reasoningRef.current = ''
    citationsRef.current = []
    setStreaming(true)
    const controller = new AbortController()
    abortRef.current = controller
    let finished = false

    try {
      await streamSse(
        '/chat',
        {
          spaceId: space.id,
          question: text,
          mounts,
          sessionId: sessionIdRef.current ?? undefined,
          providerId,
          model,
        },
        {
          onEvent: (event, raw) => {
            const payload = raw as Record<string, unknown>
            if (event === 'meta') {
              const next = payload as unknown as ChatMeta
              sessionIdRef.current = next.sessionId
              setSessionId(next.sessionId)
              citationsRef.current = next.citations
              setMeta(next)
              setPending((prev) => (prev ? { ...prev, citations: next.citations } : prev))
            } else if (event === 'delta') {
              const textPiece = String(payload.text ?? '')
              contentRef.current += textPiece
              setPending((prev) => (prev ? { ...prev, content: prev.content + textPiece } : prev))
            } else if (event === 'reasoning') {
              const piece = String(payload.text ?? '')
              reasoningRef.current += piece
              setPending((prev) => (prev ? { ...prev, reasoning: prev.reasoning + piece } : prev))
            } else if (event === 'done') {
              finished = true
              const message = payload.message as ChatMessage
              setMessages((prev) => [...prev, message])
              setPending(null)
              setSessionId(String(payload.sessionId))
              setTitle(String(payload.title ?? '新对话'))
              api.sessions(space.id).then(({ sessions: list }) => setSessions(list)).catch(() => {})
            } else if (event === 'error') {
              finished = true
              const message: ChatMessage = {
                id: String(payload.messageId ?? clientId()),
                role: 'assistant',
                content: contentRef.current || String(payload.message ?? '生成失败'),
                reasoning: reasoningRef.current || undefined,
                citations: citationsRef.current,
                createdAt: new Date().toISOString(),
                error: true,
              }
              setMessages((prev) => [...prev, message])
              setPending(null)
              setError(String(payload.message ?? '生成失败'))
            }
          },
        },
        controller.signal,
      )
    } catch (err) {
      const aborted = controller.signal.aborted
      if (aborted) {
        if (sessionIdRef.current) {
          window.setTimeout(() => {
            api.session(sessionIdRef.current!).then(({ session }) => setMessages(session.messages)).catch(() => {})
          }, 500)
        }
        setPending(null)
      } else {
        const message = errorMessage(err)
        setError(message)
        if (contentRef.current) {
          setMessages((prev) => [
            ...prev,
            {
              id: clientId(),
              role: 'assistant',
              content: contentRef.current,
              citations: citationsRef.current,
              createdAt: new Date().toISOString(),
              error: true,
            },
          ])
        } else {
          toast(message, 'error')
        }
        setPending(null)
      }
    } finally {
      if (!finished) setPending(null)
      setStreaming(false)
      abortRef.current = null
      refresh().catch(() => {})
    }
  }

  const stop = () => {
    abortRef.current?.abort()
  }

  const removeSession = async (id: string) => {
    if (!window.confirm('删除这条对话记录？')) return
    try {
      await api.deleteSession(id)
      setSessions((prev) => prev.filter((s) => s.id !== id))
      if (sessionId === id) newChat()
      toast('对话已删除', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const copyMessage = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content)
      toast('已复制', 'success')
    } catch {
      toast('复制失败，请手动选择', 'error')
    }
  }

  const resolveWikiLink = (ref: string): string | null => {
    const hit = citations.find((c) => c.slug === ref)
    return hit ? hit.slug : ref
  }

  const openWikiLink = (slug: string) => {
    const hit = citations.find((c) => c.slug === slug)
    const wikiId = hit?.wikiId ?? mounts[0] ?? space.wikis[0]?.id
    if (wikiId) onOpenPage(wikiId, slug)
  }

  const showEmpty = messages.length === 0 && !pending

  return (
    <div className={cn('chat', railOpen && 'rail-open')}>
      <section className="chat-main">
        <div className="chat-toolbar">
          <button type="button" className="tool-btn" onClick={() => setHistoryOpen(true)}>
            <History size={14} />
            历史
            <span className="tool-count">{sessions.length}</span>
          </button>
          {messages.length > 0 && (
            <span className="chat-title" title={title}>
              {title}
            </span>
          )}
          <div className="chat-toolbar-right">
            <button type="button" className="tool-btn rail-toggle" onClick={() => setRailOpen((v) => !v)}>
              <PanelRight size={14} />
              挂载
            </button>
            <button type="button" className="tool-btn" onClick={newChat}>
              <Plus size={14} />
              新对话
            </button>
          </div>
        </div>

        <div className="chat-scroll">
          {showEmpty ? (
            <div className="chat-empty">
              <span className="chat-empty-mark">⌘</span>
              <h2>问问你的 Wiki</h2>
              <p>
                {allMounted
                  ? '所有 Wiki 都已挂载。直接提问，模型会先读索引，再检索片段，回答会标注来源。'
                  : `已挂载 ${mountedWikis.length} 个 Wiki，模型只依据这些内容回答。`}
              </p>
              <div className="suggestion-grid">
                {(suggestions.length
                  ? suggestions
                  : [`「${space.wikis[0]?.name ?? 'Wiki'}」里有哪些关键概念？`, '用一句话概括这个 Wiki 的定位']
                ).map((text) => (
                  <button key={text} type="button" className="suggestion" onClick={() => send(text)}>
                    <Sparkles size={13} />
                    {text}
                  </button>
                ))}
                <button
                  type="button"
                  className="suggestion"
                  onClick={() => send('对比一下我挂载的这几个 Wiki，它们的侧重点有什么不同？')}
                >
                  <BookOpen size={13} />
                  对比我挂载的 Wiki 的侧重点
                </button>
              </div>
              <div className="chat-empty-hint">
                挂载组合：{mountedWikis.map((w) => w.name).join(' + ') || '未挂载'}
                {meta ? ` · 上次上下文 ${meta.contextPages} 页 / ${Math.round(meta.contextChars / 1000)}k 字` : ''}
              </div>
            </div>
          ) : (
            <div className="messages">
              {messages.map((message) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  onCite={setCitation}
                  onCopy={copyMessage}
                  resolveWikiLink={resolveWikiLink}
                  onWikiLink={openWikiLink}
                />
              ))}
              {pending && (
                <article className="msg msg-assistant is-streaming">
                  <div className="msg-avatar">A</div>
                  <div className="msg-body">
                    <div className="msg-meta">
                      <span>{meta?.providerName ?? 'Atlas'}</span>
                      <span className="msg-model">{meta?.model ?? model}</span>
                    </div>
                    {pending.reasoning && (
                      <details className="reasoning" open={!pending.content}>
                        <summary>思考过程</summary>
                        <pre>{pending.reasoning}</pre>
                      </details>
                    )}
                    {pending.content ? (
                      <>
                        <Markdown
                          content={pending.content}
                          citations={pending.citations}
                          resolveWikiLink={resolveWikiLink}
                          onCite={setCitation}
                          onWikiLink={openWikiLink}
                        />
                        <ImageGallery images={meta?.images} />
                      </>
                    ) : (
                      <div className="thinking-line">
                        <Loader2 size={14} className="spin" />
                        {pending.reasoning ? '正在整理答案…' : '正在查阅 Wiki…'}
                      </div>
                    )}
                    {pending.content && <span className="stream-caret" />}
                  </div>
                </article>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        <div className="composer-wrap">
          {error && !streaming && <div className="composer-error">{error}</div>}
          <div className="composer">
            <div className="composer-mounts">
              <span className="composer-label">挂载</span>
              {space.wikis.map((wiki) => {
                const on = mounts.includes(wiki.id)
                return (
                  <button
                    key={wiki.id}
                    type="button"
                    className={cn('mount-chip', on && 'is-on')}
                    onClick={() => toggleMount(wiki.id)}
                    disabled={streaming}
                    title={wiki.description}
                  >
                    <span className="mount-dot" style={{ background: wiki.color }} />
                    {wiki.name}
                    {on && <Check size={11} />}
                  </button>
                )
              })}
              {!space.wikis.length && <span className="composer-hint">这个场景还没有 Wiki</span>}
            </div>
            <textarea
              ref={textareaRef}
              className="composer-input"
              rows={1}
              value={question}
              placeholder={providers.length ? '问点什么…（Enter 发送，Shift+Enter 换行）' : '先去设置里配置一个模型'}
              onChange={(event) => {
                setQuestion(event.target.value)
                const el = event.currentTarget
                el.style.height = 'auto'
                el.style.height = `${Math.min(220, el.scrollHeight)}px`
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  send()
                }
              }}
              disabled={streaming}
            />
            <div className="composer-foot">
              <div className="composer-model">
                <select
                  className="model-select"
                  value={providerId}
                  onChange={(event) => {
                    const provider = providers.find((p) => p.id === event.target.value)
                    if (provider) rememberModel(provider.id, provider.defaultModel || provider.models[0] || '')
                  }}
                  disabled={streaming || !providers.length}
                >
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                  {!providers.length && <option>未配置供应商</option>}
                </select>
                <span className="model-sep">/</span>
                <select
                  className="model-select"
                  value={model}
                  onChange={(event) => rememberModel(providerId, event.target.value)}
                  disabled={streaming || !modelOptions.length}
                >
                  {modelOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  {!modelOptions.length && <option>{model || '无模型'}</option>}
                </select>
              </div>
              <div className="composer-actions">
                <span className="composer-hint">
                  {mounts.length ? `${mounts.length} 个 Wiki 已挂载` : '未挂载 Wiki'}
                </span>
                {streaming ? (
                  <Button size="sm" variant="default" onClick={stop} icon={<Square size={12} />}>
                    停止
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => send()}
                    disabled={!question.trim() || !providers.length}
                    icon={<Send size={13} />}
                  >
                    发送
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className={cn('chat-rail', railOpen && 'is-open')}>
        <div className="rail-section">
          <div className="rail-head">
            <span>挂载的 Wiki</span>
            <span className="rail-count">{mounts.length}/{space.wikis.length}</span>
          </div>
          <p className="rail-note">勾选后，模型只依据这些 Wiki 的索引与片段回答。</p>
          <div className="mount-list">
            {space.wikis.map((wiki) => {
              const on = mounts.includes(wiki.id)
              return (
                <button
                  key={wiki.id}
                  type="button"
                  className={cn('mount-row', on && 'is-on')}
                  onClick={() => toggleMount(wiki.id)}
                  disabled={streaming}
                >
                  <span className={cn('mount-check', on && 'is-on')}>{on && <Check size={11} />}</span>
                  <span className="mount-text">
                    <span className="mount-name">
                      <span className="mount-dot" style={{ background: wiki.color }} />
                      {wiki.name}
                    </span>
                    <span className="mount-desc">{wiki.pageCount} 页 · {wiki.description || '暂无描述'}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <div className="rail-actions">
            <button type="button" onClick={() => setMounts(space.wikis.map((w) => w.id))} disabled={streaming}>
              全选
            </button>
            <button type="button" onClick={() => setMounts([])} disabled={streaming}>
              清空
            </button>
          </div>
        </div>

        <div className="rail-divider" />

        <div className="rail-section rail-sources">
          <div className="rail-head">
            <span>本次来源</span>
            <span className="rail-count">{citations.length}</span>
          </div>
          {citations.length ? (
            <div className="source-list">
              {citations.map((item) => (
                <button key={item.index} type="button" className="source-item" onClick={() => setCitation(item)}>
                  <span className="source-index">{item.index}</span>
                  <span className="source-text">
                    <span className="source-title">{item.title}</span>
                    <span className="source-meta">
                      {item.wikiName}
                      {item.heading ? ` · ${item.heading}` : ''}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="rail-note">提问后，这里会列出答案引用的页面片段。</p>
          )}
          {meta && (
            <div className="context-stats">
              <span>{meta.contextPages} 个页面片段</span>
              <span>{Math.round(meta.contextChars / 1000)}k 字上下文</span>
            </div>
          )}
        </div>
      </aside>

      <Modal open={historyOpen} onClose={() => setHistoryOpen(false)} title="历史对话" subtitle={`${space.name} 下的所有会话`} width={560}>
        <div className="history-list">
          {sessions.length === 0 && <EmptyState compact title="还没有对话" hint="关掉这个窗口，问第一个问题。" />}
          {sessions.map((session) => (
            <div key={session.id} className={cn('history-item', session.id === sessionId && 'is-active')}>
              <button
                type="button"
                className="history-main"
                onClick={() => {
                  loadSession(session.id)
                  setHistoryOpen(false)
                }}
              >
                <span className="history-title">{session.title}</span>
                <span className="history-meta">
                  {session.messageCount} 条消息 · {relativeTime(session.updatedAt)}
                </span>
              </button>
              <IconButton label="删除对话" className="history-del" onClick={() => removeSession(session.id)}>
                <Trash2 size={14} />
              </IconButton>
            </div>
          ))}
        </div>
      </Modal>

      <Modal open={Boolean(citation)} onClose={() => setCitation(null)} title={citation?.title} subtitle={citation ? `${citation.wikiName}${citation.heading ? ` · ${citation.heading}` : ''}` : ''} width={620}
        footer={
          citation && (
            <>
              <Button variant="ghost" onClick={() => setCitation(null)}>关闭</Button>
              <Button
                variant="primary"
                icon={<ArrowUpRight size={14} />}
                onClick={() => {
                  if (citation.rawId) {
                    window.open(api.rawFileUrl(citation.spaceId || space.id, citation.wikiId, citation.rawId), '_blank', 'noopener,noreferrer')
                  } else {
                    onOpenPage(citation.wikiId, citation.slug)
                  }
                  setCitation(null)
                }}
              >
                {citation.rawId ? '下载原始表格' : '打开页面'}
              </Button>
            </>
          )
        }
      >
        {citation && (
          <div className="cite-detail">
            <div className="cite-detail-quote">{citation.excerpt}</div>
            <div className="cite-detail-meta">
              {citation.rawId ? '根据完整上传文件计算' : `相关度 ${citation.score.toFixed(2)} · /${citation.slug}.md`}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

function MessageItem({
  message,
  onCite,
  onCopy,
  resolveWikiLink,
  onWikiLink,
}: {
  message: ChatMessage
  onCite: (citation: Citation) => void
  onCopy: (content: string) => void
  resolveWikiLink: (ref: string) => string | null
  onWikiLink: (slug: string) => void
}) {
  const isUser = message.role === 'user'
  return (
    <article className={cn('msg', isUser ? 'msg-user' : 'msg-assistant', message.error && 'is-error')}>
      <div className={cn('msg-avatar', isUser ? 'is-user' : 'is-bot')}>{isUser ? '你' : 'A'}</div>
      <div className="msg-body">
        {!isUser && (
          <div className="msg-meta">
            <span>{message.providerName ?? 'Atlas'}</span>
            {message.model && <span className="msg-model">{message.model}</span>}
            <span className="msg-time">{formatDateTime(message.createdAt)}</span>
          </div>
        )}
        {message.reasoning && (
          <details className="reasoning">
            <summary>思考过程</summary>
            <pre>{message.reasoning}</pre>
          </details>
        )}
        <Markdown
          content={message.content}
          citations={message.citations}
          resolveWikiLink={resolveWikiLink}
          onCite={onCite}
          onWikiLink={onWikiLink}
        />
        <ImageGallery images={message.images} />
        {message.error && <div className="msg-error">生成中断，以上是已生成的内容。</div>}
        {!isUser && (
          <div className="msg-foot">
            <button type="button" className="msg-copy" onClick={() => onCopy(message.content)}>
              <Copy size={12} /> 复制
            </button>
          </div>
        )}
      </div>
    </article>
  )
}
