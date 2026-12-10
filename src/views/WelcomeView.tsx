import { useState } from 'react'
import { ArrowRight, BookOpen, Boxes, Layers, Plug, Sparkles, Terminal } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { useApp } from '../lib/app-context'
import { navigate, spacePath } from '../lib/router'
import { Button } from '../components/ui'
import { useToast } from '../components/Toast'

export function WelcomeView({ onCreate }: { onCreate: () => void }) {
  const { data, refresh } = useApp()
  const { toast } = useToast()
  const [loadingDemo, setLoadingDemo] = useState(false)

  const loadDemo = async () => {
    setLoadingDemo(true)
    try {
      const { space } = await api.demo()
      await refresh()
      toast('示例场景已就绪，去对话里试试', 'success')
      navigate(spacePath(space.id, 'chat'))
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setLoadingDemo(false)
    }
  }

  const hasProvider = (data?.providers.length ?? 0) > 0

  return (
    <div className="welcome">
      <div className="welcome-glow" />
      <div className="welcome-inner">
        <div className="welcome-eyebrow">
          <img src="/atlas.svg" alt="" width={18} height={18} />
          <span>KARPATHY-STYLE LLM WIKI · SELF HOSTED</span>
        </div>
        <h1>
          把资料，<em>编译</em>成 Wiki。
        </h1>
        <p className="welcome-lede">
          不是每次提问都从零检索，而是让大模型把你读过的资料整理成一份持续生长、互相链接的
          Wiki。提问时挂载它，答案带着引用回来。
        </p>

        {!hasProvider && (
          <div className="welcome-callout">
            <Plug size={16} />
            <div>
              <strong>先接上一个模型</strong>
              <span>任何 OpenAI 兼容接口：DeepSeek、OpenAI、Ollama、vLLM……</span>
            </div>
            <Button size="sm" onClick={() => navigate('#/settings')}>
              去配置
            </Button>
          </div>
        )}

        <div className="welcome-actions">
          <Button variant="primary" size="lg" onClick={onCreate} icon={<Sparkles size={16} />}>
            创建第一个场景
          </Button>
          <Button size="lg" loading={loadingDemo} onClick={loadDemo} icon={<ArrowRight size={16} />}>
            加载示例场景
          </Button>
        </div>

        <div className="welcome-grid">
          <div className="welcome-card">
            <Layers size={17} />
            <h3>像代码库一样维护知识</h3>
            <p>原始资料只读，Wiki 由模型增量重写，Schema 规定写作纪律。每一页都有出处。</p>
          </div>
          <div className="welcome-card">
            <Boxes size={17} />
            <h3>挂载即视角</h3>
            <p>同一场景下拆出多个 Wiki，提问时自由组合。挂「访谈」和挂「竞品」，答案不一样。</p>
          </div>
          <div className="welcome-card">
            <Plug size={17} />
            <h3>模型随时换</h3>
            <p>供应商、地址、Key、模型都在设置里切换；对话和摄入可以使用不同的模型。</p>
          </div>
          <div className="welcome-card">
            <Terminal size={17} />
            <h3>纯文件，随时迁走</h3>
            <p>
              一切都在 <code>data/</code>：Markdown + JSON。Git、Obsidian、rsync 直接可用，Linux
              服务器上一条 Docker 命令就能跑。
            </p>
          </div>
        </div>

        <div className="welcome-steps">
          <span><b>01</b> 丢进资料</span>
          <span className="welcome-arrow">→</span>
          <span><b>02</b> 模型规划并写作</span>
          <span className="welcome-arrow">→</span>
          <span><b>03</b> 挂载 Wiki 提问</span>
          <span className="welcome-arrow">→</span>
          <span><b>04</b> 答案回填 Wiki</span>
        </div>

        <div className="welcome-foot">
          <BookOpen size={13} />
          方法论来自 Andrej Karpathy 的「LLM Wiki」 · 数据目录 {data?.app.dataDir}
        </div>
      </div>
    </div>
  )
}
