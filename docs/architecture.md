# Atlas 架构说明

## 一句话

Atlas 是一个自托管的「LLM Wiki」Web 应用：资料被大模型编译成 Markdown Wiki，
提问时按需挂载 Wiki，模型基于索引 + 检索片段回答并给出引用。

## 进程与部署形态

```text
浏览器 (React SPA)
      │  /api/*  (JSON + SSE)
      ▼
Node.js / Express  ──────►  OpenAI 兼容接口 (chat/completions)
      │
      ▼
data/  (Markdown + JSON，纯文件)
```

- 单进程，无数据库、无 Redis、无外部检索服务。
- 前端由同一个 Express 进程托管（`dist/web`），因此部署时只需要一个端口。
- 所有状态都在 `data/`，复制目录即可迁移。

## 数据目录

```text
data/
├── config.json                     模型供应商 + 全局设置（含 API Key，权限 600）
├── .secret                         派生登录 Cookie 的随机密钥
├── spaces/<spaceId>/
│   ├── space.json                  场景元数据
│   └── wikis/<wikiId>/
│       ├── wiki.json               名称、描述、Schema
│       ├── index.md                自动生成的目录（Karpathy 方法论里的 index）
│       ├── log.md                  追加式操作日志
│       ├── pages/<slug>.md         Wiki 页面（frontmatter + Markdown）
│       ├── raw/<id>.md             原始资料（抽取文本 + 来源元数据）
│       ├── raw/files/<id>.<ext>    上传的原始文件（PDF/DOCX/PPTX/…）
│       └── raw/assets/<rawId>/     文档内嵌图片 + index.json
├── experts/<expertId>.json         专家配置 + 哈希后的 API Key
├── tmp/                            上传解析后的暂存（6 小时自动清理）
└── sessions/<sessionId>.json       对话历史
```

`pages/` + `index.md` + `log.md` 的布局刻意与 Obsidian 兼容，可以直接把某个
Wiki 目录当作 vault 打开；也可以单独 `git init` 获得版本历史。

## 服务端模块

| 文件 | 职责 |
| --- | --- |
| `server/index.ts` | Express 启动、静态托管、错误处理、优雅退出 |
| `server/routes.ts` | REST API + SSE（chat / ingest） |
| `server/store/config.ts` | 供应商、设置、密钥解析（`env:VAR`）、加密 Cookie |
| `server/wiki/store.ts` | 场景/Wiki/页面/原始资料的读写，index 与 log 重建 |
| `server/wiki/search.ts` | 分块 + 中英文分词 + BM25 + snippet |
| `server/wiki/context.ts` | 组装索引与证据片段，产出带编号的引用 |
| `server/llm/client.ts` | OpenAI 兼容客户端（流式 / 非流式 / 测试连接 / 拉模型） |
| `server/ingest.ts` | 两步摄入：分段规划 → 逐页写作 → 重建索引 |
| `server/extract/*` | PDF / DOCX / PPTX / XLSX / EPUB / ODT / HTML / Notebook 文本抽取 |
| `server/store/uploads.ts` | 上传暂存、原始文件归档、过期清理 |
| `server/extract/images.ts` | PDF / Office / EPUB 内嵌图片抽取（PDF 用 pdf.js operator list + 纯 JS PNG 编码） |
| `server/wiki/assets.ts` | 图片归档、鉴权访问、引用页面 → 图片的关联 |
| `server/wiki/lint.ts` | 断链、孤儿页、重复标题、索引漂移等体检 |
| `server/store/experts.ts` | 专家配置、API Key 签发/校验/吊销、调用统计 |
| `server/v1.ts` | OpenAI 兼容的 `/v1/models` 与 `/v1/chat/completions`（含 SSE） |
| `server/util/fetchPage.ts` | 网页抓取 + 正文抽取 + SSRF 防护 |

## 检索策略

刻意保持可解释，不引入向量库：

1. **导航层**：把每个挂载 Wiki 的 `index.md`（截断）放进系统提示；
2. **证据层**：页面向 H1–H3 分节、超长节再按段落切块；英文按词、中文按二元组分词，BM25 召回；
3. **引用层**：片段按 `[1] [2]` 编号，模型被要求只使用这些编号；
4. **预算**：`topK`、每 Wiki 片段数、上下文字符上限均可配置。

在几百页规模下，这比 embedding + 向量库更容易调试，也更符合
「index.md 就是导航」的原始方法论。

## 摄入流程

```text
原始文件（PDF / DOCX / PPTX / XLSX / EPUB / ODT / HTML / TXT…）
   │  ① 解析：抽取正文；原文件存入 raw/files/（不可变）
   ▼
② 分段：超过 24k 字符按段落切成最多 6 段
   ▼
③ 规划：每段让模型输出 JSON（页面 + 需要更新的旧页面），合并去重
   ▼
④ 写作：逐页生成 Markdown，失败单页不阻断整体
   ▼
⑤ 落盘：写 pages/*.md（frontmatter 由服务端生成）
   ▼
⑥ 记账：重建 index.md、追加 log.md、失效检索缓存
   │
   └─ 若上传的是 PDF/Office/EPUB，同时把内嵌图片存到 raw/assets/<rawId>/
```

上传走 `POST /api/extract`（原始字节，32MB 上限），返回抽取文本与一个暂存 token；
摄入时带上 token，原文件就会归档到 `raw/files/`。暂存文件 6 小时未使用会自动清理。

进度通过 SSE 实时推给前端（`stage` / `plan` / `page` / `done` / `error`）。

## 安全边界

- API Key 只存在服务端；列表接口只返回尾号。
- 可选 `ATLAS_PASSWORD`：HMAC Cookie 登录 + 登录限流。
- 网页抓取默认拒绝内网/回环地址（`ATLAS_ALLOW_PRIVATE_FETCH=1` 可放开）。
- 所有路径参数经过 `resolveInside` 校验，禁止穿越 `data/`。
- 上传限制 32MB；解析结果截断到 40 万字符；原始文件与抽取文本分开存放。
- 专家 API Key 只存 SHA-256 哈希，可吊销；`/v1` 用 Bearer Key 鉴权并开放 CORS，
  与页面登录密码体系隔离；专家停用即所有 Key 失效。
- 扫描版 PDF 不做 OCR；旧版 Office / RTF / 图片会返回明确的 415 提示。
- 专家 API 仅接受文本消息（不支持 tools / 图片输入），上游模型与检索预算由专家配置决定。
