import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Download,
  FileText,
  FileUp,
  ImagePlus,
  Images,
  Globe,
  Loader2,
  Play,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react'
import { api, errorMessage, streamSse } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Markdown } from '../components/Markdown'
import { useToast } from '../components/Toast'
import { Badge, Button, Field, IconButton, Input, Modal, Segmented, Select, Textarea } from '../components/ui'
import type { ExtractMeta, IngestState, RawSource, Space } from '../lib/types'
import { navigate, spacePath } from '../lib/router'
import { clientId, cn, formatDateTime } from '../lib/utils'

type SourceTab = 'file' | 'paste' | 'url'

type SourceMeta = ExtractMeta & {
  format: string
  name?: string
  size?: number
  truncated?: boolean
  warnings?: string[]
  archived?: boolean
}

type QueueItem = {
  id: string
  name: string
  size: number
  status: 'extracting' | 'ready' | 'error'
  format?: string
  title?: string
  text?: string
  token?: string
  meta?: ExtractMeta
  chars?: number
  error?: string
}

const ACCEPT =
  '.pdf,.docx,.pptx,.xlsx,.xlsm,.epub,.odt,.html,.htm,.xhtml,.md,.markdown,.txt,.text,.log,.csv,.tsv,.json,.ipynb,.org,.rst,.tex,.yaml,.yml,.xml'

function humanSize(bytes?: number): string {
  if (!bytes) return ''
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function IngestView({ space, defaultWikiId }: { space: Space; defaultWikiId?: string }) {
  const { data, refresh } = useApp()
  const { toast } = useToast()

  const [wikiId, setWikiId] = useState(defaultWikiId ?? space.wikis[0]?.id ?? '')
  const [tab, setTab] = useState<SourceTab>('file')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [sourceUrl, setSourceUrl] = useState<string | undefined>()
  const [sourceMeta, setSourceMeta] = useState<SourceMeta | null>(null)
  const [fileToken, setFileToken] = useState<string | undefined>()
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [showTablePreview, setShowTablePreview] = useState(false)
  const [extracting, setExtracting] = useState('')
  const [extractingRaw, setExtractingRaw] = useState('')
  const [fetching, setFetching] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [sources, setSources] = useState<RawSource[]>([])
  const [preview, setPreview] = useState<{ source: RawSource; content: string } | null>(null)
  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')
  const [showModel, setShowModel] = useState(false)
  const [state, setState] = useState<IngestState>({ running: false, stage: '', plan: null, pages: [] })
  const abortRef = useRef<AbortController | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const extractChain = useRef<Promise<void>>(Promise.resolve())

  const providers = data?.providers ?? []
  const formats = data?.formats ?? []
  const activeProvider = providers.find((p) => p.id === providerId)
  const effectiveProvider = activeProvider ?? providers.find((p) => p.id === data?.settings.defaultProviderId) ?? providers[0]
  const labelOf = (id?: string) => formats.find((f) => f.id === id)?.label ?? id ?? '文本'

  const readyQueue = queue.filter((item) => item.status === 'ready')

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

  const applyExtracted = (result: Awaited<ReturnType<typeof api.extractFile>>) => {
    setTitle(result.title)
    setText(result.text)
    setFileToken(result.token)
    setSourceUrl(undefined)
    setSourceMeta({
      format: result.format,
      name: result.name,
      size: result.size,
      pages: result.meta.pages,
      slides: result.meta.slides,
      sheets: result.meta.sheets,
      chapters: result.meta.chapters,
      encoding: result.meta.encoding,
      truncated: result.truncated,
      warnings: result.warnings,
    })
    setState({ running: false, stage: '', plan: null, pages: [] })
  }

  const extractToSource = async (file: File) => {
    if (extracting) return
    setExtracting(file.name)
    try {
      const result = await api.extractFile(file)
      applyExtracted(result)
      toast(`${file.name} 解析完成 · ${result.chars} 字符`, 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setExtracting('')
    }
  }

  const queueExtract = (file: File) => {
    const id = clientId()
    setQueue((prev) => [...prev, { id, name: file.name, size: file.size, status: 'extracting' }])
    // Parse queued files one at a time: big PDFs are memory hungry.
    extractChain.current = extractChain.current.then(async () => {
      try {
        const result = await api.extractFile(file)
        setQueue((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: 'ready',
                  format: result.format,
                  title: result.title,
                  text: result.text,
                  token: result.token,
                  meta: result.meta,
                  chars: result.chars,
                }
              : item,
          ),
        )
      } catch (err) {
        setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, status: 'error', error: errorMessage(err) } : item)))
      }
    })
  }

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!list.length) return
    const room = Math.max(0, 8 - queue.length)
    if (room === 0) {
      toast('队列已满，先处理或移除一些文件', 'error')
      return
    }
    const accepted = list.slice(0, room)
    if (list.length > room) toast(`一次最多排 8 份，已加入前 ${room} 份`, 'info')
    let hasCurrent = Boolean(text.trim())
    for (const file of accepted) {
      if (!hasCurrent) {
        hasCurrent = true
        void extractToSource(file)
      } else {
        queueExtract(file)
      }
    }
  }

  const loadQueueItem = (item: QueueItem) => {
    if (state.running || item.status !== 'ready') return
    if (text.trim() && !state.done && !window.confirm('用队列里的文件替换当前资料？当前未摄入的文字会丢失。')) return
    setTitle(item.title ?? '')
    setText(item.text ?? '')
    setFileToken(item.token)
    setSourceUrl(undefined)
    setSourceMeta({
      format: item.format ?? 'text',
      name: item.name,
      size: item.size,
      pages: item.meta?.pages,
      slides: item.meta?.slides,
      sheets: item.meta?.sheets,
      chapters: item.meta?.chapters,
      encoding: item.meta?.encoding,
    })
    setQueue((prev) => prev.filter((entry) => entry.id !== item.id))
    setState({ running: false, stage: '', plan: null, pages: [] })
  }

  const removeQueueItem = (id: string) => {
    setQueue((prev) => prev.filter((item) => item.id !== id))
  }

  const start = async () => {
    if (!wikiId) return
    if (!text.trim() || text.trim().length < 60) {
      toast('资料太短了，至少 60 个字符', 'error')
      return
    }
    const finalTitle = title.trim() || sourceMeta?.name || text.trim().split('\n')[0]?.slice(0, 80) || '未命名资料'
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
          url: sourceUrl,
          fileToken,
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
                  notes: (payload.notes as string[]) ?? [],
                },
              }))
              setFileToken(undefined)
              setSourceMeta((prev) => (prev ? { ...prev, archived: true } : prev))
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
      setTitle((prev) => prev || result.title)
      setSourceUrl(result.url)
      setFileToken(undefined)
      setSourceMeta({ format: 'html', name: result.url })
      setState({ running: false, stage: '', plan: null, pages: [] })
      toast(`已抓取 ${result.text.length} 字符`, 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setFetching(false)
    }
  }

  const viewSource = async (source: RawSource) => {
    try {
      const raw = await api.getRaw(space.id, wikiId, source.id)
      setPreview({ source, content: raw.content })
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const extractRawImages = async (source: RawSource) => {
    setExtractingRaw(source.id)
    try {
      const result = await api.extractRawImages(space.id, wikiId, source.id)
      await loadSources()
      toast(
        result.count > 0 ? `提取到 ${result.count} 张图片` : '这份资料里没有找到可用的图片',
        result.count > 0 ? 'success' : 'info',
      )
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setExtractingRaw('')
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

  const metaBits = [
    sourceMeta?.pages ? `${sourceMeta.pages} 页` : '',
    sourceMeta?.slides ? `${sourceMeta.slides} 页幻灯片` : '',
    sourceMeta?.sheets ? `${sourceMeta.sheets} 个工作表` : '',
    sourceMeta?.chapters ? `${sourceMeta.chapters} 章` : '',
    sourceMeta?.size ? humanSize(sourceMeta.size) : '',
    text ? `${text.length} 字符` : '',
  ].filter(Boolean)

  return (
    <div className="ingest">
      <div className="ingest-form">
        <div className="pane-head">
          <div>
            <h2>摄入资料</h2>
            <p>支持 PDF / Word / PPT / Excel / EPUB 等格式。模型先规划页面，再逐页写作，原始文件会归档可追溯。</p>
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
              { value: 'file', label: '上传文件' },
              { value: 'paste', label: '粘贴文本' },
              { value: 'url', label: '抓取网页' },
            ]}
          />

          {tab === 'file' && (
            <>
              <div
                className={cn('dropzone', dragOver && 'is-over', extracting && 'is-busy')}
                onClick={() => fileRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragOver(true)
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault()
                  setDragOver(false)
                  addFiles(event.dataTransfer.files)
                }}
              >
                {extracting ? <Loader2 size={24} className="spin" /> : <FileUp size={24} />}
                <strong>{extracting ? `正在解析 ${extracting}…` : '拖入文件，或点击选择'}</strong>
                <span className="dropzone-formats">
                  PDF · Word · PPT · Excel · EPUB · ODT · HTML · Markdown · TXT · CSV · JSON · Jupyter
                </span>
                <span className="dropzone-hint">单文件 ≤ 32MB · 可一次选多个排队 · 扫描版 PDF 暂不支持 OCR</span>
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  hidden
                  onChange={(event) => {
                    if (event.target.files) addFiles(event.target.files)
                    event.target.value = ''
                  }}
                />
              </div>

              {queue.length > 0 && (
                <div className="file-queue">
                  <div className="queue-head">
                    <span>文件队列</span>
                    <span className="rail-count">
                      {readyQueue.length}/{queue.length} 已就绪
                    </span>
                  </div>
                  {queue.map((item) => (
                    <div key={item.id} className={cn('queue-item', `is-${item.status}`)}>
                      <button
                        type="button"
                        className="queue-main"
                        disabled={item.status !== 'ready' || state.running}
                        onClick={() => loadQueueItem(item)}
                        title={item.status === 'ready' ? '载入这份文件' : item.error}
                      >
                        {item.status === 'extracting' ? (
                          <Loader2 size={13} className="spin" />
                        ) : item.status === 'error' ? (
                          <AlertTriangle size={13} />
                        ) : (
                          <FileText size={13} />
                        )}
                        <span className="queue-text">
                          <span className="queue-name">{item.name}</span>
                          <span className="queue-meta">
                            {item.status === 'extracting'
                              ? '解析中…'
                              : item.status === 'error'
                                ? item.error
                                : `${labelOf(item.format)} · ${item.chars ?? 0} 字符 · ${humanSize(item.size)}`}
                          </span>
                        </span>
                      </button>
                      <IconButton label="移除" onClick={() => removeQueueItem(item.id)}>
                        <X size={13} />
                      </IconButton>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'url' && (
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
          )}

          {(sourceMeta || text) && (
            <div className="source-meta-bar">
              <span className="source-format">{labelOf(sourceMeta?.format)}</span>
              {metaBits.map((bit) => (
                <span key={bit} className="source-bit">
                  {bit}
                </span>
              ))}
              {sourceMeta?.truncated && <Badge tone="accent">已截断</Badge>}
              {sourceMeta?.archived && <Badge tone="ok">原始文件已归档</Badge>}
              {fileToken && (
                <button type="button" className="source-detach" onClick={() => setFileToken(undefined)}>
                  <X size={11} /> 不关联原文件
                </button>
              )}
            </div>
          )}

          {sourceMeta?.warnings?.map((warning) => (
            <p key={warning} className="source-warn">
              <AlertTriangle size={12} /> {warning}
            </p>
          ))}

          <Field label="资料标题" hint="会成为 log.md 里的条目名，也作为页面来源标注。">
            <Input
              value={title}
              placeholder="例如：Karpathy 的 LLM Wiki 方法论"
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>

          <Field
            label={tab === 'file' ? '解析出的正文（可编辑）' : '正文'}
            hint={`${text.length} 字符${text.length > 24000 ? ' · 长文会自动分段分析' : ''}`}
          >
            <Textarea
              className="ingest-text"
              value={text}
              rows={12}
              placeholder={
                tab === 'file'
                  ? '选择或拖入文件后，这里会显示解析出的文字，可以直接修改…'
                  : '把文章、笔记、会议记录粘贴到这里…'
              }
              onChange={(event) => setText(event.target.value)}
            />
          </Field>

          {/^\s*\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/m.test(text) && (
            <div>
              <button type="button" className="link-btn" aria-expanded={showTablePreview} onClick={() => setShowTablePreview((value) => !value)}>
                {showTablePreview ? '收起表格预览' : '预览表格'}
              </button>
              {showTablePreview && <Markdown content={text} />}
            </div>
          )}

          <div className="ingest-row">
            <button type="button" className="link-btn" onClick={() => setShowModel((value) => !value)}>
              {showModel ? '使用默认模型' : '指定摄入模型'}
            </button>
            {readyQueue.length > 0 && (
              <span className="ingest-row-hint">队列里还有 {readyQueue.length} 份文件待摄入</span>
            )}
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
                disabled={!text.trim() || !wikiId || !providers.length || Boolean(extracting)}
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

            {state.done?.notes && state.done.notes.length > 0 && (
              <ul className="done-notes">
                {state.done.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}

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
                {readyQueue.length > 0 && (
                  <Button
                    size="sm"
                    variant="default"
                    className="queue-next"
                    onClick={() => loadQueueItem(readyQueue[0]!)}
                  >
                    继续下一份（还剩 {readyQueue.length} 份）
                  </Button>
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
              <li>长文会自动分段规划，覆盖全书而不是只读开头。</li>
              <li>原始文件保存在 raw/files/，可随时下载核对。</li>
              <li>扫描版 PDF 与图片暂不支持 OCR，建议先转文字。</li>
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
                    {source.format ? (
                      <span className="raw-format">{labelOf(source.format)}</span>
                    ) : (
                      <Upload size={12} />
                    )}
                    <span className="raw-title">{source.title}</span>
                    <span className="raw-meta">{formatDateTime(source.createdAt)}</span>
                  </button>
                  {source.imageCount ? (
                    <span className="raw-image-count" title="文档图片">
                      <Images size={10} /> {source.imageCount}
                    </span>
                  ) : source.file ? (
                    <IconButton
                      label="从原文件提取图片"
                      onClick={() => extractRawImages(source)}
                      disabled={Boolean(extractingRaw)}
                    >
                      {extractingRaw === source.id ? <Loader2 size={13} className="spin" /> : <ImagePlus size={13} />}
                    </IconButton>
                  ) : null}
                  {source.file && (
                    <a
                      className="raw-download"
                      href={api.rawFileUrl(space.id, wikiId, source.id)}
                      title="下载原始文件"
                      aria-label="下载原始文件"
                    >
                      <Download size={13} />
                    </a>
                  )}
                  <IconButton label="删除原始资料" onClick={() => removeSource(source)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        title={preview?.source.title}
        width={720}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPreview(null)}>关闭</Button>
            {preview?.source.file && (
              <a
                className="btn btn-default btn-md"
                href={api.rawFileUrl(space.id, wikiId, preview.source.id)}
              >
                <Download size={14} /> 下载原文件
              </a>
            )}
          </>
        }
      >
        {preview && <pre className="raw-preview">{preview.content.slice(0, 20000)}</pre>}
      </Modal>
    </div>
  )
}
