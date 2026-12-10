import { useEffect, useState } from 'react'
import { ArrowRight, Plus } from 'lucide-react'
import { api } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate, spacePath } from '../lib/router'
import type { Expert, GraphData, GraphNode } from '../lib/types'
import { Button } from '../components/ui'
import { KnowledgeGraph } from '../components/KnowledgeGraph'

export function HomeView({ onCreate }: { onCreate: () => void }) {
  const { data } = useApp()
  const [experts, setExperts] = useState<Expert[]>([])
  const [graph, setGraph] = useState<GraphData | null>(null)

  useEffect(() => {
    let alive = true
    api
      .experts()
      .then((result) => alive && setExperts(result.experts))
      .catch(() => {})
    api
      .graph()
      .then((result) => alive && setGraph(result))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const spaces = data?.spaces ?? []
  const wikiCount = spaces.reduce((sum, space) => sum + space.wikis.length, 0)
  const pageCount = spaces.reduce((sum, space) => sum + space.pageCount, 0)

  const homeTitle = data?.site.homeTitle || '知识不是收藏，是生长。'
  const titleLines = homeTitle
    .split(/[，,]/)
    .map((part, index, all) => (index < all.length - 1 ? `${part}，` : part))
    .filter(Boolean)

  const openNode = (node: GraphNode) => {
    if (node.type === 'space') {
      navigate(spacePath(node.spaceId, 'chat'))
    } else if (node.type === 'wiki' && node.wikiId) {
      navigate(spacePath(node.spaceId, 'wiki', node.wikiId))
    } else if (node.type === 'page' && node.wikiId && node.slug) {
      navigate(spacePath(node.spaceId, 'wiki', node.wikiId, node.slug))
    }
  }

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-stage">
          <div className="home-aurora" aria-hidden="true" />
          <KnowledgeGraph data={graph} onOpen={openNode} />
          <div className="home-hero-grid" />
          <div className="home-scanline" />

          <div className="home-hero-inner">
            <div className="home-hero-content">
              <div className="home-heading">
                <h1>
                  {titleLines.map((line, index) => (
                    <span key={`${line}-${index}`} className="home-title-line">{line}</span>
                  ))}
                </h1>
                <span className="home-heading-rule" aria-hidden="true" />
                <p className="home-subtitle">
                  {data?.site.homeSubtitle || '把资料整理成按场景组织的 Wiki，让每一次回答都有出处。'}
                </p>
              </div>

              <div className="home-actions">
                <Button
                  variant="primary"
                  size="lg"
                  icon={<ArrowRight size={16} />}
                  onClick={() => (spaces[0] ? navigate(spacePath(spaces[0].id, 'chat')) : onCreate())}
                >
                  进入场景
                </Button>
                <Button size="lg" icon={<Plus size={16} />} onClick={onCreate}>
                  新建场景
                </Button>
                <button type="button" className="home-text-link" onClick={() => navigate('#/experts')}>
                  专家 API
                  <ArrowRight size={12} />
                </button>
              </div>

              <div className="home-meta">
                <span><b>{spaces.length}</b> 个场景</span>
                <i>·</i>
                <span><b>{wikiCount}</b> 个 Wiki</span>
                <i>·</i>
                <span><b>{pageCount}</b> 个页面</span>
                <i>·</i>
                <span><b>{experts.length}</b> 个专家</span>
              </div>
            </div>
          </div>

          {(data?.site.copyright || data?.site.icp) && (
            <div className="home-legal">
              {data?.site.copyright && <span>{data.site.copyright}</span>}
              {data?.site.icp && <span>{data.site.icp}</span>}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
