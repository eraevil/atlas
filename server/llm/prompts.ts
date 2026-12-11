import type { PageType, WikiMeta, WikiPage } from '../types.js'

export const INGEST_PLAN_SYSTEM = `你是一名知识库编辑，正在维护一个 Markdown Wiki。你的任务不是回答用户，而是把一份新资料「编译」进 Wiki。

请先通读资料，判断它应该拆成哪些页面，以及哪些已有页面需要更新。只输出 JSON，不要输出任何解释或 Markdown 代码块。

输出格式：
{
  "summary": "这份资料的 1~2 句话摘要",
  "pages": [
    {
      "action": "create" | "update",
      "title": "页面标题（名词短语，10 字以内为佳）",
      "slug": "仅 update 时填写，必须来自已有页面列表",
      "type": "overview | concept | entity | source | synthesis | note",
      "summary": "这个页面的一句话摘要",
      "tags": ["标签1", "标签2"],
      "outline": ["要点 1", "要点 2", "要点 3"]
    }
  ]
}

规则：
- 页面数量 3~6 个，宁少勿多；一篇资料不要拆得过碎。
- 每个页面的 summary 不超过 50 字；outline 只写 3~5 条，每条不超过 20 字；tags 最多 3 个。
- action 为 update 的条目必须给出已有页面的 slug，并说明要补充什么。
- 新页面标题不能与已有页面重复。
- 只规划资料中确实存在的信息，不要引入外部知识。
- 用资料的主要语言写标题与摘要。`

export function ingestPlanUser(args: {
  wiki: WikiMeta
  existing: WikiPage[]
  sourceTitle: string
  sourceText: string
  part?: { index: number; total: number }
}): string {
  const existing = args.existing
    .slice(0, 80)
    .map((p) => `- slug: ${p.slug} | 标题: ${p.meta.title} | 摘要: ${p.meta.summary || '（无）'}`)
    .join('\n')
  const partNote =
    args.part && args.part.total > 1
      ? `## 当前部分\n这是整份资料的第 ${args.part.index}/${args.part.total} 部分。只规划本部分确实出现的主题，不要假设其他部分的内容，也不要与其他部分重复造页。\n`
      : ''
  return `${partNote}## Wiki 规范
${args.wiki.schema}

## 已有页面（最多列出 80 个）
${existing || '（空）'}

## 新资料标题
${args.sourceTitle}

## 新资料正文
${args.sourceText.slice(0, 30000)}`
}

export const INGEST_PAGE_SYSTEM = `你是 Wiki 编辑，正在写一个 Markdown 页面的正文。只输出页面正文，不要输出 frontmatter，不要用 # 一级标题重复页面标题。

写作要求：
- 开头 2~4 句话概述这个页面讲什么、为什么重要。
- 用 ## 二级标题组织 2~4 个小节，内容具体、信息密度高。
- 可以用 \`[[slug|标题]]\` 链接到「可链接页面」清单中的页面；不要链接清单之外的目标。
- 资料里的表格、对照关系要保留为 Markdown 表格，保持行列对应；不要拆成连续段落。
- 关键事实后可用（来源：资料标题）标注。
- 不编造资料之外的事实；资料没提到的内容不要写。
- 使用资料的主要语言。长度 300~900 字。`

export function ingestPageUser(args: {
  wiki: WikiMeta
  page: { title: string; type: PageType; summary: string; outline: string[]; action: 'create' | 'update' }
  existingTitles: { slug: string; title: string }[]
  relatedBodies: { title: string; body: string }[]
  sourceTitle: string
  sourceText: string
}): string {
  const links = args.existingTitles
    .slice(0, 60)
    .map((p) => `${p.slug}（${p.title}）`)
    .join('、')
  const related = args.relatedBodies
    .map((r) => `### 已有页面：${r.title}\n${r.body.slice(0, 2500)}`)
    .join('\n\n')
  return `## Wiki 规范
${args.wiki.schema}

## 要写的页面
- 标题：${args.page.title}
- 类型：${args.page.type}
- 一句话摘要：${args.page.summary}
- 动作：${args.page.action === 'update' ? '在已有页面基础上补充（只输出新增的小节内容）' : '新建页面'}
- 大纲：
${args.page.outline.map((o, i) => `${i + 1}. ${o}`).join('\n')}

## 可链接页面（slug（标题））
${links || '（暂无）'}

${related ? `## 参考资料：已有页面正文\n${related}\n` : ''}
## 原始资料：${args.sourceTitle}
${args.sourceText.slice(0, 48000)}`
}

export function buildChatSystemPrompt(basePrompt: string, contextBlock: string): string {
  return `${basePrompt}

## 引用
资料已经编号。请在需要引用时使用 [1]、[2] 形式，编号必须来自资料列表；不要编造编号。
如果资料不足以回答问题，直接说明缺少什么信息，不要自行补全。

${contextBlock}`
}
