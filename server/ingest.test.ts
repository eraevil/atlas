import assert from 'node:assert/strict'
import test from 'node:test'
import { parsePlanLoose, splitSource } from './ingest.js'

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


test('long Markdown tables keep complete rows with their column labels', () => {
  const header = '| 设备 | 数量 |\n| --- | --- |'
  const rows = Array.from({ length: 15 }, (_, index) => `| 雷达 ${index} | ${index} |`)
  const { segments, truncated } = splitSource(`前言\n\n${[header, ...rows].join('\n')}`, 80, 20)
  assert.equal(truncated, false)
  assert.ok(segments.length > 2)
  assert.ok(segments.filter((segment) => segment.includes('雷达')).every((segment) => segment.includes(header)))
  assert.deepEqual(segments.flatMap((segment) => segment.split('\n').filter((line) => line.startsWith('| 雷达'))), rows)
})

test('salvages every complete page from a truncated plan', () => {
  const truncated = `{"summary":"站点台账","pages":[{"title":"观测网总览","type":"overview","summary":"总览","tags":[],"outline":[]},{"title":"天气雷达","type":"concept","summary":"雷达","summ`
  const plan = parsePlanLoose(truncated) as { summary: string; pages: { title: string }[] }
  assert.equal(plan.summary, '站点台账')
  assert.deepEqual(plan.pages.map((page) => page.title), ['观测网总览'])
})
