import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Cpu,
  Database,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate } from '../lib/router'
import { useToast } from '../components/Toast'
import { Badge, Button, Field, IconButton, Input, Modal, Textarea, Toggle } from '../components/ui'
import type { Provider, ProviderTestResult, Settings } from '../lib/types'
import { cn } from '../lib/utils'

export function SettingsView() {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [providerModal, setProviderModal] = useState<{ provider?: Provider } | null>(null)
  const [tests, setTests] = useState<Record<string, ProviderTestResult | 'loading'>>({})
  const [draft, setDraft] = useState<Settings | null>(data?.settings ?? null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (data?.settings) setDraft(data.settings)
  }, [data?.settings])

  const providers = data?.providers ?? []
  const defaultProvider = providers.find((p) => p.id === draft?.defaultProviderId) ?? providers[0]
  const dirty = useMemo(
    () => Boolean(draft && data?.settings) && JSON.stringify(draft) !== JSON.stringify(data?.settings),
    [draft, data?.settings],
  )

  const save = async () => {
    if (!draft) return
    setSaving(true)
    try {
      await api.updateSettings({
        defaultProviderId: draft.defaultProviderId,
        defaultModel: draft.defaultModel,
        temperature: draft.temperature,
        maxTokens: draft.maxTokens,
        retrieval: draft.retrieval,
        systemPrompt: draft.systemPrompt,
      })
      await refresh()
      toast('设置已保存', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const test = async (provider: Provider) => {
    setTests((prev) => ({ ...prev, [provider.id]: 'loading' }))
    try {
      const result = await api.testProvider(provider.id)
      setTests((prev) => ({ ...prev, [provider.id]: result }))
    } catch (err) {
      setTests((prev) => ({
        ...prev,
        [provider.id]: { ok: false, latencyMs: 0, message: errorMessage(err) },
      }))
    }
  }

  const removeProvider = async (provider: Provider) => {
    if (!window.confirm(`删除供应商「${provider.name}」？`)) return
    try {
      await api.deleteProvider(provider.id)
      await refresh()
      toast('供应商已删除', 'success')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const copyPath = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(data.app.dataDir)
      toast('数据目录已复制', 'success')
    } catch {
      toast('复制失败', 'error')
    }
  }

  return (
    <div className="settings-page">
      <div className="settings-scroll">
      <header className="settings-top">
        <button type="button" className="back-btn" onClick={() => navigate('#/')}>
          <ArrowLeft size={15} /> 返回
        </button>
        <div>
          <h1>模型与设置</h1>
          <p>供应商、默认参数、检索预算和系统提示词。设置对所有场景生效。</p>
        </div>
      </header>

      <section className="settings-section">
        <div className="section-head">
          <div>
            <h2>模型供应商</h2>
            <p>任何 OpenAI 兼容接口都可以：DeepSeek、OpenAI、Moonshot、Ollama、vLLM、LM Studio…</p>
          </div>
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setProviderModal({})}>
            添加供应商
          </Button>
        </div>

        {providers.length === 0 ? (
          <div className="card provider-empty">
            <Cpu size={20} />
            <div>
              <strong>还没有供应商</strong>
              <p>至少配置一个，才能对话和摄入。API Key 只保存在服务端，不会下发到浏览器。</p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setProviderModal({})}>
              现在配置
            </Button>
          </div>
        ) : (
          <div className="provider-grid">
            {providers.map((provider) => {
              const testResult = tests[provider.id]
              return (
                <div key={provider.id} className="provider-card">
                  <div className="provider-head">
                    <span className="provider-icon">
                      <Cpu size={15} />
                    </span>
                    <div className="provider-title">
                      <strong>{provider.name}</strong>
                      <code>{provider.baseUrl || '未填写 Base URL'}</code>
                    </div>
                    {provider.hasKey ? <Badge tone="ok">KEY</Badge> : <Badge tone="danger">无 KEY</Badge>}
                  </div>
                  <div className="provider-models">
                    {(provider.models.length ? provider.models : ['未填写模型']).slice(0, 6).map((model) => (
                      <span key={model} className={cn('model-chip', model === provider.defaultModel && 'is-default')}>
                        {model}
                      </span>
                    ))}
                  </div>
                  <div className="provider-foot">
                    <span className="provider-key">
                      <KeyRound size={12} />
                      {provider.hasKey ? provider.keyHint : '未配置'}
                      {provider.resolvedFromEnv && <em>env</em>}
                    </span>
                    <div className="provider-actions">
                      <Button
                        size="sm"
                        variant="ghost"
                        loading={testResult === 'loading'}
                        icon={<Zap size={13} />}
                        onClick={() => test(provider)}
                      >
                        测试
                      </Button>
                      <IconButton label="编辑" onClick={() => setProviderModal({ provider })}>
                        <Pencil size={14} />
                      </IconButton>
                      <IconButton label="删除" onClick={() => removeProvider(provider)}>
                        <Trash2 size={14} />
                      </IconButton>
                    </div>
                  </div>
                  {testResult && testResult !== 'loading' && (
                    <div className={cn('test-result', testResult.ok ? 'is-ok' : 'is-bad')}>
                      {testResult.ok ? <Check size={12} /> : <span>!</span>}
                      {testResult.message}
                      {testResult.latencyMs > 0 && <em>{testResult.latencyMs}ms</em>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {draft && (
        <>
          <section className="settings-section">
            <div className="section-head">
              <div>
                <h2>默认参数</h2>
                <p>对话与摄入默认使用的模型，以及生成参数。</p>
              </div>
            </div>
            <div className="card settings-grid">
              <Field label="默认供应商">
                <select
                  className="input select"
                  value={draft.defaultProviderId ?? defaultProvider?.id ?? ''}
                  onChange={(event) => {
                    const provider = providers.find((p) => p.id === event.target.value)
                    setDraft({
                      ...draft,
                      defaultProviderId: provider?.id,
                      defaultModel: provider?.defaultModel || provider?.models[0] || '',
                    })
                  }}
                >
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="默认模型">
                <select
                  className="input select"
                  value={draft.defaultModel ?? defaultProvider?.defaultModel ?? ''}
                  onChange={(event) => setDraft({ ...draft, defaultModel: event.target.value })}
                >
                  {(defaultProvider?.models ?? []).map((model) => (
                    <option key={model} value={model}>
                      {model}
                    </option>
                  ))}
                  {!defaultProvider?.models.length && <option value={draft.defaultModel ?? ''}>{draft.defaultModel ?? '先添加供应商'}</option>}
                </select>
              </Field>
              <Field label={`温度 · ${draft.temperature.toFixed(2)}`} hint="低温度更忠实于资料，高温度更发散。">
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.05}
                  value={draft.temperature}
                  onChange={(event) => setDraft({ ...draft, temperature: Number(event.target.value) })}
                />
              </Field>
              <Field label="最大输出 tokens">
                <Input
                  type="number"
                  min={256}
                  max={32000}
                  value={draft.maxTokens}
                  onChange={(event) => setDraft({ ...draft, maxTokens: Number(event.target.value) })}
                />
              </Field>
            </div>
          </section>

          <section className="settings-section">
            <div className="section-head">
              <div>
                <h2>检索预算</h2>
                <p>相关片段和索引会一起塞进上下文。预算越大越全面，也越贵。</p>
              </div>
            </div>
            <div className="card settings-grid">
              <Field label="召回片段数 topK">
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={draft.retrieval.topK}
                  onChange={(event) =>
                    setDraft({ ...draft, retrieval: { ...draft.retrieval, topK: Number(event.target.value) } })
                  }
                />
              </Field>
              <Field label="每个 Wiki 最多片段">
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={draft.retrieval.perWiki}
                  onChange={(event) =>
                    setDraft({ ...draft, retrieval: { ...draft.retrieval, perWiki: Number(event.target.value) } })
                  }
                />
              </Field>
              <Field label="上下文上限（字符）">
                <Input
                  type="number"
                  min={2000}
                  max={80000}
                  step={1000}
                  value={draft.retrieval.maxChars}
                  onChange={(event) =>
                    setDraft({ ...draft, retrieval: { ...draft.retrieval, maxChars: Number(event.target.value) } })
                  }
                />
              </Field>
              <Field label="附带 Wiki 索引" hint="关掉后只发送检索片段，适合超长索引。">
                <Toggle
                  checked={draft.retrieval.includeIndex}
                  onChange={(value) =>
                    setDraft({ ...draft, retrieval: { ...draft.retrieval, includeIndex: value } })
                  }
                  label={draft.retrieval.includeIndex ? '开启' : '关闭'}
                />
              </Field>
            </div>
          </section>

          <section className="settings-section">
            <div className="section-head">
              <div>
                <h2>系统提示词</h2>
                <p>所有对话的底座。引用规则已经内置，只需要写你希望的回答风格。</p>
              </div>
            </div>
            <Textarea
              className="prompt-input"
              rows={9}
              value={draft.systemPrompt}
              onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
            />
          </section>

        </>
      )}

      <section className="settings-section">
        <div className="section-head">
          <div>
            <h2>运行信息</h2>
            <p>Atlas 的所有状态都在数据目录里，拷贝即可迁移。</p>
          </div>
        </div>
        <div className="card info-card">
          <div className="info-row">
            <span className="info-label"><Database size={14} /> 数据目录</span>
            <code className="path-code">{data?.app.dataDir}</code>
            <IconButton label="复制路径" onClick={copyPath}>
              <Copy size={13} />
            </IconButton>
          </div>
          <div className="info-row">
            <span className="info-label"><ShieldCheck size={14} /> 访问保护</span>
            <span>{data?.app.authRequired ? '已开启（ATLAS_PASSWORD）' : '未开启，仅建议本机访问'}</span>
          </div>
          <div className="info-row">
            <span className="info-label"><RefreshCw size={14} /> 版本</span>
            <span>Atlas v{data?.app.version} · {data?.app.nodeEnv}</span>
          </div>
        </div>
      </section>
      </div>

      {draft && (
        <div className="settings-savebar">
          <span>{dirty ? '有未保存的修改 · 只影响之后的请求' : '当前设置已保存'}</span>
          <Button variant="primary" loading={saving} onClick={save} disabled={!dirty}>
            {saving ? '保存中…' : dirty ? '保存设置' : '已保存'}
          </Button>
        </div>
      )}

      <ProviderModal
        state={providerModal}
        providers={providers}
        onClose={() => setProviderModal(null)}
        onSaved={async () => {
          setProviderModal(null)
          await refresh()
        }}
      />
    </div>
  )
}

function ProviderModal({
  state,
  providers,
  onClose,
  onSaved,
}: {
  state: { provider?: Provider } | null
  providers: Provider[]
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState('')
  const [defaultModel, setDefaultModel] = useState('')
  const [headersText, setHeadersText] = useState('')
  const [temperature, setTemperature] = useState('')
  const [saving, setSaving] = useState(false)
  const [probing, setProbing] = useState(false)
  const [advanced, setAdvanced] = useState(false)

  useEffect(() => {
    if (!state) return
    const provider = state.provider
    setName(provider?.name ?? '')
    setBaseUrl(provider?.baseUrl ?? '')
    setApiKey('')
    setModels((provider?.models ?? []).join(', '))
    setDefaultModel(provider?.defaultModel ?? '')
    setHeadersText(provider?.headers ? JSON.stringify(provider.headers, null, 2) : '')
    setTemperature(provider?.temperature !== undefined ? String(provider.temperature) : '')
    setAdvanced(false)
  }, [state])

  const parsedHeaders = useMemo(() => {
    if (!headersText.trim()) return undefined
    try {
      const parsed = JSON.parse(headersText) as Record<string, string>
      return parsed && typeof parsed === 'object' ? parsed : undefined
    } catch {
      return undefined
    }
  }, [headersText])

  const probe = async () => {
    if (!baseUrl.trim()) {
      toast('先填写 Base URL', 'error')
      return
    }
    setProbing(true)
    try {
      const result = await api.probeModels({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        providerId: state?.provider?.id,
        headers: parsedHeaders,
      })
      if (result.models.length) {
        setModels(result.models.join(', '))
        if (!defaultModel) setDefaultModel(result.models[0] ?? '')
        toast(`发现 ${result.models.length} 个模型`, 'success')
      } else {
        toast('连接成功，但没有返回模型列表，请手动填写', 'info')
      }
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setProbing(false)
    }
  }

  const save = async () => {
    if (!name.trim() || !baseUrl.trim()) {
      toast('名称和 Base URL 必填', 'error')
      return
    }
    if (headersText.trim() && !parsedHeaders) {
      toast('自定义 Header 不是合法 JSON', 'error')
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim(),
        models: models
          .split(/[,，\n]/)
          .map((model) => model.trim())
          .filter(Boolean),
        defaultModel: defaultModel.trim(),
        headers: parsedHeaders,
        temperature: temperature.trim() ? Number(temperature) : undefined,
      }
      if (state?.provider) {
        await api.updateProvider(state.provider.id, payload)
      } else {
        await api.createProvider(payload)
      }
      toast(state?.provider ? '供应商已更新' : '供应商已添加', 'success')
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
      title={state?.provider ? '编辑供应商' : '添加供应商'}
      subtitle="API Key 只保存在服务端；也可以用 env:VAR_NAME 从环境变量读取。"
      width={620}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button loading={saving} onClick={save} variant="primary">
            保存
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="page-meta-row">
          <Field label="名称">
            <Input value={name} placeholder="DeepSeek" onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="API Key" hint={state?.provider ? `已保存 ${state.provider.keyHint}，留空表示不修改` : '本地模型可随便填'}>
            <Input
              type="password"
              value={apiKey}
              placeholder={state?.provider ? '••••••••' : 'sk-...'}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </Field>
        </div>
        <Field label="Base URL" hint="通常以 /v1 结尾，例如 https://api.deepseek.com/v1">
          <Input value={baseUrl} placeholder="https://api.deepseek.com/v1" onChange={(event) => setBaseUrl(event.target.value)} />
        </Field>
        <Field label="模型列表" hint="逗号分隔；可以点「拉取模型」自动发现。">
          <div className="input-with-action">
            <Input value={models} placeholder="deepseek-chat, deepseek-reasoner" onChange={(event) => setModels(event.target.value)} />
            <Button size="sm" onClick={probe} loading={probing} icon={<RefreshCw size={13} />}>
              拉取模型
            </Button>
          </div>
        </Field>
        <Field label="默认模型">
          <Input value={defaultModel} placeholder="留空则使用模型列表第一个" onChange={(event) => setDefaultModel(event.target.value)} />
        </Field>

        <button type="button" className="link-btn" onClick={() => setAdvanced((value) => !value)}>
          {advanced ? '收起高级选项' : '高级：自定义 Header / 温度'}
        </button>
        {advanced && (
          <>
            <Field label="自定义 Header（JSON）" hint="某些网关需要额外的鉴权头或版本头。">
              <Textarea
                className="mono-input"
                rows={4}
                value={headersText}
                placeholder={'{\n  "X-Api-Version": "2024-01-01"\n}'}
                onChange={(event) => setHeadersText(event.target.value)}
              />
            </Field>
            <Field label="温度覆盖" hint="留空则使用全局默认温度。">
              <Input value={temperature} placeholder="0.3" onChange={(event) => setTemperature(event.target.value)} />
            </Field>
          </>
        )}

        <p className="form-hint">
          保存后可以在卡片上点「测试」验证连通性。{providers.length > 0 ? '对话和摄入都可以随时切换供应商。' : ''}
        </p>
      </div>
    </Modal>
  )
}
