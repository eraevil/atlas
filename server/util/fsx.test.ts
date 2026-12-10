import assert from 'node:assert/strict'
import test from 'node:test'
import { assertSafeSegment, resolveInside, slugify } from './fsx.js'

test('slugify keeps chinese titles readable', () => {
  assert.equal(slugify('三层架构'), '三层架构')
  assert.equal(slugify('RAG 与 LLM Wiki：区别'), 'rag-与-llm-wiki-区别')
  assert.equal(slugify('  Hello   World  '), 'hello-world')
})

test('slugify never returns an empty or unsafe slug', () => {
  const slug = slugify('!!!')
  assert.ok(slug.startsWith('page-'))
  assert.ok(!slug.includes('/'))
  assert.ok(!slug.includes('..'))
})

test('assertSafeSegment rejects traversal', () => {
  assert.throws(() => assertSafeSegment('../etc'))
  assert.throws(() => assertSafeSegment('a/b'))
  assert.throws(() => assertSafeSegment('..'))
  assert.throws(() => assertSafeSegment('.hidden'))
  assert.equal(assertSafeSegment('三层架构'), '三层架构')
})

test('resolveInside refuses to escape the base directory', () => {
  const base = '/tmp/atlas-data'
  assert.equal(resolveInside(base, 'spaces', 'abc'), '/tmp/atlas-data/spaces/abc')
  assert.throws(() => resolveInside(base, '..', 'etc'))
})
