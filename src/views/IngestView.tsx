import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  FileText,
  Globe,
  Loader2,
  Paperclip,
  Play,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import { api, errorMessage, streamSse } from '../lib/api'
import { useApp } from '../lib/app-context'
import { useToast } from '../components/Toast'
import { Badge, Button, Field, IconButton, Input, Modal, Segmented, Select, Textarea } from '../components/ui'
import type { IngestState, RawSource, Space } from '../lib/types'
import { navigate, spacePath } from '../lib/router'
import { cn, formatDateTime } from '../lib/utils'

type SourceTab = 'paste' | 'url'

export function IngestView({ space, defaultWikiId }: { space: Space; defaultWikiId?: string }) {
  const { data, refresh } = useApp()
  const { toast } = useToast()

  const [wikiId, setWikiId] = useState(defaultWikiId ?? space.wikis[0]?.id ?? '')
  const [tab, setTab] = useState<SourceTab>('paste')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [fetching, setFetching] = useState(false)
  const [sources, setSources] = useState<RawSource[]>([])
  const [preview, setPreview] = useState<{ title: string; content: string } | null>(null)
  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')
  const [showModel, setShowModel] = useState(false)
  const [state, setState] = useState<IngestState>({ running: false, stage: '', plan: null, pages: [] })
  const abortRef = useRef<AbortController | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const providers = data?.providers ?? []
  const activeProvider = providers.find((p) => p.id === providerId)
  const effectiveProvider = activeProvider ?? providers.find((p) => p.id === data?.settings.defaultProviderId) ?? providers[0]

  useEffect(() => {
    if (!wikiId) return
    let alive = true
    api
      .listRaw(space.id, wikiId)
      .then(({ sources: list }) => alive && setSources(list))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [space.id, wikiId, state.done])

  const loadSources = async () => {
    if (!wikiId) return
    try {
      const { sources: list } = await api.listRaw(space.id, wikiId)
      setSources(list)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const start = async () => {
    if (!wikiId) return
    if (!text.trim() || text.trim().length < 60) {
      toast('资料太短了，至少 60 个字符', 'error')
      return
    }
    const finalTitle = title.trim() || text.trim().split('\n')[0]?.slice(0, 80) || '未命名资料'
    const controller = new AbortController()
    abortRef.current = controller
    setState({ running: true, stage: '准备中…', plan: null, pages: [] })

    try {
      await streamSse(
        '/ingest',
        {
          spaceId: space.id,
          wikiId,
          title: finalTitle,
          text,
          url: url.trim() || undefined,
          providerId: showModel ? providerId || undefined : undefined,
          model: showModel ? model || undefined : undefined,
        },
        {
          onEvent: (event, raw) => {
            const payload = raw as Record<string, unknown>
            if (event === 'stage') {
              setState((prev) => ({ ...prev, stage: String(payload.message ?? '') }))
            } else if (event === 'plan') {
              setState((prev) => ({
                ...prev,
                plan: {
                  summary: String(payload.summary ?? ''),
                  pages: (payload.pages as NonNullable<IngestState['plan']>['pages']) ?? [],
                },
                stage: '规划完成，开始逐页写作…',
              }))
            } else if (event === 'page') {
              const index = Number(payload.index ?? 0)
              const entry = {
                title: String(payload.title ?? ''),
                status: payload.status as 'start' | 'done' | 'error',
                slug: payload.slug ? String(payload.slug) : undefined,
                action: payload.action ? String(payload.action) : undefined,
                message: payload.message ? String(payload.message) : undefined,
              }
              setState((prev) => {
                const pages = [...prev.pages]
                pages[index - 1] = entry
                return { ...prev, pages }
              })
            } else if (event === 'done') {
              setState((prev) => ({
                ...prev,
                running: false,
                stage: '完成',
                done: {
                  summary: String(payload.summary ?? ''),
                  pages: (payload.pages as { slug: string; title: string; action: string }[]) ?? [],
                  warnings: (payload.warnings as string[]) ?? [],
                },
              }))
              toast('摄入完成，Wiki 已更新', 'success')
              refresh().catch(() => {})
              loadSources()
            } else if (event === 'error') {
              setState((prev) => ({ ...prev, running: false, error: String(payload.message ?? '摄入失败') }))
            }
          },
        },
        controller.signal,
      )
    } catch (err) {
      if (controller.signal.aborted) {
        setState((prev) => ({ ...prev, running: false, stage: '已取消', error: '已取消本次摄入' }))
      } else {
        const message = errorMessage(err)
        setState((prev) => ({ ...prev, running: false, error: message }))
        toast(message, 'error')
      }
    } finally {
      abortRef.current = null
      setState((prev) => ({ ...prev, running: false }))
    }
  }

  const stop = () => abortRef.current?.abort()

  const fetchPage = async () => {
    if (!url.trim()) return
    setFetching(true)
    try {
      const result = await api.fetchUrl(url.trim())
      setText(result.text)
      if (!title.trim()) setTitle(result.title)
      setTab('paste')
      toast(`已抓取 ${result.text.length} 字符`, 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setFetching(false)
    }
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      toast('文件超过 2MB，建议拆分后再摄入', 'error')
      return
    }
    const content = await file.text()
    setText(content)
    if (!title.trim()) setTitle(file.name.replace(/\.(md|markdown|txt)$/i, ''))
    setTab('paste')
  }

  const viewSource = async (source: RawSource) => {
    try {
      const raw = await api.getRaw(space.id, wikiId, source.id)
      setPreview(raw)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const removeSource = async (source: RawSource) => {
    if (!window.confirm(`删除原始资料「${source.title}」？已生成的页面不受影响。`)) return
    try {
      await api.deleteRaw(space.id, wikiId, source.id)
      await loadSources()
      toast('原始资料已删除', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const reset = () => {
    setState({ running: false, stage: '', plan: null, pages: [] })
  }

  return (
    <div className="ingest">
      <div className="ingest-form">
        <div className="pane-head">
          <div>
            <h2>摄入资料</h2>
            <p>模型先规划页面，再逐页写作，最后重建索引。原始资料会保存到 raw/，可追溯。</p>
          </div>
        </div>

        <div className="ingest-fields">
          <Field label="目标 Wiki">
            <Select value={wikiId} onChange={(event) => setWikiId(event.target.value)}>
              {space.wikis.map((wiki) => (
                <option key={wiki.id} value={wiki.id}>
                  {wiki.name} · {wiki.pageCount} 页
                </option>
              ))}
            </Select>
          </Field>

          <Segmented
            value={tab}
            onChange={(value) => setTab(value)}
            options={[
              { value: 'paste', label: '粘贴 / 上传' },
              { value: 'url', label: '抓取网页' },
            ]}
          />

          {tab === 'url' ? (
            <div className="url-row">
              <Input
                placeholder="https://example.com/article"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && fetchPage()}
              />
              <Button onClick={fetchPage} loading={fetching} icon={<Globe size={14} />}>
                抓取正文
              </Button>
            </div>
          ) : null}

          <Field label="资料标题" hint="会成为 log.md 里的条目名，也作为页面来源标注。">
            <Input
              value={title}
              placeholder="例如：Karpathy 的 LLM Wiki 方法论"
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>

          <Field label="正文" hint={`${text.length} 字符 · 支持 Markdown / 纯文本`}>
            <Textarea
              className="ingest-text"
              value={text}
              rows={12}
              placeholder="把文章、笔记、会议记录粘贴到这里…"
              onChange={(event) => setText(event.target.value)}
            />
          </Field>

          <div className="ingest-row">
            <input
              ref={fileRef}
              type="file"
              accept=".md,.markdown,.txt,text/plain,text/markdown"
              hidden
              onChange={(event) => onFile(event.target.files?.[0])}
            />
            <Button size="sm" icon={<Paperclip size={13} />} onClick={() => fileRef.current?.click()}>
              上传文件
            </Button>
            <span className="ingest-row-hint">.md / .txt，最大 2MB</span>
            <button type="button" className="link-btn" onClick={() => setShowModel((v) => !v)}>
              {showModel ? '使用默认模型' : '指定摄入模型'}
            </button>
          </div>

          {showModel && (
            <div className="ingest-model">
              <Select
                value={providerId || effectiveProvider?.id || ''}
                onChange={(event) => {
                  setProviderId(event.target.value)
                  const provider = providers.find((p) => p.id === event.target.value)
                  setModel(provider?.defaultModel || provider?.models[0] || '')
                }}
              >
                {providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))}
              </Select>
              <Select value={model} onChange={(event) => setModel(event.target.value)}>
                <option value="">默认模型</option>
                {(effectiveProvider?.models ?? []).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="ingest-actions">
            {state.running ? (
              <Button variant="default" onClick={stop} icon={<XCircle size={14} />}>
                取消
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={start}
                disabled={!text.trim() || !wikiId || !providers.length}
                icon={<Play size={14} />}
              >
                开始摄入
              </Button>
            )}
            <span className="ingest-hint">
              {providers.length ? `模型：${effectiveProvider?.name ?? '未配置'}` : '还没有配置模型，先去设置里添加'}
            </span>
          </div>
        </div>
      </div>

      <div className="ingest-side">
        {(state.running || state.plan || state.done) && (
          <div className="ingest-progress">
            <div className="ingest-progress-head">
              <span className="pane-label">PROGRESS</span>
              {!state.running && <button type="button" className="link-btn" onClick={reset}>清除</button>}
            </div>
            <div className="stage-line">
              {state.running ? <Loader2 size={14} className="spin" /> : state.error ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
              <span>{state.running ? state.stage : state.error ? '已停止' : '写入完成'}</span>
            </div>

            {state.plan && !state.done && (
              <div className="plan-block">
                <p className="plan-summary">{state.plan.summary}</p>
                <div className="plan-list">
                  {state.plan.pages.map((planned, index) => {
                    const progress = state.pages[index]
                    const status = progress?.status ?? 'waiting'
                    return (
                      <div key={`${planned.title}-${index}`} className={cn('plan-item', `is-${status}`)}>
                        {status === 'start' ? (
                          <Loader2 size={13} className="spin" />
                        ) : status === 'done' ? (
                          <CheckCircle2 size={13} />
                        ) : status === 'error' ? (
                          <AlertTriangle size={13} />
                        ) : (
                          <Circle size={12} />
                        )}
                        <div className="plan-item-text">
                          <span>{planned.title}</span>
                          <small>
                            {planned.action === 'update' ? '更新已有页面' : '新建'} · {planned.type}
                            {progress?.message ? ` · ${progress.message}` : ''}
                          </small>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {state.done && (
              <div className="done-block">
                <div className="done-head">
                  <Badge tone="ok">完成</Badge>
                  <span>{state.done.pages.length} 个页面已写入</span>
                </div>
                {state.done.pages.map((item) => (
                  <button
                    key={item.slug}
                    type="button"
                    className="done-link"
                    onClick={() => navigate(spacePath(space.id, 'wiki', wikiId, item.slug))}
                  >
                    <FileText size={13} />
                    {item.title}
                    <span className="done-action">{item.action === 'update' ? '更新' : '新建'}</span>
                    <ArrowUpRight size={12} />
                  </button>
                ))}
                {state.done.warnings.length > 0 && (
                  <div className="warn-block">
                    <AlertTriangle size={13} />
                    <div>
                      <strong>{state.done.warnings.length} 个页面失败</strong>
                      {state.done.warnings.map((warning) => (
                        <p key={warning}>{warning}</p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {state.error && !state.running && <p className="form-error">{state.error}</p>}
          </div>
        )}

        {!state.running && !state.plan && !state.done && (
          <div className="ingest-tips">
            <h3>摄入建议</h3>
            <ul>
              <li>一次一份资料，读一遍生成的页面，再决定下一份。</li>
              <li>长文会被拆成 3~8 个页面；资料太碎会浪费模型调用。</li>
              <li>已有页面会被「更新」而不是重复创建，Schema 决定写作风格。</li>
              <li>网页抓取对需要登录或 JS 渲染的站点无效，建议手动复制正文。</li>
            </ul>
          </div>
        )}

        <div className="raw-block">
          <div className="ingest-progress-head">
            <span className="pane-label">RAW · 原始资料</span>
            <span className="rail-count">{sources.length}</span>
          </div>
          {sources.length === 0 ? (
            <p className="rail-note">还没有原始资料。</p>
          ) : (
            <div className="raw-list">
              {sources.map((source) => (
                <div key={source.id} className="raw-item">
                  <button type="button" className="raw-main" onClick={() => viewSource(source)}>
                    <Upload size={12} />
                    <span className="raw-title">{source.title}</span>
                    <span className="raw-meta">{formatDateTime(source.createdAt)}</span>
                  </button>
                  <IconButton label="删除原始资料" onClick={() => removeSource(source)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.title} width={720}
        footer={<Button variant="ghost" onClick={() => setPreview(null)}>关闭</Button>}
      >
        {preview && <pre className="raw-preview">{preview.content.slice(0, 20000)}</pre>}
      </Modal>
    </div>
  )
}
