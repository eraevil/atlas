import { useCallback, useEffect, useState } from 'react'
import {
  BrainCircuit,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
  X,
} from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { useToast } from '../components/Toast'
import { Badge, Button, EmptyState, Field, IconButton, Input, Modal, Select, Textarea, Toggle } from '../components/ui'
import type { Expert, ExpertMount, Provider, Space } from '../lib/types'
import { cn, formatDateTime, relativeTime } from '../lib/utils'

const COLORS = ['#e2b45c', '#7aa2f7', '#8fce9a', '#c792ea', '#f28fad', '#7dcfff']

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text)
}

export function ExpertsView() {
  const { data } = useApp()
  const { toast } = useToast()
  const [experts, setExperts] = useState<Expert[]>([])
  const [loading, setLoading] = useState(true)
  const [editor, setEditor] = useState<{ expert?: Expert } | null>(null)
  const [keyExpert, setKeyExpert] = useState<Expert | null>(null)

  const spaces = data?.spaces ?? []
  const providers = data?.providers ?? []

  const reload = useCallback(async () => {
    try {
      const result = await api.experts()
      setExperts(result.experts)
      setKeyExpert((prev) => (prev ? result.experts.find((item) => item.id === prev.id) ?? null : null))
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    reload()
  }, [reload])

  const toggleEnabled = async (expert: Expert) => {
    try {
      const result = await api.updateExpert(expert.id, { enabled: !expert.enabled })
      setExperts((prev) => prev.map((item) => (item.id === expert.id ? result.expert : item)))
      toast(result.expert.enabled ? '专家已启用' : '专家已停用', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const remove = async (expert: Expert) => {
    if (!window.confirm(`删除专家「${expert.name}」？它名下的 API Key 会立即失效。`)) return
    try {
      await api.deleteExpert(expert.id)
      await reload()
      toast('专家已删除', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const providerOf = (expert: Expert) => providers.find((p) => p.id === expert.providerId)
  const mountLabel = (mount: ExpertMount) => {
    const space = spaces.find((item) => item.id === mount.spaceId)
    const wiki = space?.wikis.find((item) => item.id === mount.wikiId)
    return wiki ? `${wiki.name} · ${space?.name}` : '已删除的 Wiki'
  }

  return (
    <div className="experts-page">
      <header className="settings-top">
        <div>
          <h1>专家 API</h1>
          <p>
            把一个或几个 Wiki 打包成「专家」，生成 Key 后就能像调用大模型一样，通过 OpenAI 兼容接口使用它的知识。
          </p>
        </div>
        <Button variant="primary" icon={<Plus size={15} />} onClick={() => setEditor({})}>
          新建专家
        </Button>
      </header>

      <div className="expert-explainer">
        <div>
          <span className="pane-label">HOW IT WORKS</span>
          <p>挂载 Wiki → 写系统提示词 → 生成 API Key → 任何 OpenAI SDK / Dify / LangChain 都能接。</p>
        </div>
        <div className="expert-flow">
          <span>Wiki</span>
          <b>→</b>
          <span>专家</span>
          <b>→</b>
          <span>REST API</span>
        </div>
      </div>

      {loading ? (
        <div className="pane-loading">
          <Loader2 size={16} className="spin" /> 加载专家…
        </div>
      ) : experts.length === 0 ? (
        <EmptyState
          icon={<Webhook size={22} />}
          title="还没有开放任何专家"
          hint="创建一个专家，把「产品调研」或「读论文」场景下的 Wiki 挂上去，就能得到独立的 API 地址和 Key。"
          action={
            <Button variant="primary" onClick={() => setEditor({})} icon={<Plus size={15} />}>
              创建第一个专家
            </Button>
          }
        />
      ) : (
        <div className="expert-grid">
          {experts.map((expert) => {
            const activeKeys = expert.keys.filter((key) => !key.revoked).length
            const provider = providerOf(expert)
            return (
              <article key={expert.id} className={cn('expert-card', !expert.enabled && 'is-disabled')}>
                <div className="expert-card-head">
                  <span className="expert-mark" style={{ background: expert.color }}>
                    <BrainCircuit size={16} />
                  </span>
                  <div className="expert-card-title">
                    <h3>{expert.name}</h3>
                    <code>{expert.slug}</code>
                  </div>
                  <Badge tone={expert.enabled ? 'ok' : 'muted'}>{expert.enabled ? '在线' : '停用'}</Badge>
                </div>

                <p className="expert-desc">{expert.description || '还没有描述'}</p>

                <div className="expert-mount-chips">
                  {expert.mounts.slice(0, 4).map((mount) => (
                    <span key={`${mount.spaceId}/${mount.wikiId}`} className="expert-mount-chip">
                      {mountLabel(mount)}
                    </span>
                  ))}
                  {expert.mounts.length > 4 && <span className="expert-mount-chip">+{expert.mounts.length - 4}</span>}
                  {expert.mounts.length === 0 && <span className="expert-mount-chip is-empty">未挂载 Wiki</span>}
                </div>

                <div className="expert-card-meta">
                  <span>
                    <KeyRound size={11} /> {activeKeys} 个 Key
                  </span>
                  <span>{expert.stats.requests} 次调用</span>
                  <span>{provider?.name ?? '默认供应商'}{expert.model ? ` · ${expert.model}` : ''}</span>
                </div>

                <div className="expert-card-actions">
                  <Button size="sm" variant="subtle" icon={<KeyRound size={13} />} onClick={() => setKeyExpert(expert)}>
                    API 接入
                  </Button>
                  <div className="expert-card-buttons">
                    <IconButton label={expert.enabled ? '停用' : '启用'} onClick={() => toggleEnabled(expert)}>
                      {expert.enabled ? <X size={14} /> : <Check size={14} />}
                    </IconButton>
                    <IconButton label="编辑" onClick={() => setEditor({ expert })}>
                      <Pencil size={14} />
                    </IconButton>
                    <IconButton label="删除" onClick={() => remove(expert)}>
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <ExpertEditor
        state={editor}
        spaces={spaces}
        providers={providers}
        globalDefaults={data?.settings}
        onClose={() => setEditor(null)}
        onSaved={async () => {
          setEditor(null)
          await reload()
        }}
      />

      {keyExpert && (
        <ExpertKeys
          expert={keyExpert}
          onClose={() => setKeyExpert(null)}
          onChanged={(expert) => {
            setKeyExpert(expert)
            setExperts((prev) => prev.map((item) => (item.id === expert.id ? expert : item)))
          }}
        />
      )}
    </div>
  )
}

function ExpertEditor({
  state,
  spaces,
  providers,
  globalDefaults,
  onClose,
  onSaved,
}: {
  state: { expert?: Expert } | null
  spaces: Space[]
  providers: Provider[]
  globalDefaults?: { retrieval: { topK: number; maxChars: number } }
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [color, setColor] = useState(COLORS[0]!)
  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')
  const [mounts, setMounts] = useState<ExpertMount[]>([])
  const [topK, setTopK] = useState('')
  const [maxChars, setMaxChars] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!state) return
    const expert = state.expert
    setName(expert?.name ?? '')
    setSlug(expert?.slug ?? '')
    setDescription(expert?.description ?? '')
    setSystemPrompt(expert?.systemPrompt ?? '')
    setColor(expert?.color ?? COLORS[0]!)
    setProviderId(expert?.providerId ?? '')
    setModel(expert?.model ?? '')
    setMounts(expert?.mounts ?? [])
    setTopK(expert?.retrieval?.topK ? String(expert.retrieval.topK) : '')
    setMaxChars(expert?.retrieval?.maxChars ? String(expert.retrieval.maxChars) : '')
    setEnabled(expert?.enabled !== false)
  }, [state])

  const provider = providers.find((item) => item.id === providerId)
  const isMounted = (spaceId: string, wikiId: string) =>
    mounts.some((mount) => mount.spaceId === spaceId && mount.wikiId === wikiId)
  const toggleMount = (spaceId: string, wikiId: string) => {
    setMounts((prev) =>
      prev.some((mount) => mount.spaceId === spaceId && mount.wikiId === wikiId)
        ? prev.filter((mount) => !(mount.spaceId === spaceId && mount.wikiId === wikiId))
        : [...prev, { spaceId, wikiId }],
    )
  }
  const toggleSpace = (space: Space) => {
    const all = space.wikis.every((wiki) => isMounted(space.id, wiki.id))
    setMounts((prev) =>
      all
        ? prev.filter((mount) => mount.spaceId !== space.id)
        : [
            ...prev.filter((mount) => mount.spaceId !== space.id),
            ...space.wikis.map((wiki) => ({ spaceId: space.id, wikiId: wiki.id })),
          ],
    )
  }

  const save = async () => {
    if (!name.trim()) {
      toast('给专家起个名字', 'error')
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        slug: slug.trim(),
        description: description.trim(),
        systemPrompt,
        color,
        providerId: providerId || '',
        model: model.trim(),
        mounts,
        enabled,
        retrieval:
          topK.trim() || maxChars.trim()
            ? {
                ...(topK.trim() ? { topK: Number(topK) } : {}),
                ...(maxChars.trim() ? { maxChars: Number(maxChars) } : {}),
              }
            : undefined,
      }
      if (state?.expert) await api.updateExpert(state.expert.id, payload)
      else await api.createExpert(payload)
      toast(state?.expert ? '专家已更新' : '专家已创建，去生成一个 API Key 吧', 'success')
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
      title={state?.expert ? '编辑专家' : '新建专家'}
      subtitle="专家 = 系统提示词 + 一组 Wiki 挂载 + 一个上游模型，对外开放为 OpenAI 兼容接口。"
      width={780}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {state?.expert ? '保存' : '创建专家'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="page-meta-row">
          <Field label="名称">
            <Input value={name} maxLength={60} placeholder="例如：产品调研专家" onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="模型 ID" hint="调用时的 model 字段；留空自动生成。">
            <Input value={slug} maxLength={48} placeholder="product-expert" onChange={(event) => setSlug(event.target.value)} />
          </Field>
        </div>

        <Field label="描述">
          <Input
            value={description}
            maxLength={600}
            placeholder="这个专家能回答什么问题？"
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>

        <Field label="系统提示词" hint="留空会使用全局默认提示词；这里可以写专家的角色、语气和边界。">
          <Textarea
            rows={5}
            value={systemPrompt}
            placeholder="你是产品调研专家。回答时优先引用挂载的竞品和访谈 Wiki，不要编造数据……"
            onChange={(event) => setSystemPrompt(event.target.value)}
          />
        </Field>

        <div className="page-meta-row">
          <Field label="供应商" hint="留空跟随全局默认。">
            <Select
              value={providerId}
              onChange={(event) => {
                setProviderId(event.target.value)
                const next = providers.find((item) => item.id === event.target.value)
                setModel(next?.defaultModel ?? '')
              }}
            >
              <option value="">跟随全局默认</option>
              {providers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="模型" hint="留空使用供应商默认模型。">
            <Select value={model} onChange={(event) => setModel(event.target.value)}>
              <option value="">供应商默认</option>
              {(provider?.models ?? []).map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
              {model && !(provider?.models ?? []).includes(model) && <option value={model}>{model}</option>}
            </Select>
          </Field>
        </div>

        <Field label={`挂载 Wiki（${mounts.length}）`} hint="可以跨场景组合，构成一个复合专家。">
          <div className="mount-picker">
            {spaces.map((space) => (
              <div key={space.id} className="mount-space">
                <div className="mount-space-head">
                  <span className="space-dot" style={{ background: space.color }} />
                  <strong>{space.name}</strong>
                  <span className="mount-space-count">{space.wikis.length} wiki</span>
                  <button type="button" className="link-btn" onClick={() => toggleSpace(space)}>
                    {space.wikis.every((wiki) => isMounted(space.id, wiki.id)) ? '清空' : '全选'}
                  </button>
                </div>
                <div className="mount-options">
                  {space.wikis.map((wiki) => {
                    const on = isMounted(space.id, wiki.id)
                    return (
                      <button
                        key={wiki.id}
                        type="button"
                        className={cn('mount-option', on && 'is-on')}
                        onClick={() => toggleMount(space.id, wiki.id)}
                      >
                        <span className={cn('mount-check', on && 'is-on')}>{on && <Check size={10} />}</span>
                        <span className="mount-option-name">{wiki.name}</span>
                        <span className="mount-option-pages">{wiki.pageCount} 页</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
            {!spaces.length && <p className="form-hint">还没有场景和 Wiki。</p>}
          </div>
        </Field>

        <div className="page-meta-row">
          <Field label="召回片段数" hint={`留空使用全局（${globalDefaults?.retrieval.topK ?? 8}）。`}>
            <Input type="number" min={1} max={30} value={topK} placeholder="8" onChange={(event) => setTopK(event.target.value)} />
          </Field>
          <Field label="上下文上限（字符）" hint={`留空使用全局（${globalDefaults?.retrieval.maxChars ?? 16000}）。`}>
            <Input
              type="number"
              min={2000}
              max={80000}
              step={1000}
              value={maxChars}
              placeholder="16000"
              onChange={(event) => setMaxChars(event.target.value)}
            />
          </Field>
        </div>

        <div className="editor-row">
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
          <Field label="状态">
            <Toggle checked={enabled} onChange={setEnabled} label={enabled ? '启用' : '停用'} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function ExpertKeys({
  expert,
  onClose,
  onChanged,
}: {
  expert: Expert
  onClose: () => void
  onChanged: (expert: Expert) => void
}) {
  const { toast } = useToast()
  const [fullKey, setFullKey] = useState('')
  const [keyName, setKeyName] = useState('')
  const [creating, setCreating] = useState(false)
  const baseUrl = `${window.location.origin}/v1`
  const modelName = expert.slug
  const keyForDocs = fullKey || '<YOUR_API_KEY>'

  const copy = async (text: string, label: string) => {
    try {
      await copyText(text)
      toast(`${label}已复制`, 'success')
    } catch {
      toast('复制失败，请手动选择', 'error')
    }
  }

  const create = async () => {
    setCreating(true)
    try {
      const result = await api.createExpertKey(expert.id, keyName.trim() || 'default')
      setFullKey(result.key)
      setKeyName('')
      onChanged(result.expert)
      toast('API Key 已生成，只显示这一次', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (keyId: string, prefix: string) => {
    if (!window.confirm(`吊销 Key ${prefix}…？使用它的集成会立即失效。`)) return
    try {
      const result = await api.revokeExpertKey(expert.id, keyId)
      onChanged(result.expert)
      toast('Key 已吊销', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const json = JSON.stringify(
    { model: modelName, messages: [{ role: 'user', content: '这个 Wiki 的核心观点是什么？' }] },
    null,
    2,
  )
  const curl = `curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer ${keyForDocs}" \\
  -H "Content-Type: application/json" \\
  -d '${json.replace(/\n/g, '\n  ')}'`
  const python = `from openai import OpenAI

client = OpenAI(
    base_url="${baseUrl}",
    api_key="${keyForDocs}",
)

resp = client.chat.completions.create(
    model="${modelName}",
    messages=[{"role": "user", "content": "这个 Wiki 的核心观点是什么？"}],
)
print(resp.choices[0].message.content)`

  return (
    <Modal open onClose={onClose} title={`${expert.name} · API 接入`} subtitle="把这个地址和 Key 交给任何 OpenAI 兼容客户端。" width={820}>
      <div className="keys-body">
        <div className="endpoint-box">
          <div className="endpoint-row">
            <span>Base URL</span>
            <code>{baseUrl}</code>
            <IconButton label="复制 Base URL" onClick={() => copy(baseUrl, 'Base URL')}>
              <Copy size={13} />
            </IconButton>
          </div>
          <div className="endpoint-row">
            <span>Model</span>
            <code>{modelName}</code>
            <IconButton label="复制模型 ID" onClick={() => copy(modelName, '模型 ID')}>
              <Copy size={13} />
            </IconButton>
          </div>
          <div className="endpoint-row">
            <span>鉴权</span>
            <code>Authorization: Bearer &lt;API Key&gt;</code>
          </div>
        </div>

        {fullKey ? (
          <div className="key-reveal">
            <div className="key-reveal-head">
              <ShieldCheck size={14} />
              <strong>新 Key 只显示这一次</strong>
              <span>请立刻复制保存</span>
            </div>
            <code>{fullKey}</code>
            <div className="key-reveal-actions">
              <Button size="sm" variant="primary" icon={<Copy size={13} />} onClick={() => copy(fullKey, 'API Key')}>
                复制 Key
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setFullKey('')}>我已保存</Button>
            </div>
          </div>
        ) : (
          <div className="key-create">
            <Field label="生成新的 API Key" hint="Key 只保存哈希，服务端无法再显示明文。">
              <div className="input-with-action">
                <Input
                  value={keyName}
                  placeholder="用途，例如：Dify / 内部客服"
                  onChange={(event) => setKeyName(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && create()}
                />
                <Button variant="primary" loading={creating} onClick={create} icon={<KeyRound size={13} />}>
                  生成 Key
                </Button>
              </div>
            </Field>
          </div>
        )}

        <div className="key-list">
          <div className="section-head">
            <div>
              <h2>已签发的 Key</h2>
              <p>吊销后立即失效；调用次数会实时累计。</p>
            </div>
            <span className="rail-count">{expert.keys.filter((key) => !key.revoked).length} 生效</span>
          </div>
          {expert.keys.length === 0 ? (
            <p className="rail-note">还没有 Key。生成后按上面的 Base URL 接入。</p>
          ) : (
            expert.keys.map((key) => (
              <div key={key.id} className={cn('key-row', key.revoked && 'is-revoked')}>
                <span className="key-dot" />
                <div className="key-info">
                  <strong>{key.name}</strong>
                  <code>{key.prefix}…</code>
                </div>
                <div className="key-stat">
                  <span>{key.requests} 次</span>
                  <span>{key.lastUsedAt ? relativeTime(key.lastUsedAt) : '未使用'}</span>
                </div>
                <span className="key-created">{formatDateTime(key.createdAt)}</span>
                {key.revoked ? (
                  <Badge tone="muted">已吊销</Badge>
                ) : (
                  <IconButton label="吊销 Key" onClick={() => revoke(key.id, key.prefix)}>
                    <Trash2 size={13} />
                  </IconButton>
                )}
              </div>
            ))
          )}
        </div>

        <div className="code-block">
          <div className="code-block-head">
            <span>curl</span>
            <IconButton label="复制 curl" onClick={() => copy(curl, 'curl 示例')}>
              <Copy size={13} />
            </IconButton>
          </div>
          <pre>{curl}</pre>
        </div>

        <div className="code-block">
          <div className="code-block-head">
            <span>Python · OpenAI SDK</span>
            <IconButton label="复制 Python 示例" onClick={() => copy(python, 'Python 示例')}>
              <Copy size={13} />
            </IconButton>
          </div>
          <pre>{python}</pre>
        </div>

        <div className="key-note">
          <RefreshCw size={13} />
          <span>
            响应在标准 OpenAI 结构之外附带 <code>atlas.citations</code>（命中的页面与片段），流式响应的最后一个 chunk 里也有。
            调用失败请检查 Key 是否被吊销、专家是否停用。
          </span>
        </div>
      </div>
    </Modal>
  )
}
