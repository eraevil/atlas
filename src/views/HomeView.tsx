import { useEffect, useState } from 'react'
import { ArrowRight, BrainCircuit, ChevronRight, KeyRound, Layers, Plus, Sparkles, Webhook } from 'lucide-react'
import { api } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate, spacePath } from '../lib/router'
import type { Expert, GraphData, GraphNode } from '../lib/types'
import { KnowledgeGraph } from '../components/KnowledgeGraph'
import { relativeTime } from '../lib/utils'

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
              <h1>你的知识库</h1>
              <p className="home-lede">把资料整理成按场景组织的 Wiki。</p>
            </div>
          </div>

          <div className="home-center-stats">
            <div className="home-stat">
              <b>{spaces.length}</b>
              <span>场景</span>
            </div>
            <div className="home-stat">
              <b>{wikiCount}</b>
              <span>Wiki</span>
            </div>
            <div className="home-stat">
              <b>{pageCount}</b>
              <span>页面</span>
            </div>
            <div className="home-stat">
              <b>{experts.length}</b>
              <span>专家</span>
            </div>
          </div>
        </div>

        <div className="home-rails">
          <aside className="home-rail home-rail-left">
            <div className="rail-head">
              <h2>场景 <span className="rail-count">{spaces.length}</span></h2>
              <button type="button" className="rail-action" onClick={onCreate}>
                <Plus size={12} /> 新建
              </button>
            </div>
            <div className="rail-scroll">
              {spaces.map((space) => (
                <button
                  key={space.id}
                  type="button"
                  className="rail-scene"
                  onClick={() => navigate(spacePath(space.id, 'chat'))}
                >
                  <span className="rail-scene-mark" style={{ background: space.color }}>
                    {space.name.slice(0, 1)}
                  </span>
                  <span className="rail-scene-body">
                    <span className="rail-scene-title">{space.name}</span>
                    <span className="rail-scene-desc">{space.description || '还没有描述'}</span>
                    <span className="rail-scene-meta">
                      {space.wikis.length} wiki · {space.pageCount} 页 · {relativeTime(space.updatedAt)}
                    </span>
                  </span>
                  <ChevronRight size={14} className="rail-scene-arrow" />
                </button>
              ))}
              <button type="button" className="rail-new" onClick={onCreate}>
                <Plus size={14} />
                新建场景
              </button>
            </div>
          </aside>

          <aside className="home-rail home-rail-right">
            <div className="rail-scroll">
              <div className="rail-head">
                <h2>专家 API</h2>
                <button type="button" className="rail-action" onClick={() => navigate('#/experts')}>
                  管理
                </button>
              </div>

              {experts.length === 0 ? (
                <button type="button" className="rail-empty" onClick={() => navigate('#/experts')}>
                  <BrainCircuit size={16} />
                  <span>
                    <strong>还没有专家</strong>
                    <small>创建后获得独立 Key 和 Base URL</small>
                  </span>
                  <ArrowRight size={12} />
                </button>
              ) : (
                <div className="rail-experts">
                  {experts.slice(0, 4).map((expert) => (
                    <button key={expert.id} type="button" className="rail-expert" onClick={() => navigate('#/experts')}>
                      <span className="rail-expert-mark" style={{ background: expert.color }}>
                        <BrainCircuit size={12} />
                      </span>
                      <span className="rail-expert-body">
                        <strong>{expert.name}</strong>
                        <code>{expert.slug}</code>
                      </span>
                      <span className="rail-expert-keys">
                        <KeyRound size={9} />
                        {expert.keys.filter((key) => !key.revoked).length}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <div className="rail-divider" />

              <div className="rail-head">
                <h2>接下来</h2>
              </div>
              <div className="rail-nexts">
                <button type="button" className="rail-next" onClick={() => navigate('#/settings')}>
                  <span className="rail-next-icon"><Sparkles size={13} /></span>
                  <span><strong>配置模型</strong><small>DeepSeek / OpenAI / Ollama</small></span>
                  <ArrowRight size={12} />
                </button>
                {spaces[0] && (
                  <button
                    type="button"
                    className="rail-next"
                    onClick={() => navigate(spacePath(spaces[0].id, 'ingest'))}
                  >
                    <span className="rail-next-icon"><Layers size={13} /></span>
                    <span><strong>摄入第一份资料</strong><small>PDF、Word、网页都可以</small></span>
                    <ArrowRight size={12} />
                  </button>
                )}
                <button type="button" className="rail-next" onClick={() => navigate('#/experts')}>
                  <span className="rail-next-icon"><Webhook size={13} /></span>
                  <span><strong>开放专家 API</strong><small>给别人一个 Base URL 和 Key</small></span>
                  <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </div>
  )
}
