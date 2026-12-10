import { useEffect, useState, type ReactNode } from 'react'
import { Menu, RefreshCw, Settings2 } from 'lucide-react'
import { AppProvider, useApp } from './lib/app-context'
import { navigate, spacePath, useRoute } from './lib/router'
import { ToastProvider } from './components/Toast'
import { Sidebar } from './components/Sidebar'
import { CosmicBackdrop } from './components/CosmicBackdrop'
import { CreateSpaceModal } from './components/CreateSpaceModal'
import { Button, IconButton } from './components/ui'
import { LoginView } from './views/LoginView'
import { WelcomeView } from './views/WelcomeView'
import { SpacePage } from './views/SpacePage'
import { SettingsView } from './views/SettingsView'
import { ExpertsView } from './views/ExpertsView'
import { AdminView } from './views/AdminView'
import { HomeView } from './views/HomeView'

export default function App() {
  return (
    <ToastProvider>
      <AppProvider>
        <Shell />
      </AppProvider>
    </ToastProvider>
  )
}

function Shell() {
  const { data, loading, authed, error, retry } = useApp()
  const route = useRoute()
  const [createOpen, setCreateOpen] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    setSidebarOpen(false)
  }, [route])

  useEffect(() => {
    if (!data?.site) return
    document.title = data.site.name
    let meta = document.querySelector('meta[name="description"]')
    if (!meta) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'description')
      document.head.appendChild(meta)
    }
    meta.setAttribute('content', data.site.description || '')
  }, [data?.site])

  useEffect(() => {
    if (!data) return
    if (route.name === 'space' && !data.spaces.some((space) => space.id === route.spaceId)) {
      navigate(data.spaces.length ? spacePath(data.spaces[0]!.id, 'chat') : '#/')
    }
  }, [route, data])

  if (loading) return <Splash />
  if (!authed) return <LoginView />
  if (error && !data) return <StartupError message={error} onRetry={retry} />
  if (!data) return <Splash />

  if (route.name === 'experts') {
    return (
      <ShellFrame
        activeSpaceId={undefined}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        onCreate={() => setCreateOpen(true)}
        createOpen={createOpen}
        closeCreate={() => setCreateOpen(false)}
        title="专家 API"
      >
        <ExpertsView />
      </ShellFrame>
    )
  }

  if (route.name === 'admin') {
    return (
      <ShellFrame
        activeSpaceId={undefined}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        onCreate={() => setCreateOpen(true)}
        createOpen={createOpen}
        closeCreate={() => setCreateOpen(false)}
        title="系统管理"
      >
        <AdminView />
      </ShellFrame>
    )
  }

  if (route.name === 'settings') {
    return (
      <ShellFrame
        activeSpaceId={undefined}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        onCreate={() => setCreateOpen(true)}
        createOpen={createOpen}
        closeCreate={() => setCreateOpen(false)}
        title="设置"
      >
        <SettingsView />
      </ShellFrame>
    )
  }

  if (!data.spaces.length) {
    return (
      <>
        <WelcomeView onCreate={() => setCreateOpen(true)} />
        <CreateSpaceModal open={createOpen} onClose={() => setCreateOpen(false)} />
      </>
    )
  }

  if (route.name === 'home') {
    return (
      <ShellFrame
        activeSpaceId={undefined}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        onCreate={() => setCreateOpen(true)}
        createOpen={createOpen}
        closeCreate={() => setCreateOpen(false)}
        title="首页"
      >
        <HomeView onCreate={() => setCreateOpen(true)} />
      </ShellFrame>
    )
  }

  const space = route.name === 'space' ? data.spaces.find((item) => item.id === route.spaceId) : undefined

  if (route.name !== 'space' || !space) {
    return (
      <ShellFrame
        activeSpaceId={undefined}
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        onCreate={() => setCreateOpen(true)}
        createOpen={createOpen}
        closeCreate={() => setCreateOpen(false)}
        title="Atlas"
      >
        <div className="pane-loading">正在打开场景…</div>
      </ShellFrame>
    )
  }

  return (
    <ShellFrame
      activeSpaceId={space.id}
      sidebarOpen={sidebarOpen}
      setSidebarOpen={setSidebarOpen}
      onCreate={() => setCreateOpen(true)}
      createOpen={createOpen}
      closeCreate={() => setCreateOpen(false)}
      title={space.name}
    >
      <SpacePage key={space.id} space={space} route={route} />
    </ShellFrame>
  )
}

function ShellFrame({
  activeSpaceId,
  sidebarOpen,
  setSidebarOpen,
  onCreate,
  createOpen,
  closeCreate,
  title,
  children,
}: {
  activeSpaceId?: string
  sidebarOpen: boolean
  setSidebarOpen: (value: boolean) => void
  onCreate: () => void
  createOpen: boolean
  closeCreate: () => void
  title: string
  children: ReactNode
}) {
  return (
    <div className="app">
      <CosmicBackdrop />
      <Sidebar activeSpaceId={activeSpaceId} onCreate={onCreate} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="main">
        <div className="mobile-bar">
          <IconButton label="打开菜单" onClick={() => setSidebarOpen(true)}>
            <Menu size={17} />
          </IconButton>
          <span className="mobile-title">{title}</span>
          <IconButton label="设置" onClick={() => navigate('#/settings')}>
            <Settings2 size={16} />
          </IconButton>
        </div>
        <div className="main-view">{children}</div>
      </main>
      <CreateSpaceModal open={createOpen} onClose={closeCreate} />
    </div>
  )
}

function Splash() {
  return (
    <div className="login">
      <div className="splash-inner">
        <img src="/atlas.svg" alt="Atlas" width={40} height={40} />
        <span>正在打开知识库…</span>
      </div>
    </div>
  )
}

function StartupError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="login">
      <div className="login-card">
        <img src="/atlas.svg" alt="Atlas" width={40} height={40} />
        <h1>连不上 Atlas 服务</h1>
        <p>{message}</p>
        <Button variant="primary" onClick={onRetry} icon={<RefreshCw size={14} />}>
          重试
        </Button>
        <span className="login-hint">确认后端已启动：npm run dev 或 npm start</span>
      </div>
    </div>
  )
}
