import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BrainCircuit,
  ChevronRight,
  Database,
  KeyRound,
  Layers,
  Plus,
  Sparkles,
  Webhook,
} from 'lucide-react'
import { api } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate, spacePath } from '../lib/router'
import type { Expert, GraphData, GraphNode } from '../lib/types'
import { Button } from '../components/ui'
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
        <div className="home-aurora" aria-hidden="true" />
        <KnowledgeGraph data={graph} onOpen={openNode} />
        <div className="home-hero-grid" />
        <div className="home-scanline" />
        <div className="home-hero-inner">
          <div className="home-hero-content">
            <div className="home-eyebrow">
              <Sparkles size={12} />
              WORKSPACE · ATLAS://KNOWLEDGE
            </div>
            <h1>你的知识库</h1>
            <p className="home-lede">
              {spaces.length} 个场景 · {wikiCount} 个 Wiki · {pageCount} 个页面。选一个场景继续，
              或者把整理好的 Wiki 开放成专家 API。
            </p>

            <div className="home-actions">
              <Button variant="primary" size="lg" icon={<Plus size={16} />} onClick={onCreate}>
                新建场景
              </Button>
              <Button size="lg" icon={<Webhook size={16} />} onClick={() => navigate('#/experts')}>
                专家 API
              </Button>
            </div>

            <div className="home-stats">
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
        </div>

        <div className="home-hud" aria-hidden="true">
          <span className="hud-corner tl" />
          <span className="hud-corner tr" />
          <span className="hud-corner bl" />
          <span className="hud-corner br" />
          <span className="hud-caption">KNOWLEDGE TOPOLOGY // REAL-TIME</span>
        </div>

        <div className="home-telemetry">
          <span className="home-live">
            <i /> LIVE
          </span>
          <span>NODES {String(graph?.stats.nodes ?? '—').padStart(2, '0')}</span>
          <span>EDGES {String(graph?.stats.edges ?? '—').padStart(2, '0')}</span>
          <span className="home-telemetry-hint">DRAG · HOVER · CLICK</span>
        </div>

        <div className="home-graph-hint">拖拽旋转 · 悬停查看 · 点击进入场景 / Wiki / 页面</div>
      </section>

      <div className="home-body">
        <section className="home-section">
          <div className="home-section-head">
            <div>
              <h2>场景</h2>
              <p>一个场景对应一种使用情境；进入后可以对话、摄入、体检和配置 Wiki。</p>
            </div>
            <button type="button" className="link-btn" onClick={onCreate}>
              + 新建场景
            </button>
          </div>

          <div className="home-space-grid">
            {spaces.map((space) => (
              <button
                key={space.id}
                type="button"
                className="home-space-card"
                onClick={() => navigate(spacePath(space.id, 'chat'))}
              >
                <div className="home-space-top">
                  <span className="home-space-mark" style={{ background: space.color }}>
                    {space.name.slice(0, 1)}
                  </span>
                  <div className="home-space-title">
                    <h3>{space.name}</h3>
                    <p>{space.description || '还没有描述'}</p>
                  </div>
                  <ChevronRight size={16} className="home-space-arrow" />
                </div>

                <div className="home-space-wikis">
                  {space.wikis.slice(0, 4).map((wiki) => (
                    <span key={wiki.id} className="home-wiki-chip">
                      <span className="mount-dot" style={{ background: wiki.color }} />
                      {wiki.name}
                    </span>
                  ))}
                  {space.wikis.length > 4 && <span className="home-wiki-chip">+{space.wikis.length - 4}</span>}
                </div>

                <div className="home-space-meta">
                  <span>
                    <Layers size={11} /> {space.wikis.length} wiki
                  </span>
                  <span>{space.pageCount} 页</span>
                  <span className="home-space-time">{relativeTime(space.updatedAt)}</span>
                </div>
              </button>
            ))}

            <button type="button" className="home-space-card is-new" onClick={onCreate}>
              <Plus size={20} />
              <strong>新建场景</strong>
              <span>工作、读论文、产品调研……</span>
            </button>
          </div>
        </section>

        <div className="home-columns">
          <section className="home-section">
            <div className="home-section-head">
              <div>
                <h2>专家 API</h2>
                <p>把场景里的 Wiki 组合成专家，用 OpenAI 兼容接口对外提供问答。</p>
              </div>
              <button type="button" className="link-btn" onClick={() => navigate('#/experts')}>
                管理专家
              </button>
            </div>

            {experts.length === 0 ? (
              <div className="home-expert-empty">
                <BrainCircuit size={18} />
                <div>
                  <strong>还没有专家</strong>
                  <span>创建专家后可以拿到独立的 API Key 和 Base URL。</span>
                </div>
                <Button size="sm" onClick={() => navigate('#/experts')} icon={<ArrowRight size={13} />}>
                  去创建
                </Button>
              </div>
            ) : (
              <div className="home-expert-list">
                {experts.slice(0, 4).map((expert) => (
                  <button key={expert.id} type="button" className="home-expert-row" onClick={() => navigate('#/experts')}>
                    <span className="expert-mark" style={{ background: expert.color }}>
                      <BrainCircuit size={14} />
                    </span>
                    <span className="home-expert-text">
                      <strong>{expert.name}</strong>
                      <code>{expert.slug}</code>
                    </span>
                    <span className="home-expert-meta">
                      <KeyRound size={10} /> {expert.keys.filter((key) => !key.revoked).length}
                    </span>
                    <ChevronRight size={14} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="home-section">
            <div className="home-section-head">
              <div>
                <h2>接下来</h2>
                <p>从这里开始维护你的知识库。</p>
              </div>
            </div>
            <div className="home-next">
              <button type="button" className="home-next-row" onClick={() => navigate('#/settings')}>
                <span className="home-next-icon"><Sparkles size={14} /></span>
                <span><strong>配置模型</strong><small>接入 DeepSeek / OpenAI / Ollama</small></span>
                <ArrowRight size={13} />
              </button>
              {spaces[0] && (
                <button
                  type="button"
                  className="home-next-row"
                  onClick={() => navigate(spacePath(spaces[0].id, 'ingest'))}
                >
                  <span className="home-next-icon"><Layers size={14} /></span>
                  <span><strong>摄入第一份资料</strong><small>PDF、Word、网页都可以</small></span>
                  <ArrowRight size={13} />
                </button>
              )}
              <button type="button" className="home-next-row" onClick={() => navigate('#/experts')}>
                <span className="home-next-icon"><Webhook size={14} /></span>
                <span><strong>开放专家 API</strong><small>给别人一个 Base URL 和 Key</small></span>
                <ArrowRight size={13} />
              </button>
            </div>
          </section>
        </div>

        <footer className="home-foot">
          <Database size={12} />
          <span>{data?.app.dataDir}</span>
          <span className="home-foot-sep">·</span>
          <span>v{data?.app.version}</span>
        </footer>
      </div>
    </div>
  )
}
