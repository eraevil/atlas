import assert from 'node:assert/strict'
import test from 'node:test'
import { splitSource } from './ingest.js'

test('short sources stay in one segment', () => {
  const { segments, truncated } = splitSource('hello world', 100)
  assert.deepEqual(segments, ['hello world'])
  assert.equal(truncated, false)
})

test('long sources split on paragraph boundaries and keep order', () => {
  const paragraph = 'x'.repeat(400)
  const text = Array.from({ length: 30 }, (_, i) => `paragraph ${i} ${paragraph}`).join('\n\n')
  const { segments, truncated } = splitSource(text, 2000, 6)
  assert.ok(segments.length > 1)
  assert.ok(segments.every((segment) => segment.length <= 2100))
  assert.match(segments[0]!, /paragraph 0 /)
  assert.equal(truncated, true)
  assert.ok(segments.join('').includes('paragraph 1'))
})

test('a single huge paragraph is hard-sliced', () => {
  const { segments } = splitSource('a'.repeat(10_000), 2400, 6)
  assert.equal(segments.length, 5)
  assert.equal(segments[0]!.length, 2400)
})
