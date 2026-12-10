import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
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

  const logo = (draft.name || 'Atlas').slice(0, 1)

  return (
    <div className="settings-page admin-page">
      <div className="settings-scroll">
        <header className="settings-top">
          <button type="button" className="back-btn" onClick={() => navigate('#/')}>
            <ArrowLeft size={15} /> 返回
          </button>
          <div>
            <h1>系统管理</h1>
            <p>站点名称、首页文案、版权与备案信息。保存后立即生效。</p>
          </div>
        </header>

        <section className="settings-section">
          <div className="section-head">
            <div>
              <h2>基本信息</h2>
              <p>这些内容会出现在侧边栏、首页和浏览器标题里。</p>
            </div>
          </div>
          <div className="card settings-grid admin-grid">
            <Field label="站点名称">
              <Input
                value={draft.name}
                maxLength={40}
                onChange={(event) => update('name', event.target.value)}
                placeholder="Atlas"
              />
            </Field>
            <Field label="侧边栏副标题">
              <Input
                value={draft.tagline}
                maxLength={40}
                onChange={(event) => update('tagline', event.target.value)}
                placeholder="LLM WIKI"
              />
            </Field>
            <Field label="首页标题">
              <Input
                value={draft.homeTitle}
                maxLength={40}
                onChange={(event) => update('homeTitle', event.target.value)}
                placeholder="你的知识库"
              />
            </Field>
            <Field label="首页副标题">
              <Input
                value={draft.homeSubtitle}
                maxLength={120}
                onChange={(event) => update('homeSubtitle', event.target.value)}
                placeholder="把资料整理成按场景组织的 Wiki。"
              />
            </Field>
            <Field label="站点描述" className="field-full">
              <Textarea
                rows={3}
                maxLength={300}
                value={draft.description}
                onChange={(event) => update('description', event.target.value)}
                placeholder="会写入页面的 description 元信息。"
              />
            </Field>
          </div>
        </section>

        <section className="settings-section">
          <div className="section-head">
            <div>
              <h2>版权与备案</h2>
              <p>显示在侧边栏底部和首页左下角。留空则不显示。</p>
            </div>
          </div>
          <div className="card settings-grid admin-grid">
            <Field label="版权声明">
              <Input
                value={draft.copyright}
                maxLength={200}
                onChange={(event) => update('copyright', event.target.value)}
                placeholder="© 2026 Atlas"
              />
            </Field>
            <Field label="备案号">
              <Input
                value={draft.icp}
                maxLength={60}
                onChange={(event) => update('icp', event.target.value)}
                placeholder="京ICP备xxxxxxxx号"
              />
            </Field>
            <Field label="联系邮箱">
              <Input
                type="email"
                value={draft.contactEmail}
                maxLength={120}
                onChange={(event) => update('contactEmail', event.target.value)}
                placeholder="hello@example.com"
              />
            </Field>
          </div>
        </section>

        <section className="settings-section">
          <div className="section-head">
            <div>
              <h2>预览</h2>
              <p>只影响站点信息，不会改动现有的场景和 Wiki。</p>
            </div>
          </div>
          <div className="card admin-preview">
            <div className="admin-preview-brand">
              <span className="admin-preview-logo">{logo}</span>
              <div>
                <strong>{draft.name || 'Atlas'}</strong>
                <span>{draft.tagline || 'LLM WIKI'}</span>
              </div>
            </div>
            <div className="admin-preview-hero">
              <h3>{draft.homeTitle || '你的知识库'}</h3>
              <p>{draft.homeSubtitle || '把资料整理成按场景组织的 Wiki。'}</p>
            </div>
            <div className="admin-preview-footer">
              <span>{draft.copyright || '未设置版权声明'}</span>
              {draft.icp && <span>{draft.icp}</span>}
              {draft.contactEmail && <span>{draft.contactEmail}</span>}
            </div>
          </div>
        </section>
      </div>

      <div className="settings-savebar">
        <span>{dirty ? '有未保存的修改' : '当前信息已保存'}</span>
        <Button variant="primary" loading={saving} onClick={save} disabled={!dirty}>
          {saving ? '保存中…' : dirty ? '保存修改' : '已保存'}
        </Button>
      </div>
    </div>
  )
}
