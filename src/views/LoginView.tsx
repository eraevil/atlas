import { useState } from 'react'
import { ArrowRight, KeyRound } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { Button, Field, Input } from '../components/ui'

export function LoginView() {
  const { refresh } = useApp()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!password) return
    setBusy(true)
    setError('')
    try {
      await api.login(password)
      await refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-card">
        <img src="/atlas.svg" alt="Atlas" width={44} height={44} />
        <h1>Atlas</h1>
        <p>这台服务器的知识库已经上锁，请输入访问密码。</p>
        <Field label="访问密码">
          <Input
            type="password"
            autoFocus
            value={password}
            placeholder="ATLAS_PASSWORD"
            onChange={(event) => setPassword(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && submit()}
          />
        </Field>
        {error && <p className="form-error">{error}</p>}
        <Button variant="primary" size="lg" loading={busy} onClick={submit} icon={<KeyRound size={15} />}>
          进入知识库
        </Button>
        <span className="login-hint">
          <ArrowRight size={12} /> 密码由服务端的 ATLAS_PASSWORD 环境变量决定
        </span>
      </div>
    </div>
  )
}
