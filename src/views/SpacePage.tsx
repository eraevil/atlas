import { Activity, BookOpen, MessageSquare, SlidersHorizontal, Upload } from 'lucide-react'
import type { Route, SpaceTab } from '../lib/router'
import { navigate, spacePath } from '../lib/router'
import type { Space } from '../lib/types'
import { cn } from '../lib/utils'
import { ChatView } from './ChatView'
import { IngestView } from './IngestView'
import { LintView } from './LintView'
import { SpaceSettingsView } from './SpaceSettingsView'
import { WikiView } from './WikiView'

const TABS: { id: SpaceTab; label: string; icon: typeof MessageSquare }[] = [
  { id: 'chat', label: '对话', icon: MessageSquare },
  { id: 'wiki', label: 'Wiki', icon: BookOpen },
  { id: 'ingest', label: '摄入', icon: Upload },
  { id: 'lint', label: '体检', icon: Activity },
  { id: 'settings', label: '设置', icon: SlidersHorizontal },
]

export function SpacePage({ space, route }: { space: Space; route: Extract<Route, { name: 'space' }> }) {
  const activeWikiId =
    route.wikiId && space.wikis.some((wiki) => wiki.id === route.wikiId) ? route.wikiId : space.wikis[0]?.id

  const goTab = (tab: SpaceTab) => {
    if (tab === 'wiki') {
      navigate(spacePath(space.id, 'wiki', activeWikiId))
      return
    }
    navigate(spacePath(space.id, tab))
  }

  return (
    <div className="space">
      <header className="space-head">
        <div className="space-head-inner">
          <span className="space-mark" style={{ background: space.color }}>
            {space.name.slice(0, 1)}
          </span>
          <div className="space-head-text">
            <h1>{space.name}</h1>
            <p>{space.description || '还没有描述，去「设置」补一句这个场景要解决什么问题。'}</p>
          </div>
          <div className="space-stats">
            <span><b>{space.wikis.length}</b> wiki</span>
            <span className="space-stats-sep" />
            <span><b>{space.pageCount}</b> 页</span>
          </div>
        </div>
        <nav className="tabs" aria-label="场景视图">
          {TABS.map((tab) => {
            const Icon = tab.icon
            return (
              <button
                key={tab.id}
                type="button"
                className={cn('tab', route.tab === tab.id && 'is-active')}
                onClick={() => goTab(tab.id)}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            )
          })}
        </nav>
      </header>

      <div className="space-content">
        {route.tab === 'chat' && (
          <ChatView
            space={space}
            onOpenPage={(wikiId, slug) => navigate(spacePath(space.id, 'wiki', wikiId, slug))}
            onConfigure={() => navigate('#/settings')}
          />
        )}
        {route.tab === 'wiki' && (
          <WikiView
            space={space}
            wikiId={activeWikiId}
            slug={route.slug}
            onNavigate={(wikiId, slug) => navigate(spacePath(space.id, 'wiki', wikiId, slug))}
          />
        )}
        {route.tab === 'ingest' && <IngestView space={space} defaultWikiId={activeWikiId} />}
        {route.tab === 'lint' && <LintView space={space} defaultWikiId={activeWikiId} />}
        {route.tab === 'settings' && <SpaceSettingsView space={space} />}
      </div>
    </div>
  )
}
