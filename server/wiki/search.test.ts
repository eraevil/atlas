import assert from 'node:assert/strict'
import test from 'node:test'
import { makeSnippet, tokenize } from './search.js'

test('tokenizes chinese into bigrams and keeps latin words', () => {
  const tokens = tokenize('LLM Wiki 是 个人知识库，gpt-4o 也行')
  assert.ok(tokens.includes('llm'))
  assert.ok(tokens.includes('wiki'))
  assert.ok(tokens.includes('gpt-4o'))
  assert.ok(tokens.includes('知识'))
  assert.ok(tokens.includes('识库'))
  assert.ok(!tokens.includes('的'))
})

test('drops single-stopword latin tokens', () => {
  const tokens = tokenize('the a an of to and')
  assert.deepEqual(tokens, [])
})

test('handles punctuation-only input', () => {
  assert.deepEqual(tokenize('—— 。，！'), [])
})

test('snippet focuses on the query when possible', () => {
  const text = '前言。'.repeat(40) + 'LLM Wiki 的核心是持久化编译知识。' + '后记。'.repeat(40)
  const snippet = makeSnippet(text, '持久化编译', 60)
  assert.ok(snippet.includes('持久化编译'))
  assert.ok(snippet.length < 100)
})

test('snippet strips markdown noise', () => {
  const snippet = makeSnippet('## 标题\n\n**加粗** [链接](https://x) `code`', '标题', 120)
  assert.ok(!snippet.includes('##'))
  assert.ok(!snippet.includes('https://'))
  assert.ok(snippet.includes('加粗'))
})
