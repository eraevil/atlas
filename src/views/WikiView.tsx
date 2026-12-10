import { useEffect, useMemo, useState } from 'react'
import {
  ChevronLeft,
  FilePlus2,
  FileText,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { Markdown } from '../components/Markdown'
import { ImageGallery } from '../components/ImageGallery'
import { useToast } from '../components/Toast'
import { Badge, Button, EmptyState, Field, IconButton, Input, Modal, Segmented, Select, Textarea } from '../components/ui'
import type { ChatImage, PageSummary, PageType, Space, WikiMeta, WikiPage } from '../lib/types'
import { cn, formatDate, PAGE_TYPES, TYPE_COLOR, TYPE_LABEL } from '../lib/utils'
import { useApp } from '../lib/app-context'

type Draft = { title: string; summary: string; type: PageType; tagsInput: string; body: string }

function toDraft(page: WikiPage): Draft {
  return {
    title: page.meta.title,
    summary: page.meta.summary,
    type: page.meta.type,
    tagsInput: page.meta.tags.join(', '),
    body: page.body,
  }
}

export function WikiView({
  space,
  wikiId,
  slug,
  onNavigate,
}: {
  space: Space
  wikiId?: string
  slug?: string
  onNavigate: (wikiId: string, slug?: string) => void
}) {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [wiki, setWiki] = useState<WikiMeta | null>(null)
  const [index, setIndex] = useState('')
  const [pages, setPages] = useState<PageSummary[]>([])
  const [page, setPage] = useState<WikiPage | null>(null)
  const [backlinks, setBacklinks] = useState<{ slug: string; title: string }[]>([])
  const [images, setImages] = useState<ChatImage[]>([])
  const [loading, setLoading] = useState(true)
  const [mode, setMode] = useState<'preview' | 'edit'>('preview')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<PageType>('concept')
  const [newTags, setNewTags] = useState('')
  const [creating, setCreating] = useState(false)
  const [showList, setShowList] = useState(true)
  const [menuOpen, setMenuOpen] = useState(false)

  const currentWiki = space.wikis.find((w) => w.id === wikiId) ?? space.wikis[0]
  const activeWikiId = currentWiki?.id

  useEffect(() => {
    if (!activeWikiId) return
    let alive = true
    setLoading(true)
    ;(async () => {
      try {
        const [wikiRes, pagesRes] = await Promise.all([
          api.getWiki(space.id, activeWikiId),
          api.listPages(space.id, activeWikiId),
        ])
        if (!alive) return
        setWiki(wikiRes.wiki)
        setIndex(wikiRes.index)
        setPages(pagesRes.pages)
        if (slug) {
          const pageRes = await api.getPage(space.id, activeWikiId, slug)
          if (!alive) return
          setPage(pageRes.page)
          setBacklinks(pageRes.backlinks)
          setImages(pageRes.images ?? [])
          setDraft(toDraft(pageRes.page))
          setMode('preview')
        } else {
          setPage(null)
          setDraft(null)
          setImages([])
        }
      } catch (err) {
        if (alive) toast(errorMessage(err), 'error')
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [space.id, activeWikiId, slug, toast])

  const dirty = useMemo(() => {
    if (!page || !draft || mode !== 'edit') return false
    const original = toDraft(page)
    return JSON.stringify(original) !== JSON.stringify(draft)
  }, [page, draft, mode])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return pages
    return pages.filter((p) =>
      [p.title, p.summary, p.tags.join(' '), TYPE_LABEL[p.type]].join(' ').toLowerCase().includes(needle),
    )
  }, [pages, query])

  const refreshList = async () => {
    if (!activeWikiId) return
    const [pagesRes, wikiRes] = await Promise.all([api.listPages(space.id, activeWikiId), api.getWiki(space.id, activeWikiId)])
    setPages(pagesRes.pages)
    setIndex(wikiRes.index)
    setWiki(wikiRes.wiki)
  }

  const go = (nextWikiId: string, nextSlug?: string) => {
    if (dirty && !window.confirm('当前页面还有未保存的修改，确定离开？')) return
    setDraft(null)
    setMode('preview')
    onNavigate(nextWikiId, nextSlug)
    setShowList(false)
  }

  const save = async () => {
    if (!activeWikiId || !page || !draft) return
    setSaving(true)
    try {
      const tags = draft.tagsInput
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 20)
      const { page: saved } = await api.updatePage(space.id, activeWikiId, page.slug, {
        title: draft.title,
        summary: draft.summary,
        type: draft.type,
        tags,
        body: draft.body,
      })
      setPage(saved)
      setDraft(toDraft(saved))
      setMode('preview')
      await refreshList()
      refresh().catch(() => {})
      toast('页面已保存，索引已更新', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const removePage = async () => {
    if (!activeWikiId || !page) return
    if (!window.confirm(`删除页面「${page.meta.title}」？此操作不可撤销。`)) return
    try {
      await api.deletePage(space.id, activeWikiId, page.slug)
      toast('页面已删除', 'success')
      await refreshList()
      refresh().catch(() => {})
      onNavigate(activeWikiId)
      setPage(null)
      setDraft(null)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const createPage = async () => {
    if (!activeWikiId || !newTitle.trim()) return
    setCreating(true)
    try {
      const tags = newTags
        .split(/[,，]/)
        .map((t) => t.trim())
        .filter(Boolean)
      const { page: created } = await api.createPage(space.id, activeWikiId, { title: newTitle.trim(), type: newType, tags })
      setNewOpen(false)
      setNewTitle('')
      setNewTags('')
      await refreshList()
      refresh().catch(() => {})
      onNavigate(activeWikiId, created.slug)
      toast('页面已创建', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setCreating(false)
    }
  }

  const reindex = async () => {
    if (!activeWikiId) return
    try {
      await api.reindex(space.id, activeWikiId)
      await refreshList()
      toast('索引已重建', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const resolveWikiLink = (ref: string): string | null => {
    const needle = ref.trim().toLowerCase()
    const hit = pages.find((p) => p.slug.toLowerCase() === needle) ?? pages.find((p) => p.title.toLowerCase() === needle)
    return hit?.slug ?? null
  }

  if (!currentWiki) {
    return (
      <div className="wiki-empty-scene">
        <EmptyState
          icon={<FileText size={22} />}
          title="这个场景还没有 Wiki"
          hint="去「设置」里新建一个 Wiki，然后再摄入资料。"
          action={<Button onClick={() => (window.location.hash = `#/space/${space.id}/settings`)}>去新建</Button>}
        />
      </div>
    )
  }

  return (
    <div className="wiki">
      <aside className={cn('page-side', showList && 'is-open')}>
        {space.wikis.length > 1 && (
          <div className="wiki-switch">
            {space.wikis.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cn('wiki-chip', item.id === activeWikiId && 'is-active')}
                onClick={() => go(item.id)}
                style={item.id === activeWikiId ? { borderColor: item.color, color: item.color } : undefined}
              >
                <span className="mount-dot" style={{ background: item.color }} />
                {item.name}
              </button>
            ))}
          </div>
        )}

        <div className="page-search">
          <Search size={14} />
          <input
            value={query}
            placeholder="筛选页面…"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        <div className="page-list">
          {filtered.map((item) => (
            <button
              key={item.slug}
              type="button"
              className={cn('page-item', item.slug === slug && 'is-active')}
              onClick={() => go(currentWiki.id, item.slug)}
            >
              <span className="page-type-dot" style={{ background: TYPE_COLOR[item.type] }} />
              <span className="page-item-body">
                <span className="page-item-title">{item.title}</span>
                {item.summary && <span className="page-item-summary">{item.summary}</span>}
                <span className="page-item-meta">
                  {TYPE_LABEL[item.type]} · {item.chars} 字 · {formatDate(item.updated)}
                </span>
              </span>
            </button>
          ))}
          {!filtered.length && (
            <p className="page-list-empty">{query ? '没有匹配的页面' : '还没有页面，去「摄入」导入第一份资料吧。'}</p>
          )}
        </div>

        <button type="button" className="new-page-btn" onClick={() => setNewOpen(true)}>
          <Plus size={14} />
          新建页面
        </button>
      </aside>

      <section className="page-pane">
        {loading ? (
          <div className="pane-loading">
            <Loader2 size={18} className="spin" /> 加载 Wiki…
          </div>
        ) : page ? (
          <>
            <header className="page-head">
              <div className="page-head-top">
                <button type="button" className="back-btn" onClick={() => (setShowList(true), onNavigate(currentWiki.id))}>
                  <ChevronLeft size={15} /> Wiki
                </button>
                <div className="page-head-actions">
                  <Segmented
                    size="sm"
                    value={mode}
                    onChange={(value) => {
                      if (value === 'edit' && page) setDraft(toDraft(page))
                      setMode(value)
                    }}
                    options={[
                      { value: 'preview', label: '预览' },
                      { value: 'edit', label: '编辑' },
                    ]}
                  />
                  {mode === 'edit' && (
                    <Button size="sm" variant="primary" loading={saving} onClick={save} icon={<Save size={13} />} disabled={!dirty}>
                      保存
                    </Button>
                  )}
                  <div className="menu-wrap">
                    <IconButton label="更多操作" onClick={() => setMenuOpen((v) => !v)}>
                      <Settings2 size={15} />
                    </IconButton>
                    {menuOpen && (
                      <div className="menu" onMouseLeave={() => setMenuOpen(false)}>
                        <button type="button" onClick={() => (setMenuOpen(false), reindex())}>
                          <RefreshCw size={13} /> 重建索引
                        </button>
                        <button type="button" className="menu-danger" onClick={() => (setMenuOpen(false), removePage())}>
                          <Trash2 size={13} /> 删除页面
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {mode === 'edit' && draft ? (
                <div className="page-meta-form">
                  <Field label="标题">
                    <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
                  </Field>
                  <div className="page-meta-row">
                    <Field label="类型">
                      <Select value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as PageType })}>
                        {PAGE_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {TYPE_LABEL[type]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="标签" hint="用逗号分隔">
                      <Input value={draft.tagsInput} onChange={(event) => setDraft({ ...draft, tagsInput: event.target.value })} />
                    </Field>
                  </div>
                  <Field label="一句话摘要" hint="会进入 index.md，模型靠它导航。">
                    <Input
                      value={draft.summary}
                      maxLength={300}
                      onChange={(event) => setDraft({ ...draft, summary: event.target.value })}
                    />
                  </Field>
                </div>
              ) : (
                <div className="page-title-block">
                  <div className="page-title-line">
                    <h1>{page.meta.title}</h1>
                    <Badge tone="muted">{TYPE_LABEL[page.meta.type]}</Badge>
                  </div>
                  <p className="page-summary">{page.meta.summary || '没有摘要'}</p>
                  <div className="page-tags">
                    {page.meta.tags.map((tag) => (
                      <span key={tag} className="tag">
                        #{tag}
                      </span>
                    ))}
                    <span className="page-updated">更新于 {formatDate(page.meta.updated)}</span>
                  </div>
                </div>
              )}
            </header>

            <div className={cn('page-body', mode === 'edit' && 'is-editing')}>
              {mode === 'edit' && draft ? (
                <textarea
                  className="body-editor"
                  value={draft.body}
                  spellCheck={false}
                  onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
                      event.preventDefault()
                      if (dirty) save()
                    }
                  }}
                />
              ) : (
                <>
                  <Markdown
                    content={page.body}
                    resolveWikiLink={resolveWikiLink}
                    onWikiLink={(next) => go(currentWiki.id, next)}
                  />
                  {backlinks.length > 0 && (
                    <div className="backlinks">
                      <div className="backlinks-title">
                        <Link2 size={13} /> 反向链接
                      </div>
                      <div className="backlink-list">
                        {backlinks.map((link) => (
                          <button key={link.slug} type="button" onClick={() => go(currentWiki.id, link.slug)}>
                            {link.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {images.length > 0 && (
                    <div className="page-images">
                      <div className="backlinks-title">
                        <Link2 size={13} /> 来源图片（{images.length}）
                      </div>
                      <ImageGallery images={images} />
                    </div>
                  )}
                  <div className="page-foot-meta">
                    <span>slug: {page.slug}</span>
                    <span>{page.body.length} 字符</span>
                    <span>{page.meta.sources.length} 份原始资料</span>
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="wiki-home">
            <header className="wiki-home-head">
              <div>
                <span className="wiki-home-eyebrow" style={{ color: currentWiki.color }}>
                  WIKI · {currentWiki.pageCount} 页
                </span>
                <h1>{currentWiki.name}</h1>
                <p>{currentWiki.description || '还没有描述'}</p>
              </div>
              <div className="wiki-home-actions">
                <Button size="sm" icon={<FilePlus2 size={14} />} onClick={() => setNewOpen(true)}>
                  新建页面
                </Button>
                <Button size="sm" icon={<RefreshCw size={14} />} onClick={reindex}>
                  重建索引
                </Button>
              </div>
            </header>

            {pages.length === 0 ? (
              <EmptyState
                icon={<FileText size={22} />}
                title="这个 Wiki 还是空的"
                hint="去「摄入」粘贴一篇文章、上传 Markdown，或抓取一个网页。模型会自动拆页、互链、建索引。"
                action={<Button variant="primary" onClick={() => (window.location.hash = `#/space/${space.id}/ingest`)}>去摄入资料</Button>}
              />
            ) : (
              <div className="wiki-home-grid">
                <div className="wiki-index">
                  <div className="pane-label">INDEX.MD</div>
                  <Markdown content={index} resolveWikiLink={resolveWikiLink} onWikiLink={(next) => go(currentWiki.id, next)} />
                </div>
                <aside className="wiki-side">
                  <div className="wiki-side-card">
                    <span className="pane-label">最近更新</span>
                    {pages.slice(0, 6).map((item) => (
                      <button key={item.slug} type="button" className="recent-item" onClick={() => go(currentWiki.id, item.slug)}>
                        <span className="page-type-dot" style={{ background: TYPE_COLOR[item.type] }} />
                        <span>{item.title}</span>
                        <span className="recent-date">{formatDate(item.updated)}</span>
                      </button>
                    ))}
                  </div>
                  <details className="schema-card">
                    <summary>SCHEMA · 写作规范</summary>
                    <pre>{wiki?.schema}</pre>
                    <Button size="sm" variant="ghost" onClick={() => (window.location.hash = `#/space/${space.id}/settings`)}>
                      在场景设置里编辑
                    </Button>
                  </details>
                  <div className="wiki-side-card">
                    <span className="pane-label">位置</span>
                    <code className="path-code">
                      {data?.app.dataDir}/spaces/{space.id}/wikis/{currentWiki.id}
                    </code>
                  </div>
                </aside>
              </div>
            )}
          </div>
        )}
      </section>

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="新建页面"
        subtitle={`创建在「${currentWiki.name}」下`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>取消</Button>
            <Button variant="primary" loading={creating} onClick={createPage} disabled={!newTitle.trim()}>创建</Button>
          </>
        }
      >
        <div className="stack">
          <Field label="标题">
            <Input
              autoFocus
              value={newTitle}
              placeholder="例如：RAG 与 LLM Wiki 的区别"
              onChange={(event) => setNewTitle(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && createPage()}
            />
          </Field>
          <div className="page-meta-row">
            <Field label="类型">
              <Select value={newType} onChange={(event) => setNewType(event.target.value as PageType)}>
                {PAGE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {TYPE_LABEL[type]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="标签" hint="用逗号分隔">
              <Input value={newTags} placeholder="方法论, RAG" onChange={(event) => setNewTags(event.target.value)} />
            </Field>
          </div>
          <p className="form-hint">创建后从空白页开始写；也可以直接在「摄入」里让模型代写。</p>
        </div>
      </Modal>
    </div>
  )
}
