import fsp from 'node:fs/promises'
import { createHash } from 'node:crypto'
import type { Citation } from '../types.js'
import { extractXlsx, XLSX_MERGE_PREFIX } from '../extract/xlsx.js'
import { getRawSourceFile, listRawSources } from './store.js'
import { tokenize } from './search.js'

export type SpreadsheetStatistics = {
  sheet: string
  rowCount: number
  columns: { name: string; filled: number; distinct: number; groups: [string, number][] }[]
}

/** Only tab-separated worksheet blocks emitted by the XLSX reader are counted. */
export function spreadsheetStatistics(text: string): SpreadsheetStatistics[] {
  return text.split(/^## 工作表：/m).slice(1).flatMap((block) => {
    const [sheet, ...lines] = block.split('\n')
    if (lines.some((line) => line.startsWith(XLSX_MERGE_PREFIX))) return []
    const rows = lines.filter((line) => line.trim()).map((line) => line.split('\t'))
    const header = rows.shift()
    if (!header?.length || !rows.length) return []
    // Merged or multi-row headers need an explicit schema before exact counts.
    if (header.some((label) => !label.trim()) || new Set(header).size !== header.length ||
        rows.some((row) => row.length > header.length)) return []
    const columns = header.map((name, index) => {
      const counts = new Map<string, number>()
      for (const row of rows) {
        const value = row[index]?.trim()
        if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
      }
      return {
        name,
        filled: [...counts.values()].reduce((sum, count) => sum + count, 0),
        distinct: counts.size,
        groups: counts.size <= 16 ? [...counts].sort((a, b) => b[1] - a[1]) : [],
      }
    })
    return [{ sheet: sheet?.trim() || '未命名工作表', rowCount: rows.length, columns }]
  })
}

export function statisticsEvidence(title: string, stats: SpreadsheetStatistics[]): string {
  const sections = stats.map((sheet) => [
    `工作表 ${JSON.stringify(sheet.sheet)}：表头后 ${sheet.rowCount} 条非空数据记录。`,
    ...sheet.columns.map((column) =>
      `列 ${JSON.stringify(column.name)}：非空 ${column.filled}，空值 ${sheet.rowCount - column.filled}，去重 ${column.distinct}。` +
      (column.groups.length ? ` 全部分类计数 ${JSON.stringify(column.groups)}` : '')),
  ].join('\n'))
  return [
    `原始文件 ${JSON.stringify(title)} 的程序统计结果。`,
    '统计口径为该文件快照中各工作表的全部非空数据行，首行作为表头。未按用户条件筛选，未合并工作表。',
    '回答总数时，直接报告该表快照的记录数，并列出数据库 ID、站号等相关标识列的非空去重数量及对应字段名，说明计数口径。去重按非空单元格显示值精确匹配。',
    '用户问“现在”时，以已保存表格快照作答并标明这一时间范围。设备台账记录与物理传感器数量的对应关系以原表字段定义为准。',
    '分类值是原文中的单元格字符串，含多个标签的一个值仍按一类计数。不能凭总行数推断任意筛选条件下的数量。',
    ...sections,
  ].join('\n\n')
}

const AGGREGATION = /多少|几[台套个条座项]|数量|总数|统计|分布|占比|合计|总共|how\s+many|\bcount\b|\btotal\b/i

export async function spreadsheetEvidence(
  mounts: { spaceId: string; wikiId: string; meta: { name: string } }[],
  query: string,
  budget: number,
  limit: number,
): Promise<{ citation: Citation; text: string }[]> {
  if (!AGGREGATION.test(query) || budget < 400 || limit < 1) return []
  const candidates = []
  for (const mount of mounts) {
    const sources = await listRawSources(mount.spaceId, mount.wikiId)
    for (const source of sources) {
      if (!source.file || !/\.(xlsx|xlsm)$/i.test(source.file)) continue
      const words = new Set(tokenize(source.title + ' ' + (source.originalName || '')))
      const score = tokenize(query).filter((word) => words.has(word)).length
      candidates.push({ mount, source, score })
    }
  }
  candidates.sort((a, b) => b.score - a.score || b.source.createdAt.localeCompare(a.source.createdAt))
  const results: { citation: Citation; text: string }[] = []
  const seen = new Set<string>()
  let used = 0
  for (const { mount, source, score } of candidates) {
    if (results.length >= limit) break
    if (candidates.length > 1 && score === 0) continue
    try {
      const file = await getRawSourceFile(mount.spaceId, mount.wikiId, source.id)
      const buffer = await fsp.readFile(file.path)
      const hash = createHash('sha256').update(buffer).digest('hex')
      if (seen.has(hash)) continue
      const extracted = await extractXlsx(buffer)
      // A capped extraction cannot establish a whole-file total.
      if (extracted.truncated || extracted.warnings.length) continue
      const stats = spreadsheetStatistics(extracted.text)
      if (!stats.length || stats.length !== extracted.meta.sheets) continue
      const text = statisticsEvidence(file.name, stats)
      if (used + text.length > budget) continue
      seen.add(hash)
      used += text.length
      results.push({
        text,
        citation: {
          index: 0, spaceId: mount.spaceId, wikiId: mount.wikiId, wikiName: mount.meta.name,
          slug: '', rawId: source.id, title: file.name, heading: '原始表格统计',
          excerpt: text, score, sources: [source.id],
        },
      })
    } catch (error) {
      console.warn('[atlas] spreadsheet statistics unavailable', mount.wikiId, source.id, error instanceof Error ? error.message : 'unknown')
    }
  }
  return results
}
