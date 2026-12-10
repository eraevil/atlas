import assert from 'node:assert/strict'
import test from 'node:test'
import { extractLinks, normalizeMeta, parsePage, serializePage, splitFrontmatter } from './frontmatter.js'

test('parses frontmatter and body', () => {
  const raw = `---
title: "三层架构"
summary: 原始资料、Wiki、Schema
type: concept
tags:
  - 架构
  - 方法论
created: 2026-01-01T00:00:00.000Z
updated: 2026-01-02T00:00:00.000Z
---

正文第一段。

## 小节

见 [[three-layers|三层架构]]。`
  const { meta, body } = parsePage(raw, 'fallback')
  assert.equal(meta.title, '三层架构')
  assert.equal(meta.summary, '原始资料、Wiki、Schema')
  assert.equal(meta.type, 'concept')
  assert.deepEqual(meta.tags, ['架构', '方法论'])
  assert.ok(body.startsWith('正文第一段。'))
  assert.deepEqual(extractLinks(body), ['three-layers'])
})

test('falls back to first heading when frontmatter is missing', () => {
  const { meta, body } = parsePage('# 临时标题\n\n内容', 'file-slug')
  assert.equal(meta.title, '临时标题')
  assert.equal(meta.type, 'note')
  assert.equal(body, '# 临时标题\n\n内容')
})

test('tolerates broken yaml and unknown types', () => {
  const { meta } = parsePage('---\ntitle: [unterminated\ntype: nonsense\n---\n\nbody', 'slug')
  assert.equal(meta.type, 'note')
  assert.equal(meta.title, 'slug')
})

test('serialize + parse roundtrips', () => {
  const meta = normalizeMeta({ title: 'A "quoted" title', summary: 'line: with colon', tags: ['x'] }, 'fallback')
  const raw = serializePage(meta, 'body with [[link]]')
  const parsed = parsePage(raw, 'fallback')
  assert.equal(parsed.meta.title, 'A "quoted" title')
  assert.equal(parsed.meta.summary, 'line: with colon')
  assert.deepEqual(parsed.meta.tags, ['x'])
  assert.equal(parsed.body, 'body with [[link]]')
})

test('ignores wikilinks inside code samples', () => {
  const body = '正文 [[real|真实]]\n\n`[[slug|标题]]`\n\n```md\n[[fake]]\n```'
  assert.deepEqual(extractLinks(body), ['real'])
})

test('splitFrontmatter exposes raw keys such as url', () => {
  const { data, body } = splitFrontmatter('---\ntitle: Raw\nurl: https://example.com\n---\n\ntext')
  assert.equal(data.url, 'https://example.com')
  assert.equal(body, 'text')
})
