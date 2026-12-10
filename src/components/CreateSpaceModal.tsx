import { useState } from 'react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { spacePath, navigate } from '../lib/router'
import { Button, Field, Input, Modal, Textarea } from './ui'
import { useToast } from './Toast'
import { pickColor } from '../lib/utils'

export function CreateSpaceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(pickColor((data?.spaces.length ?? 0) + 1))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const close = () => {
    if (saving) return
    setName('')
    setDescription('')
    setError('')
    onClose()
  }

  const submit = async () => {
    if (!name.trim()) {
      setError('给场景起个名字吧')
      return
    }
    setSaving(true)
    setError('')
    try {
      const created = await api.createSpace({ name: name.trim(), description: description.trim(), color })
      await refresh()
      toast('场景已创建，默认带一个「主 Wiki」', 'success')
      close()
      navigate(spacePath(created.space.id, 'chat'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const colors = ['#e2b45c', '#7aa2f7', '#8fce9a', '#c792ea', '#f28fad', '#7dcfff']

  return (
    <Modal
      open={open}
      onClose={close}
      title="新建场景"
      subtitle="一个场景对应一种使用情境，比如「产品调研」或「读论文」。"
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={saving}>
            取消
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            创建场景
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="场景名称">
          <Input
            autoFocus
            value={name}
            maxLength={60}
            placeholder="例如：AI 产品调研"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && submit()}
          />
        </Field>
        <Field label="一句话描述" hint="会出现在对话页顶部，也会作为挂载上下文的一部分。">
          <Textarea
            value={description}
            rows={2}
            maxLength={300}
            placeholder="这个场景要解决什么问题？"
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
        <Field label="颜色">
          <div className="color-row">
            {colors.map((c) => (
              <button
                key={c}
                type="button"
                className={`color-swatch ${c === color ? 'is-active' : ''}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={c}
              />
            ))}
          </div>
        </Field>
        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  )
}
