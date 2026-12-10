import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, Eye } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate } from '../lib/router'
import { useToast } from '../components/Toast'
import { Button, Field, Input, Textarea } from '../components/ui'
import type { SiteConfig } from '../lib/types'

export function AdminView() {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [draft, setDraft] = useState<SiteConfig | null>(data?.site ?? null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (data?.site) setDraft(data.site)
  }, [data?.site])

  const dirty = useMemo(
    () => Boolean(draft && data?.site) && JSON.stringify(draft) !== JSON.stringify(data?.site),
    [draft, data?.site],
  )

  if (!data || !draft) return null

  const update = <K extends keyof SiteConfig>(key: K, value: SiteConfig[K]) => {
    setDraft({ ...draft, [key]: value })
  }

  const save = async () => {
    setSaving(true)
    try {
      await api.updateSite(draft)
      await refresh()
      toast('网站信息已保存', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const previewTitle = draft.homeTitle.trim() || '知识不是收藏，是生长。'
  const previewTitleLines = previewTitle
    .split(/[，,]/)
    .map((part, index, all) => (index < all.length - 1 ? `${part}，` : part))
    .filter(Boolean)

  return (
    <div className="admin-page">
      <form className="admin-container" onSubmit={(event) => {
        event.preventDefault()
        if (dirty && !saving) void save()
      }}>
        <header className="admin-header">
          <button type="button" className="admin-back" onClick={() => navigate('#/')}>
            <ArrowLeft size={16} aria-hidden="true" /> 首页
          </button>
          <h1>系统管理</h1>
          <p>管理站点名称、首页内容和公开信息。</p>
        </header>

        <div className="admin-layout">
          <div className="admin-form-sections">
            <section className="admin-card" aria-labelledby="admin-basics">
              <header className="admin-section-header">
                <h2 id="admin-basics">基本信息</h2>
                <p>显示在侧边栏、首页和浏览器标签页。</p>
              </header>
              <div className="admin-grid">
                <Field label="站点名称">
                  <Input value={draft.name} maxLength={40} onChange={(event) => update('name', event.target.value)} placeholder="Atlas" />
                </Field>
                <Field label="侧边栏副标题">
                  <Input value={draft.tagline} maxLength={40} onChange={(event) => update('tagline', event.target.value)} placeholder="LLM WIKI" />
                </Field>
                <Field label="首页标题">
                  <Input value={draft.homeTitle} maxLength={40} onChange={(event) => update('homeTitle', event.target.value)} placeholder="知识不是收藏，是生长。" />
                </Field>
                <Field label="首页副标题">
                  <Input value={draft.homeSubtitle} maxLength={120} onChange={(event) => update('homeSubtitle', event.target.value)} placeholder="把资料整理成按场景组织的 Wiki，让每一次回答都有出处。" />
                </Field>
                <Field label="站点描述" className="field-full">
                  <Textarea rows={2} maxLength={300} value={draft.description} onChange={(event) => update('description', event.target.value)} placeholder="用于页面描述元信息" />
                </Field>
              </div>
            </section>

            <section className="admin-card" aria-labelledby="admin-legal">
              <header className="admin-section-header">
                <h2 id="admin-legal">版权与备案</h2>
                <p>这些字段可留空。</p>
              </header>
              <div className="admin-grid">
                <Field label="版权声明">
                  <Input value={draft.copyright} maxLength={200} onChange={(event) => update('copyright', event.target.value)} />
                </Field>
                <Field label="备案号">
                  <Input value={draft.icp} maxLength={60} onChange={(event) => update('icp', event.target.value)} />
                </Field>
                <Field label="联系邮箱" className="field-full">
                  <Input type="email" value={draft.contactEmail} maxLength={120} onChange={(event) => update('contactEmail', event.target.value)} />
                </Field>
              </div>
            </section>
          </div>

          <aside className="admin-card admin-side" aria-labelledby="admin-preview">
            <header className="admin-preview-header">
              <Eye size={17} aria-hidden="true" />
              <h2 id="admin-preview">首页预览</h2>
            </header>
            <div className="admin-preview-window">
              <div className="admin-preview-brand">
                <img src="/atlas.svg" alt="" width={36} height={36} />
                <div>
                  <strong>{draft.name.trim() || 'Atlas'}</strong>
                  <span>{draft.tagline.trim() || 'LLM WIKI'}</span>
                </div>
              </div>
              <div className="admin-preview-hero">
                <h3>
                  {previewTitleLines.map((line, index) => (
                    <span key={`${line}-${index}`}>{line}</span>
                  ))}
                </h3>
                <p>{draft.homeSubtitle.trim() || '把资料整理成按场景组织的 Wiki，让每一次回答都有出处。'}</p>
              </div>
              {(draft.copyright.trim() || draft.icp.trim() || draft.contactEmail.trim()) && (
                <div className="admin-preview-footer">
                  {draft.copyright.trim() && <span>{draft.copyright.trim()}</span>}
                  {draft.icp.trim() && <span>{draft.icp.trim()}</span>}
                  {draft.contactEmail.trim() && <span>{draft.contactEmail.trim()}</span>}
                </div>
              )}
            </div>
          </aside>
        </div>

        <footer className="admin-savebar">
          <div className="admin-save-inner">
            <span role="status" className={dirty ? 'admin-save-status is-dirty' : 'admin-save-status'}>
              {!dirty && <Check size={16} aria-hidden="true" />}
              {saving ? '正在保存…' : dirty ? '有未保存的修改' : '修改已保存'}
            </span>
            <Button type="submit" variant="primary" loading={saving} disabled={!dirty}>保存修改</Button>
          </div>
        </footer>
      </form>
    </div>
  )
}
