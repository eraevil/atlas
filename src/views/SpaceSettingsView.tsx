import { useEffect, useState } from 'react'
import { AlertTriangle, BookOpen, Pencil, Plus, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate } from '../lib/router'
import { useToast } from '../components/Toast'
import { Badge, Button, Field, IconButton, Input, Modal, Textarea } from '../components/ui'
import type { Space, WikiMeta } from '../lib/types'
import { cn } from '../lib/utils'

const COLORS = ['#e2b45c', '#7aa2f7', '#8fce9a', '#c792ea', '#f28fad', '#7dcfff']

export function SpaceSettingsView({ space }: { space: Space }) {
  const { refresh, data } = useApp()
  const { toast } = useToast()
  const [name, setName] = useState(space.name)
  const [description, setDescription] = useState(space.description)
  const [color, setColor] = useState(space.color)
  const [savingSpace, setSavingSpace] = useState(false)

  const [wikiModal, setWikiModal] = useState<{ mode: 'create' | 'edit'; wiki?: WikiMeta } | null>(null)
  const [deleteSpaceOpen, setDeleteSpaceOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const saveSpace = async () => {
    if (!name.trim()) {
      toast('场景名称不能为空', 'error')
      return
    }
    setSavingSpace(true)
    try {
      await api.updateSpace(space.id, { name: name.trim(), description: description.trim(), color })
      await refresh()
      toast('场景已更新', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSavingSpace(false)
    }
  }

  const removeWiki = async (wiki: WikiMeta) => {
    if (!window.confirm(`删除 Wiki「${wiki.name}」？里面的页面会一起删除。`)) return
    try {
      await api.deleteWiki(space.id, wiki.id)
      await refresh()
      toast('Wiki 已删除', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const removeSpace = async () => {
    setDeleting(true)
    try {
      await api.deleteSpace(space.id)
      await refresh()
      toast('场景已删除', 'success')
      setDeleteSpaceOpen(false)
      navigate('#/')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-settings">
      <section className="settings-section">
        <div className="section-head">
          <div>
            <h2>场景信息</h2>
            <p>场景是最高一层隔离，用于区分不同的使用情境。</p>
          </div>
        </div>
        <div className="card form-card">
          <Field label="名称">
            <Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="描述" hint="会出现在对话页顶部，也会进入挂载上下文。">
            <Textarea value={description} rows={2} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
          </Field>
          <Field label="颜色">
            <div className="color-row">
              {COLORS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={cn('color-swatch', item === color && 'is-active')}
                  style={{ background: item }}
                  onClick={() => setColor(item)}
                  aria-label={item}
                />
              ))}
            </div>
          </Field>
          <div className="form-actions">
            <Button variant="primary" loading={savingSpace} onClick={saveSpace}>
              保存
            </Button>
            <code className="path-code">
              {data?.app.dataDir}/spaces/{space.id}
            </code>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="section-head">
          <div>
            <h2>Wiki（{space.wikis.length}）</h2>
            <p>一个场景可以放多个 Wiki，每个 Wiki 有独立的页面、Schema 和摄入记录，可单独挂载。</p>
          </div>
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setWikiModal({ mode: 'create' })}>
            新建 Wiki
          </Button>
        </div>
        <div className="wiki-card-grid">
          {space.wikis.map((wiki) => (
            <div key={wiki.id} className="wiki-card">
              <div className="wiki-card-top">
                <span className="wiki-card-mark" style={{ background: wiki.color }}>
                  <BookOpen size={14} />
                </span>
                <div className="wiki-card-title">
                  <strong>{wiki.name}</strong>
                  <span id={`wiki-${wiki.id}`}>{wiki.id}</span>
                </div>
                <Badge tone="muted">{wiki.pageCount} 页</Badge>
              </div>
              <p className="wiki-card-desc">{wiki.description || '还没有描述'}</p>
              <div className="wiki-card-foot">
                <span className="wiki-card-schema">Schema {wiki.schema.length} 字符</span>
                <div className="wiki-card-actions">
                  <IconButton label="编辑 Wiki" onClick={() => setWikiModal({ mode: 'edit', wiki })}>
                    <Pencil size={14} />
                  </IconButton>
                  <IconButton label="删除 Wiki" onClick={() => removeWiki(wiki)}>
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="settings-section danger-section">
        <div className="section-head">
          <div>
            <h2>危险操作</h2>
            <p>删除场景会连同下所有 Wiki、页面、原始资料一起删除，且无法撤销。</p>
          </div>
          <Button variant="danger" size="sm" icon={<Trash2 size={14} />} onClick={() => setDeleteSpaceOpen(true)}>
            删除场景
          </Button>
        </div>
      </section>

      <WikiModal
        space={space}
        state={wikiModal}
        onClose={() => setWikiModal(null)}
        onSaved={async () => {
          setWikiModal(null)
          await refresh()
        }}
      />

      <Modal
        open={deleteSpaceOpen}
        onClose={() => setDeleteSpaceOpen(false)}
        title="删除整个场景？"
        subtitle={`「${space.name}」下 ${space.pageCount} 个页面会被永久删除。`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteSpaceOpen(false)}>取消</Button>
            <Button variant="danger" loading={deleting} onClick={removeSpace}>
              永久删除
            </Button>
          </>
        }
      >
        <div className="warn-block">
          <AlertTriangle size={15} />
          <div>
            <strong>建议先备份 data/ 目录</strong>
            <p>如果只是想换名字，用上面的「场景信息」改就行。</p>
          </div>
        </div>
      </Modal>
    </div>
  )
}

function WikiModal({
  space,
  state,
  onClose,
  onSaved,
}: {
  space: Space
  state: { mode: 'create' | 'edit'; wiki?: WikiMeta } | null
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(COLORS[0]!)
  const [schema, setSchema] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!state) return
    setName(state.wiki?.name ?? '')
    setDescription(state.wiki?.description ?? '')
    setColor(state.wiki?.color ?? COLORS[space.wikis.length % COLORS.length]!)
    setSchema(state.wiki?.schema ?? '')
  }, [state, space.wikis.length])

  const save = async () => {
    if (!name.trim()) {
      toast('Wiki 名称不能为空', 'error')
      return
    }
    setSaving(true)
    try {
      if (state?.mode === 'edit' && state.wiki) {
        await api.updateWiki(space.id, state.wiki.id, { name: name.trim(), description: description.trim(), color, schema })
      } else {
        await api.createWiki(space.id, { name: name.trim(), description: description.trim(), color, schema })
      }
      toast(state?.mode === 'edit' ? 'Wiki 已更新' : 'Wiki 已创建', 'success')
      await onSaved()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={Boolean(state)}
      onClose={onClose}
      title={state?.mode === 'edit' ? '编辑 Wiki' : '新建 Wiki'}
      subtitle="Schema 会随每次摄入交给模型，定义这个 Wiki 的写作纪律。"
      width={680}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} onClick={save}>保存</Button>
        </>
      }
    >
      <div className="stack">
        <Field label="名称">
          <Input value={name} maxLength={60} placeholder="例如：竞品情报" onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="描述">
          <Input value={description} maxLength={300} placeholder="这个 Wiki 收录什么？" onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <Field label="颜色">
          <div className="color-row">
            {COLORS.map((item) => (
              <button
                key={item}
                type="button"
                className={cn('color-swatch', item === color && 'is-active')}
                style={{ background: item }}
                onClick={() => setColor(item)}
                aria-label={item}
              />
            ))}
          </div>
        </Field>
        <Field label="Schema（写作规范）" hint="留空会使用内置默认规范。">
          <Textarea
            className="schema-input"
            value={schema}
            rows={12}
            placeholder="这个 Wiki 的定位、页面约定、摄入流程…"
            onChange={(event) => setSchema(event.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}
