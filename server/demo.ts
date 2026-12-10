import type { PageType, SpaceSummary } from './types.js'
import { emptyMeta } from './wiki/frontmatter.js'
import {
  appendLog,
  createSpace,
  createWiki,
  deleteWiki,
  listSpaces,
  rebuildIndex,
  writePageRaw,
} from './wiki/store.js'

type DemoPage = { slug: string; title: string; summary: string; type: PageType; tags: string[]; body: string }

const METHOD_PAGES: DemoPage[] = [
  {
    slug: 'overview',
    title: 'LLM Wiki 是什么',
    summary: '让大模型把资料「编译」成一份持续生长的 Markdown Wiki，而不是每次提问都从零检索。',
    type: 'overview',
    tags: ['方法论', '总览'],
    body: `LLM Wiki 是 Andrej Karpathy 提出的一种个人知识库做法：原始资料保持不动，大模型阅读资料后，增量地写出一份结构化、互相链接的 Markdown Wiki。你负责找资料和提问，模型负责摘要、交叉引用、归档和更新。

## 与普通 RAG 的区别

普通 RAG 每次提问都要重新切块、检索、拼答案，知识不会累积。LLM Wiki 把「理解」沉淀成了文件：新资料进来时，模型会更新已有页面、标注矛盾、补上交叉引用，于是下一次提问读到的是已经被消化过的知识。

## 两个特殊文件

- [[index-log|索引与日志]]：\`index.md\` 是目录，\`log.md\` 是时间线。
- Wiki 目录本身就是一个 git 仓库，天然有版本历史。

## 往下读

- [[three-layers|三层架构]]
- [[operations|摄入、查询、巡检]]
- [[why-it-works|为什么 LLM Wiki 有效]]`,
  },
  {
    slug: 'three-layers',
    title: '三层架构',
    summary: '原始资料 → Wiki → Schema，三层各司其职。',
    type: 'concept',
    tags: ['架构'],
    body: `一份健康的 LLM Wiki 由三层组成，边界清晰：

## 原始资料（raw）
你的剪藏、论文、会议记录、聊天导出。**只读**，是事实的唯一来源。Atlas 把它们放在 \`raw/\` 目录，模型永远不修改它们。

## Wiki
模型生成的 Markdown 页面，放在 \`pages/\`。摘要、实体页、概念页、对比、综述都在这一层。人只读，模型来写。

## Schema
一份告诉模型「这个 Wiki 怎么组织、摄入时按什么流程走」的规范文件，见 [[schema-page|Schema：给模型的操作手册]]。它随领域一起演进，是让模型成为守纪律的编辑、而不是普通聊天机器人的关键。

三层的关系是单向的：资料 → Wiki，Schema 约束 Wiki 的写法。原始资料永远不会被改写。`,
  },
  {
    slug: 'operations',
    title: '摄入、查询、巡检',
    summary: 'Ingest 把资料编译进 Wiki；Query 带引用地回答；Lint 定期体检。',
    type: 'concept',
    tags: ['工作流'],
    body: `LLM Wiki 只有三个核心动作，Atlas 把三个动作都做成了按钮。

## 摄入 Ingest
丢进一份资料，模型先规划「拆成哪几页、更新哪些旧页」，再逐页写作，最后更新 [[index-log|索引与日志]]。一份资料通常会动到五到十个页面。

## 查询 Query
在对话里挂载 Wiki，模型先读索引，再检索相关段落，最后给出带 \`[1]\` 引用的答案。好的回答可以一键沉淀回 Wiki。

## 巡检 Lint
检查断链、孤儿页面、重复标题、过短页面、索引漂移。这些问题人很难长期维护，模型却可以每次都跑一遍。

> 维护知识库最累的从来不是阅读，而是记账。记账交给模型，你只负责判断。`,
  },
  {
    slug: 'index-log',
    title: '索引与日志',
    summary: 'index.md 负责「有什么」，log.md 负责「发生了什么」。',
    type: 'concept',
    tags: ['约定'],
    body: `两个约定俗成的文件，让 Wiki 在几百页规模下依然可导航：

## index.md
按类型分组的目录，每条是 \`- [[slug|标题]] — 一句话摘要\`。模型回答前先读它，再决定钻进哪些页面。Atlas 在每次保存页面后自动重建。

## log.md
只追加的时间线，条目以固定前缀开头，方便 grep：

\`\`\`bash
grep "^## \\[" log.md | tail -5
\`\`\`

Atlas 的摄入流程会自动写入 \`ingest\` 条目，记录原始资料、新建和更新了哪些页面。

## 为什么不用向量库

在几百页的量级，索引 + BM25 已经够用，而且行为完全可解释。Atlas 默认就是这条路线，没有隐藏的 embedding 服务。`,
  },
  {
    slug: 'schema-page',
    title: 'Schema：给模型的操作手册',
    summary: '每个 Wiki 都可以有自己的写作规范，摄入时会完整交给模型。',
    type: 'concept',
    tags: ['Schema', '提示词'],
    body: `Schema 是 [[three-layers|三层架构]] 里的第三层，通常是一份 Markdown 文件（在 Obsidian 工作流里常叫 \`CLAUDE.md\` 或 \`AGENTS.md\`）。

它回答三个问题：

1. 这个 Wiki 收录什么、不收录什么？
2. 页面怎么命名、怎么开头、怎么分节、怎么引用来源？
3. 摄入一份新资料时，按什么步骤执行？

Atlas 在「Wiki 设置」里为每个 Wiki 保存一份 Schema，每次摄入都会把它和资料一起交给模型。领域变了，改 Schema 比改代码有效得多。`,
  },
  {
    slug: 'why-it-works',
    title: '为什么 LLM Wiki 有效',
    summary: '关键洞察：知识的维护成本被压到接近零，于是知识库终于能长期存活。',
    type: 'synthesis',
    tags: ['洞察'],
    body: `人类放弃 Wiki，通常不是因为不会读，而是因为维护太贵：改一个概念要同步十几个页面，忘记更新交叉引用，旧结论没人清理。

模型恰好擅长这种「记账」：它不会烦、不会忘、一次能改十五个文件。于是 Wiki 的维护成本被压到接近零，知识的复利开始出现。

这和 Vannevar Bush 在 1945 年提出的 Memex 一脉相承：私人的、被精心策展的文档集合，文档之间的「联想路径」和文档本身一样值钱。Bush 没解决的是谁来维护，[[overview|LLM Wiki]] 把这个问题交给了模型。

## 人的位置

- 策展：决定什么值得进入资料库
- 提问：用问题逼出 Wiki 的空白
- 判断：检查模型的综合是否可信

其余的交出去。`,
  },
  {
    slug: 'obsidian',
    title: 'Obsidian 兼容',
    summary: 'Wiki 目录就是普通 Markdown + [[双链]]，可以直接用 Obsidian 打开。',
    type: 'note',
    tags: ['工具'],
    body: `Atlas 的 Wiki 目录结构刻意保持朴素：

\`\`\`text
pages/*.md      普通 Markdown，带 YAML frontmatter
index.md        目录
log.md          时间线
raw/*.md        原始资料
\`\`\`

所以你可以把 \`data/spaces/.../wikis/...\` 直接作为一个 Obsidian vault 打开，用图谱视图观察页面之间的连接，用 Dataview 查询 frontmatter。

也可以直接把这个目录 \`git init\`，获得完整的版本历史——[[index-log|索引与日志]] 之外，Git 是第三层安全网。`,
  },
]

const GUIDE_PAGES: DemoPage[] = [
  {
    slug: 'quickstart',
    title: 'Atlas 快速上手',
    summary: '三步：配模型 → 建场景 → 挂 Wiki 提问。',
    type: 'overview',
    tags: ['指南'],
    body: `欢迎使用 Atlas。它把 Karpathy 的 [[overview|LLM Wiki]] 方法论做成了一个可以自己部署的 Web 应用。

## 1. 配置模型
在「设置 → 模型供应商」里填 Base URL、API Key 和模型名。任何 OpenAI 兼容接口都可以：DeepSeek、OpenAI、Moonshot、通义、Ollama、vLLM……

## 2. 建一个场景
场景（Space）对应你的一个使用情境：工作、读论文、做产品调研。一个场景里可以放多个 Wiki，比如「竞品」「用户访谈」「技术方案」。见 [[scene|按场景划分知识库]]。

## 3. 挂载并提问
进入对话，勾选要挂载的 Wiki，提问。模型会先读索引、检索片段，再给出带引用的答案。见 [[mount|挂载 Wiki 提问]]。

想先要一点内容？这个示例场景已经预置了两份 Wiki，直接去「对话」里问它「LLM Wiki 和 RAG 的区别是什么」试试。`,
  },
  {
    slug: 'configure',
    title: '配置模型供应商',
    summary: '填 Base URL 和 Key，点「测试连接」，可以配多个随时切换。',
    type: 'note',
    tags: ['指南', '模型'],
    body: `Atlas 不绑定任何厂商，只要求接口兼容 \`POST /chat/completions\`。

## Base URL 怎么写
- DeepSeek：\`https://api.deepseek.com/v1\`
- OpenAI：\`https://api.openai.com/v1\`
- Ollama：\`http://127.0.0.1:11434/v1\`（Key 随便填）
- vLLM / LM Studio：\`http://127.0.0.1:8000/v1\`

## 多个供应商
可以同时配置多个，对话页顶部随时切换。摄入和对话可以用不同模型：摄入建议用长上下文、写作能力强的模型。

## Key 放在哪
默认存在服务端 \`data/config.json\`，不会发送到浏览器。也可以写成 \`env:DEEPSEEK_API_KEY\`，从环境变量读取，适合服务器部署。`,
  },
  {
    slug: 'mount',
    title: '挂载 Wiki 提问',
    summary: '对话时勾选一个或多个 Wiki，模型只基于挂载内容回答并标注引用。',
    type: 'note',
    tags: ['指南', '对话'],
    body: `「挂载」是 Atlas 的核心动作：同一个场景里的不同 Wiki 可以组合出不同的回答视角。

## 背后发生了什么
1. 读取每个挂载 Wiki 的 \`index.md\`，作为导航地图；
2. 用 BM25 检索最相关的段落（中文按二元组切分）；
3. 把索引和片段编号后放进系统提示；
4. 模型用 \`[1]\`、\`[2]\` 标注来源。

## 引用可以点
回答里的编号对应右侧「来源」面板，点开可以看到原文片段，并直接跳到 Wiki 页面。

## 没挂载也能聊
不选任何 Wiki 时就是普通对话，但那样就失去知识库的意义了——[[scene|按场景划分知识库]] 就是为了让你随时知道该挂什么。`,
  },
  {
    slug: 'ingest',
    title: '摄入一份资料',
    summary: '粘贴文本、上传 Markdown 或抓取网页，模型会规划页面、逐页写作、重建索引。',
    type: 'note',
    tags: ['指南', '摄入'],
    body: `打开场景的「摄入」页，选择目标 Wiki，然后：

1. **粘贴**：把文章、会议记录直接贴进来；
2. **上传**：支持 \`.md\` / \`.txt\`；
3. **抓取网页**：填 URL，Atlas 会抽取正文。

点击「开始摄入」后，模型分两步工作：**先规划**（拆成哪几个页面、更新哪些已有页面），**再逐页写作**。整个过程实时显示进度，失败的单页会跳过而不是中断全部。

摄入结束后会自动重建 \`index.md\`、追加 \`log.md\`，原始资料保存在 \`raw/\` 里可追溯。

> 建议一次摄入一份资料，并在结束后读一遍生成的页面，必要时手动改。人策展，模型维护。`,
  },
  {
    slug: 'backup',
    title: 'Git 与备份',
    summary: '整个 data/ 目录就是知识库，复制即可迁移；Wiki 目录可以单独 git 管理。',
    type: 'note',
    tags: ['指南', '运维'],
    body: `Atlas 的所有状态都在 \`data/\` 下：

\`\`\`text
data/
  config.json          模型供应商（含 Key，注意保密）
  spaces/<id>/          场景
    wikis/<id>/pages/   Wiki 页面
  sessions/             对话历史
\`\`\`

## 迁移到服务器
把项目目录和 \`data/\` 一起拷过去，\`npm ci && npm run build && npm start\` 即可。也可以直接用仓库里的 Dockerfile。

## 版本管理
- 应用代码在项目根目录 \`git\` 管理；
- \`data/\` 默认被忽略，避免把 Key 和私人知识提交上去；
- 如果需要版本历史，进入某个 Wiki 目录单独 \`git init\`，它天然就是一个 Markdown 仓库。`,
  },
  {
    slug: 'scene',
    title: '按场景划分知识库',
    summary: '场景 = 一个使用情境，Wiki = 场景内可独立挂载的知识域。',
    type: 'concept',
    tags: ['指南', '信息架构'],
    body: `Atlas 的信息架构只有两层，刻意保持简单：

## 场景 Space
一个使用情境，比如「产品调研」「读论文」「团队文档」。场景之间完全隔离，可以给不同的人用。

## Wiki
场景内的知识域，可以独立挂载、独立摄入、独立设 Schema。例如「产品调研」场景下：

- \`竞品\`：竞品功能、定价、版本动态
- \`用户访谈\`：访谈记录提炼出的需求与人物画像
- \`技术方案\`：内部架构与选型记录

提问时只挂 \`用户访谈\`，答案会更聚焦；同时挂 \`竞品\` + \`用户访谈\`，模型就能做交叉分析。这正是 [[mount|挂载]] 的意义。

## 什么时候拆新 Wiki
当两个主题的资料开始互相干扰检索、或者需要不同的写作规范时，就该拆了。`,
  },
]

export async function createDemoSpace(): Promise<SpaceSummary> {
  const spaces = await listSpaces()
  const found = spaces.find((s) => s.name.startsWith('示例'))
  if (found) return found

  const space = await createSpace({
    name: '示例 · LLM Wiki',
    description: '用 Karpathy 的 LLM Wiki 方法做个人知识库：方法论 + Atlas 使用指南',
    color: '#e2b45c',
  })

  // Replace the default wiki with the two curated demo wikis.
  for (const wiki of space.wikis) await deleteWiki(space.id, wiki.id)
  const method = await createWiki(space.id, {
    name: '方法论',
    description: 'LLM Wiki 的核心思想、架构与工作流',
    color: '#7aa2f7',
  })
  const guide = await createWiki(space.id, {
    name: '使用指南',
    description: 'Atlas 的配置、挂载、摄入与备份',
    color: '#8fce9a',
  })

  const now = new Date().toISOString()
  const put = async (wikiId: string, page: DemoPage) => {
    const meta = emptyMeta(page.title)
    meta.summary = page.summary
    meta.type = page.type
    meta.tags = page.tags
    meta.created = now
    meta.updated = now
    await writePageRaw(space.id, wikiId, page.slug, meta, page.body)
  }

  for (const page of METHOD_PAGES) await put(method.id, page)
  for (const page of GUIDE_PAGES) await put(guide.id, page)

  await rebuildIndex(space.id, method.id)
  await rebuildIndex(space.id, guide.id)
  await appendLog(space.id, method.id, { action: 'seed', title: '示例场景初始化', lines: [`导入 ${METHOD_PAGES.length} 个页面`] })
  await appendLog(space.id, guide.id, { action: 'seed', title: '示例场景初始化', lines: [`导入 ${GUIDE_PAGES.length} 个页面`] })

  const refreshed = await listSpaces()
  return refreshed.find((s) => s.id === space.id) ?? space
}
