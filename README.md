<div align="center">
  <img src="docs/screenshots/home.jpg" alt="Atlas — 会呼吸的知识云" width="100%" />
</div>

<h1 align="center">Atlas</h1>

<p align="center">
  <a href="https://github.com/eraevil/atlas/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/eraevil/atlas/actions/workflows/ci.yml/badge.svg" /></a>
</p>

<p align="center">
  <strong>把资料「编译」成可以对话的 Wiki，而不是每次提问都从零检索。</strong><br/>
  一个自托管的个人 / 团队知识库：多模型、多场景、按需挂载 Wiki、答案带引用。
</p>

<p align="center">
  <code>Node 20+</code> · <code>React + Express</code> · <code>纯 Markdown 存储</code> · <code>Docker / systemd 可部署</code> · <code>OpenAI 兼容接口</code>
</p>

---

## 这是什么

Atlas 是 [Andrej Karpathy 的 LLM Wiki 方法论](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) 的一个完整工程实现：

> 不要每次提问都重新切块、检索、拼答案。让大模型把资料增量地写进一份持久、互链的 Markdown Wiki，
> 提问时挂载它，答案带着出处回来。

在 Atlas 里：

- **资料是只读的**（`raw/`），模型不会改动原始来源；
- **Wiki 由模型维护**（`pages/` + `index.md` + `log.md`），你只读、只策展；
- **Schema 规定写作纪律**，每个 Wiki 可以有自己的规范；
- **挂载决定视角**：同一场景下拆多个 Wiki，提问时自由组合；
- **模型随时换**：DeepSeek、OpenAI、Ollama、vLLM……只要兼容 `/chat/completions`。
- **多格式资料**：PDF、Word、PPT、Excel、EPUB、ODT、HTML、Markdown、CSV、JSON、Jupyter 直接上传，原始文件一并归档。
- **文档图片**：自动抽出文档里的插图，回答和 Wiki 页面里可以直接看到、放大、下载。
- **专家 API**：把任意 Wiki 组合打包成「专家」，生成独立 Key，用 OpenAI 兼容接口对外提供带引用的问答。

一切状态都是 `data/` 下的 Markdown 和 JSON：可以直接 `git`、`rsync`、用 Obsidian 打开。

## 界面

首页是左右分栏：左侧是一句关于知识生长的 slogan、入口和轻量统计，右侧是一颗会呼吸的知识云。云团由不同颜色的数据簇组成，簇内是细密的白色网络，外围漂浮着光尘；整颗云团缓慢涨缩，粒子各自流动，也可以拖拽旋转。

所有页面共享同一套深空背景：星云缓慢漂移，星星会呼吸闪烁，偶尔有流星划过，还有向上漂浮的星尘；玻璃质感的侧栏和面板让对话、Wiki、摄入、体检、设置与系统管理保持同一套视觉语言。

| 对话：挂载 Wiki，答案带编号引用 | Wiki：索引、页面与双链 |
| --- | --- |
| ![对话](docs/screenshots/chat.jpg) | ![Wiki](docs/screenshots/wiki.jpg) |
| **摄入：规划 → 逐页写作 → 重建索引** | **设置：多个供应商随时切换** |
| ![摄入](docs/screenshots/ingest.jpg) | ![设置](docs/screenshots/settings.jpg) |

## 核心概念

```text
场景 Space ──┬── Wiki「竞品」   ── pages/*.md + index.md + log.md
（使用情境）  ├── Wiki「用户访谈」
             └── Wiki「技术方案」
```

| 概念 | 含义 |
| --- | --- |
| **场景 Space** | 最高层隔离：工作、读论文、产品调研各一个，互不干扰 |
| **Wiki** | 场景内可独立挂载、独立摄入、独立设 Schema 的知识域 |
| **挂载 Mount** | 提问时勾选哪些 Wiki；模型只依据挂载内容回答 |
| **Schema** | 随摄入一起交给模型的写作规范：收录什么、怎么分节、怎么引用 |
| **index.md** | 自动生成的目录，模型回答前先读它导航 |
| **log.md** | 追加式操作时间线，可用 `grep "^## \["` 解析 |

## 快速开始

要求：**Node.js ≥ 20.11**（推荐 22 LTS）。

```bash
git clone https://github.com/eraevil/atlas.git atlas-wiki
cd atlas-wiki
npm install
npm run dev
```

打开 <http://127.0.0.1:5173>，然后：

1. 点「模型与设置 → 添加供应商」，填一个 OpenAI 兼容接口；
2. 点「加载示例场景」，先感受一下挂载问答；
3. 或者「创建第一个场景」，去「摄入」丢一篇资料。

生产模式：

```bash
npm run build
npm start          # http://127.0.0.1:8787
```

> 第一次启动会在项目下创建 `data/`。它已被 `.gitignore` 忽略，避免把 Key 和私人知识提交进仓库。

## 配置模型

Atlas 只要求接口兼容 `POST {baseUrl}/chat/completions`。常见配置：

| 服务 | Base URL | 模型示例 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` / `deepseek-reasoner` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` / `gpt-4.1` |
| Moonshot | `https://api.moonshot.cn/v1` | `moonshot-v1-32k` |
| 阿里百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| Ollama（本地） | `http://127.0.0.1:11434/v1` | `qwen2.5:14b` |
| vLLM（本地） | `http://127.0.0.1:8000/v1` | 以你的部署为准 |
| LM Studio | `http://127.0.0.1:1234/v1` | 以你的部署为准 |

- 可以同时配置多个供应商，对话页和摄入页都能切换；
- Key 只保存在服务端（`data/config.json`，权限 600），列表接口只回传尾号；
- 也可以用环境变量：把 Key 填成 `env:DEEPSEEK_API_KEY`，服务端会从环境变量读取；
- 本地模型不需要真实 Key，随便填一个占位值即可。

## 使用流程

### 1. 建场景，拆 Wiki

场景是隔离边界，Wiki 是挂载单位。比如「产品调研」场景下：

- `竞品`：功能、定价、版本动态
- `用户访谈`：需求、人物画像、原话
- `技术方案`：架构、选型、踩坑

### 2. 摄入资料

「摄入」支持上传文件、粘贴文本、抓取网页正文。文件会先在服务端解析成文本，再走两步摄入：

1. **解析**：PDF / Office / EPUB 等格式抽取正文，原始文件存入 `raw/files/`；
2. **规划**：模型读完资料，输出 3~8 个页面 + 需要更新的已有页面（JSON）；
3. **写作**：逐页生成 Markdown，失败单页会跳过而不是中断全部；
4. **记账**：重建 `index.md`、追加 `log.md`，原始资料存进 `raw/` 可追溯。

长文档会自动按段落切成最多 6 段、每段 24k 字符分别规划，再把页面合并去重，避免只读到开头。
进度实时显示。建议一次一份资料，摄入后读一遍生成的页面——**人策展，模型维护**。

### 3. 挂载提问

在对话页勾选 Wiki 后提问。服务端会：

1. 读取挂载 Wiki 的 `index.md` 作为导航；
2. 用 BM25（中文按二元组分词）检索相关段落；
3. 编号后放入系统提示，要求模型用 `[1] [2]` 引用；
4. 前端把编号变成可点的来源卡片，可跳转到原页面。

### 4. 体检

「体检」会检查断链、孤儿页、重复标题、过短页面、索引漂移、原始资料缺失。
很多问题来自手写或模型幻觉，定期跑一次比人工翻页可靠。

## 系统管理

左侧「系统管理」可以修改站点名称、侧边栏副标题、首页标题与副标题、站点描述、版权声明、备案号和联系邮箱。配置写在 `data/config.json` 的 `site` 字段，保存后立即应用到侧边栏、首页、浏览器标题和页面描述。

页面上只显示相对路径 `data/`，不会暴露服务器上的绝对路径。

![系统管理](docs/screenshots/admin.jpg)

## 支持的资料格式

| 类型 | 扩展名 | 解析行为 |
| --- | --- | --- |
| PDF | `.pdf` | 提取文本层；扫描件会明确提示（不做 OCR） |
| Word | `.docx` | 段落、标题、列表、表格；旧版 `.doc` 请先另存 |
| PowerPoint | `.pptx` | 每页文字 + 演讲备注 |
| Excel | `.xlsx` / `.xlsm` | 每个工作表转 TSV，最多 2000 行/表、30 个表 |
| EPUB | `.epub` | 按 spine 顺序抽取章节 |
| ODT | `.odt` | 标题、段落、表格 |
| HTML | `.html` / `.htm` / `.xhtml` | 去脚本、导航后抽取正文 |
| Markdown / 文本 | `.md` `.markdown` `.txt` `.log` `.org` `.rst` `.tex` `.yaml` `.yml` `.xml` | 自动识别 UTF-8 / UTF-16 / GB18030 |
| CSV / TSV | `.csv` / `.tsv` | 原样作为文本摄入 |
| JSON | `.json` | 格式化后摄入（JSONL 也可） |
| Jupyter | `.ipynb` | Markdown 单元 + 代码 + 文本输出 |

限制与行为：

- 单文件 ≤ **32MB**，抽取文本上限约 **40 万字符**，超限会在界面提示；
- 原始文件保存在 `raw/files/<id>.<ext>`，可在「原始资料」里下载核对；
- 一次可以选择多个文件排队，仍然逐份摄入，符合「一次一份、保持参与」的用法；
- **扫描版 PDF 和图片暂不支持 OCR**；旧版 `.doc` / `.ppt` / `.xls` 与 RTF 会给出明确提示；
- Excel 的日期可能显示为序列号，公式只取缓存值。

### 文档里的图片

摄入 PDF / Word / PPT / Excel / EPUB 时，服务端会把内嵌图片抽出来，按原始资料归档到
`raw/assets/<rawId>/`，并用受登录保护的路由按需提供：

- **回答里**：只要答案引用的页面来自带图片的资料，图片会以缩略图形式跟在回答下方；
  如果问题本身在问图（「这张图说明了什么」「flowchart」等），即使没检索到文字片段，也会回退展示挂载 Wiki 的图片；
- **Wiki 页面里**：每个页面底部有「来源图片」，来源资料带图时自动出现；
- 点击缩略图可以放大查看、下载原图；
- 已经摄入过的旧资料，可以在「原始资料」右侧点图片按钮，从归档的原文件补抽图片，无需重新摄入；
- 单份资料最多抽取 24 张图、单张 ≤ 6MB，过小（<48px）的图标会跳过。

> 注意：图片是**展示**，不是**理解**。当前接入的文本模型看不到图片内容，只会根据文字作答；
> 如果希望模型真正「看懂」图表，需要换成支持视觉输入的模型（可作为下一步扩展）。

## 把专家开放成 API

任何能调用大模型的地方（Dify、LangChain、OpenAI SDK、你自己的后端），都可以把你的知识库当成一个「模型」来用。

![专家列表](docs/screenshots/experts.jpg)

### 1. 创建专家

侧边栏「专家 API → 新建专家」：

- **挂载 Wiki**：可以只挂一个，也可以把多个场景的 Wiki 组合成「复合专家」；
- **系统提示词**：定义角色、语气和边界（留空用全局默认）；
- **上游模型**：选供应商和模型，留空跟随全局默认；
- 可选：单独设置召回片段数、上下文预算，给专家更窄或更宽的资料面。

保存后点「API 接入」生成 Key。Key **只显示一次**，服务端只保存 SHA-256 哈希。

![API 接入与 Key](docs/screenshots/expert-api.jpg)

### 2. 像调用大模型一样调用

```text
Base URL   http://<你的服务器>:8787/v1
Model      product-research        # 专家创建时设置的模型 ID
Header     Authorization: Bearer atlas-xxxxxxxx
```

查询可用模型：

```bash
curl http://127.0.0.1:8787/v1/models \
  -H "Authorization: Bearer atlas-xxxx"
```

对话：

```bash
curl http://127.0.0.1:8787/v1/chat/completions \
  -H "Authorization: Bearer atlas-xxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "product-research",
    "messages": [{"role": "user", "content": "竞品 A 和 B 的差异是什么？"}],
    "stream": false
  }'
```

OpenAI Python SDK 直接可用：

```python
from openai import OpenAI

client = OpenAI(base_url="http://127.0.0.1:8787/v1", api_key="atlas-xxxx")

resp = client.chat.completions.create(
    model="product-research",
    messages=[{"role": "user", "content": "用户访谈里最常提到的三个痛点？"}],
)
print(resp.choices[0].message.content)
print(resp.model_dump()["atlas"]["citations"])
```

也支持 `"stream": true` 的标准 SSE 流，OpenAI SDK / Dify / LangChain 的流式调用无需改造。

### 3. 响应里的引用

标准 OpenAI 结构之外，多一个 `atlas` 字段（流式响应的最后一个 chunk 里也有）：

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "model": "product-research",
  "choices": [{ "index": 0, "message": { "role": "assistant", "content": "……[1]" }, "finish_reason": "stop" }],
  "usage": { "prompt_tokens": 1200, "completion_tokens": 300, "total_tokens": 1500 },
  "atlas": {
    "expert": { "id": "exp_xxx", "slug": "product-research", "name": "产品调研专家" },
    "citations": [
      { "index": 1, "wikiName": "竞品情报", "title": "竞品 A", "heading": "定价", "excerpt": "……", "score": 8.21 }
    ],
    "context": { "chars": 14200, "pages": 5, "wikis": 3 }
  }
}
```

### 4. Key 与安全

- 每个专家最多 10 个有效 Key，可单独吊销；吊销后立即失效；
- 专家「停用」后，所有 Key 调用返回 401；
- Key 哈希存储，界面只显示前缀；生成时请立刻保存；
- `/v1` 使用 Bearer Key 鉴权，不走页面登录密码；不要把 Key 放进前端代码；
- CORS 已对 `/v1` 开放，方便浏览器/低代码平台直接连接；
- 没有内置按 Key 限流，公网部署建议在 Nginx/网关层加限流；
- 目前是**纯文本对话接口**：不支持 tools/function calling、图片输入；上游模型由专家配置决定。

## 部署到 Linux

### 方式一：Docker Compose（推荐）

```bash
cp deploy/atlas.env.example .env     # 可选，主要用来设 ATLAS_PASSWORD
docker compose up -d --build
```

- 访问 `http://服务器IP:8787`；
- `./data` 挂载到容器 `/app/data`，备份/迁移只需拷这个目录；
- 镜像内只装 `express` 和 `js-yaml` 两个运行时依赖，前端已打包成静态文件。

### 方式二：systemd + Node

```bash
sudo useradd -r -s /usr/sbin/nologin atlas
sudo mkdir -p /opt/atlas && sudo chown atlas:atlas /opt/atlas

git clone https://github.com/eraevil/atlas.git /opt/atlas
cd /opt/atlas
npm ci
npm run build
npm prune --omit=dev

sudo cp deploy/atlas.service /etc/systemd/system/atlas.service
sudo cp deploy/atlas.env.example /etc/atlas.env
sudo chmod 600 /etc/atlas.env       # 改掉 ATLAS_PASSWORD
sudo systemctl daemon-reload
sudo systemctl enable --now atlas
sudo journalctl -u atlas -f
```

### Nginx 反向代理（SSE 必须关 buffering）

```nginx
server {
    listen 80;
    server_name wiki.example.com;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;

        proxy_buffering off;        # 聊天和摄入是 SSE 流
        proxy_read_timeout 600s;    # 摄入可能跑几分钟
    }
}
```

HTTPS 可以用 `certbot --nginx` 一键签发。启用 HTTPS 后登录 Cookie 会自动带 `Secure`。

### 安全建议

- 公网访问务必设置 `ATLAS_PASSWORD`（登录限流 10 次/分钟）；
- 只对外开放 8787 或前面的 Nginx，不要直接暴露 Node 调试端口；
- 抓取网页默认禁止内网/回环地址；确有需要再设 `ATLAS_ALLOW_PRIVATE_FETCH=1`。

## 数据、备份与迁移

```text
data/
├── config.json                    模型供应商与全局设置（含 Key）
├── spaces/<id>/wikis/<id>/
│   ├── pages/*.md                 Wiki 页面
│   ├── raw/*.md                   原始资料（抽取文本 + 元数据）
│   ├── raw/files/*               上传的原始文件（PDF/DOCX/…）
│   ├── raw/assets/<rawId>/       从文档抽出的图片 + index.json
│   ├── index.md / log.md
│   └── wiki.json
└── sessions/*.json                对话历史
```

- **备份**：`./scripts/backup.sh`（默认输出到 `backups/`），或直接 `tar -czf` 整个 `data/`；
- **迁移**：把项目 + `data/` 拷到新机器，`npm ci && npm run build && npm start`；
- **版本管理**：进入 `data/spaces/.../wikis/...` 单独 `git init`，Wiki 目录本身就是 Markdown 仓库；
- **Obsidian**：把某个 Wiki 目录作为 vault 打开，`[[双链]]` 和 frontmatter 都可用。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，服务器上设 `0.0.0.0` |
| `PORT` | `8787` | 端口 |
| `DATA_DIR` | `./data` | 数据目录 |
| `ATLAS_PASSWORD` | 空 | 设置后启用登录；空表示不鉴权 |
| `ATLAS_SECRET` | 自动生成 | 派生登录 Cookie 的密钥，多实例需一致 |
| `ATLAS_ALLOW_PRIVATE_FETCH` | 空 | 设为 `1` 允许抓取内网网页 |
| `WEB_DIST` | `dist/web` | 前端产物目录（一般不用改） |

前端开发时 Vite 通过 `ATLAS_API`（默认 `http://127.0.0.1:8787`）代理 `/api`。

## 开发

```bash
npm run dev          # API + Vite HMR
npm run typecheck    # server + web
npm test             # node:test 单元测试（frontmatter / 分词 / 路径安全）
```

联调不需要真实模型：

```bash
npm run mock:llm                     # 模拟 OpenAI 兼容服务，127.0.0.1:9911
npm run dev                          # 另开一个终端
# 在设置里添加 Base URL = http://127.0.0.1:9911/v1，Key 随便填
```

或者跑完整链路测试（先启动 server 与 mock）：

```bash
BASE=http://127.0.0.1:8787 MOCK=http://127.0.0.1:9911 npm run e2e
```

架构细节见 [docs/architecture.md](docs/architecture.md)。

## 目录结构

```text
server/            Express API、检索、摄入、存储、LLM 客户端
  ├── index.ts     启动入口
  ├── routes.ts    REST + SSE
  ├── v1.ts        OpenAI 兼容的专家 API（/v1）
  ├── ingest.ts    两步摄入流水线（长文自动分段）
  ├── extract/     PDF / Office / EPUB / HTML / Notebook 解析 + 文档图片抽取
  ├── llm/         OpenAI 兼容客户端与提示词
  ├── wiki/        页面存储、BM25、上下文、体检
  └── store/       配置、会话、专家、上传暂存
src/               React 19 SPA（Vite）
  ├── views/       对话 / Wiki / 摄入 / 体检 / 设置
  └── components/  Markdown、UI 基础组件、Sidebar
scripts/           mock LLM、e2e、示例数据、备份
deploy/            systemd unit、环境变量样例
docs/              架构说明与截图
```

## 设计取舍与已知限制

- **不引入向量库**：几百页规模下 index + BM25 足够，且行为完全可解释。未来可以按 Wiki 开启 embedding。
- **不做 OCR / 视觉理解**：扫描版 PDF 仍需要先转成文字；图片会被抽取和展示，但文本模型不会理解图片内容。
- **旧版 Office 需转换**：`.doc` / `.ppt` / `.xls` 请另存为 OOXML（`.docx` 等）。
- **单用户密码门禁**：适合个人或小团队自托管，不做多租户权限。
- **答案回填 Wiki**：目前需要手动「新建页面」粘贴，后续会加一键沉淀。
- **专家 API 无内建配额**：只有 Key 吊销和专家停用，生产环境建议在网关层做限流与审计。

## License

[MIT](LICENSE) © 2026 eraevil

欢迎提交 Issue 和 Pull Request。开发与测试方式见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 致谢

方法论来自 **Andrej Karpathy** 的 [LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)，
以及 Vannevar Bush 在 1945 年提出的 Memex 构想。

Atlas 是独立实现：Web 形态、场景/Wiki 两层模型、挂载式检索、纯文件存储与自托管部署。

---

<p align="center">
  <sub>Human curates, LLM maintains. 人负责策展与判断，模型负责记账。</sub>
</p>
