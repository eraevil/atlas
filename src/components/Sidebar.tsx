import { LayoutDashboard, Plus, Settings2, SlidersHorizontal, Webhook, X } from 'lucide-react'
import { useApp } from '../lib/app-context'
import { navigate, spacePath, useRoute } from '../lib/router'
import type { Space } from '../lib/types'
import { cn } from '../lib/utils'
import { IconButton } from './ui'

export function Sidebar({
  activeSpaceId,
  onCreate,
  open,
  onClose,
}: {
  activeSpaceId?: string
  onCreate: () => void
  open: boolean
  onClose: () => void
}) {
  const { data } = useApp()
  const route = useRoute()
  if (!data) return null

  const go = (space: Space) => {
    navigate(spacePath(space.id, 'chat'))
    onClose()
  }
  const goHome = () => {
    navigate('#/')
    onClose()
  }

  return (
    <>
      <div className={cn('scrim', open && 'is-visible')} onClick={onClose} />
      <aside className={cn('sidebar', open && 'is-open')}>
        <div className="brand">
          <button type="button" className="brand-main" onClick={goHome} title="返回首页">
            <img src="/atlas.svg" alt="" width={28} height={28} />
            <div className="brand-text">
              <strong>{data.site.name}</strong>
              <span>{data.site.tagline || 'LLM WIKI'}</span>
            </div>
          </button>
          <IconButton label="关闭菜单" className="sidebar-close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>

        <nav className="sidebar-nav">
          <button
            type="button"
            className={cn('home-link', route.name === 'home' && 'is-active')}
            onClick={goHome}
          >
            <LayoutDashboard size={15} />
            首页
            <span className="home-link-meta">总览</span>
          </button>
        </nav>

        <div className="sidebar-section">
          <div className="sidebar-label">
            <span>场景</span>
            <span className="sidebar-count">{data.spaces.length}</span>
          </div>
          <div className="space-list">
            {data.spaces.map((space) => (
              <button
                key={space.id}
                type="button"
                className={cn('space-item', activeSpaceId === space.id && 'is-active')}
                onClick={() => go(space)}
              >
                <span className="space-dot" style={{ background: space.color }} />
                <span className="space-info">
                  <span className="space-name">{space.name}</span>
                  <span className="space-meta">
                    {space.wikis.length} wiki · {space.pageCount} 页
                  </span>
                </span>
              </button>
            ))}
          </div>
          <button type="button" className="new-space" onClick={onCreate}>
            <Plus size={14} />
            新建场景
          </button>
        </div>

        <div className="sidebar-spacer" />


        <div className="sidebar-foot">
          <button
            type="button"
            className={cn('foot-link', route.name === 'experts' && 'is-active')}
            onClick={() => {
              navigate('#/experts')
              onClose()
            }}
          >
            <Webhook size={15} />
            专家 API
          </button>
          <button
            type="button"
            className={cn('foot-link', route.name === 'settings' && 'is-active')}
            onClick={() => {
              navigate('#/settings')
              onClose()
            }}
          >
            <Settings2 size={15} />
            模型与设置
          </button>
          <button
            type="button"
            className={cn('foot-link', route.name === 'admin' && 'is-active')}
            onClick={() => {
              navigate('#/admin')
              onClose()
            }}
          >
            <SlidersHorizontal size={15} />
            系统管理
          </button>
          <div className="foot-version">v{data.app.version} · self-hosted</div>
          {route.name !== 'home' && (data.site.copyright || data.site.icp) && (
            <div className="foot-legal">
              {data.site.copyright && <span>{data.site.copyright}</span>}
              {data.site.icp && <span>{data.site.icp}</span>}
            </div>
          )}
        </div>
      </aside>
    </>
  )
}
