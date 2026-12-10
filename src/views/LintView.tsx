import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Activity, AlertTriangle, ArrowUpRight, CheckCircle2, Info, Loader2, RefreshCw } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useToast } from '../components/Toast'
import { Badge, Button, EmptyState, Select } from '../components/ui'
import type { LintReport, Space } from '../lib/types'
import { navigate, spacePath } from '../lib/router'
import { cn, formatDateTime } from '../lib/utils'

export function LintView({ space, defaultWikiId }: { space: Space; defaultWikiId?: string }) {
  const { toast } = useToast()
  const [wikiId, setWikiId] = useState(defaultWikiId ?? space.wikis[0]?.id ?? '')
  const [report, setReport] = useState<LintReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [checkedAt, setCheckedAt] = useState('')

  const run = useCallback(
    async (id: string) => {
      if (!id) return
      setLoading(true)
      try {
        setReport(await api.lint(space.id, id))
        setCheckedAt(new Date().toISOString())
      } catch (err) {
        toast(errorMessage(err), 'error')
      } finally {
        setLoading(false)
      }
    },
    [space.id, toast],
  )

  useEffect(() => {
    run(wikiId)
  }, [run, wikiId])

  const reindex = async () => {
    try {
      await api.reindex(space.id, wikiId)
      toast('索引已重建', 'success')
      await run(wikiId)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const issues = report?.issues ?? []
  const errors = issues.filter((issue) => issue.level === 'error')
  const warns = issues.filter((issue) => issue.level === 'warn')
  const infos = issues.filter((issue) => issue.level === 'info')

  return (
    <div className="lint">
      <header className="pane-head lint-head">
        <div>
          <h2>Wiki 体检</h2>
          <p>断链、孤儿页面、重复标题、索引漂移——这些记账工作交给检查器。</p>
        </div>
        <div className="lint-actions">
          <Select value={wikiId} onChange={(event) => setWikiId(event.target.value)}>
            {space.wikis.map((wiki) => (
              <option key={wiki.id} value={wiki.id}>
                {wiki.name}
              </option>
            ))}
          </Select>
          <Button size="sm" icon={<RefreshCw size={13} />} onClick={() => run(wikiId)} loading={loading}>
            重新扫描
          </Button>
          <Button size="sm" variant="ghost" onClick={reindex}>
            重建索引
          </Button>
        </div>
      </header>

      {report && (
        <div className="lint-stats">
          <div className="stat">
            <span className="stat-value">{report.stats.pages}</span>
            <span className="stat-label">页面</span>
          </div>
          <div className="stat">
            <span className="stat-value">{report.stats.links}</span>
            <span className="stat-label">双链</span>
          </div>
          <div className={cn('stat', report.stats.broken > 0 && 'is-bad')}>
            <span className="stat-value">{report.stats.broken}</span>
            <span className="stat-label">断链</span>
          </div>
          <div className={cn('stat', report.stats.orphans > 0 && 'is-warn')}>
            <span className="stat-value">{report.stats.orphans}</span>
            <span className="stat-label">孤儿页</span>
          </div>
          <div className="stat">
            <span className="stat-value">{(report.stats.chars / 1000).toFixed(1)}k</span>
            <span className="stat-label">字符</span>
          </div>
        </div>
      )}

      {loading && !report ? (
        <div className="pane-loading">
          <Loader2 size={16} className="spin" /> 扫描中…
        </div>
      ) : issues.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={22} />}
          title={report ? '没有发现问题' : '还没有扫描结果'}
          hint={report ? `这个 Wiki 有 ${report.stats.pages} 个页面，结构是健康的。` : undefined}
        />
      ) : (
        <div className="issue-groups">
          <IssueGroup title="错误" tone="error" icon={<AlertTriangle size={14} />} issues={errors} spaceId={space.id} wikiId={wikiId} />
          <IssueGroup title="警告" tone="warn" icon={<Activity size={14} />} issues={warns} spaceId={space.id} wikiId={wikiId} />
          <IssueGroup title="提示" tone="info" icon={<Info size={14} />} issues={infos} spaceId={space.id} wikiId={wikiId} />
        </div>
      )}

      {report && (
        <p className="lint-foot">
          上次检查 {formatDateTime(checkedAt)} · 检查规则：摘要缺失、内容过短、断链、孤儿页、重复标题、索引漂移、原始资料缺失
        </p>
      )}
    </div>
  )
}

function IssueGroup({
  title,
  tone,
  icon,
  issues,
  spaceId,
  wikiId,
}: {
  title: string
  tone: 'error' | 'warn' | 'info'
  icon: ReactNode
  issues: { id: string; message: string; hint?: string; slug?: string }[]
  spaceId: string
  wikiId: string
}) {
  if (!issues.length) return null
  return (
    <section className={cn('issue-group', `is-${tone}`)}>
      <div className="issue-group-head">
        {icon}
        <span>{title}</span>
        <Badge tone={tone === 'error' ? 'danger' : tone === 'warn' ? 'accent' : 'muted'}>{issues.length}</Badge>
      </div>
      <div className="issue-list">
        {issues.map((issue) => (
          <div key={issue.id} className="issue">
            <div className="issue-main">
              <span className="issue-message">{issue.message}</span>
              {issue.hint && <span className="issue-hint">{issue.hint}</span>}
            </div>
            {issue.slug && (
              <button
                type="button"
                className="issue-link"
                onClick={() => navigate(spacePath(spaceId, 'wiki', wikiId, issue.slug))}
              >
                打开 <ArrowUpRight size={12} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
