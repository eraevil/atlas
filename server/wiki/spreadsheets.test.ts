import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { extractXlsx } from '../extract/xlsx.js'
import { spreadsheetStatistics, statisticsEvidence } from './spreadsheets.js'

test('counts full worksheet rows, unique IDs and empty columns separately', () => {
  const text = '## 工作表：站点\n\n站号\t数据库ID\t停用时间\t类型\nA1\t101\t\t自动站\nA1\t102\t\t自动站\nA2\t103\t2030/12/31\t雷达'
  const stats = spreadsheetStatistics(text)
  assert.equal(stats[0]?.rowCount, 3)
  assert.equal(stats[0]?.columns[0]?.distinct, 2)
  assert.equal(stats[0]?.columns[1]?.distinct, 3)
  assert.equal(stats[0]?.columns[2]?.filled, 1)
  assert.deepEqual(stats[0]?.columns[3]?.groups, [['自动站', 2], ['雷达', 1]])
  const evidence = statisticsEvidence('站点.xlsx', stats)
  assert.match(evidence, /表头后 3 条非空数据记录/)
  assert.match(evidence, /数据库ID.*去重 3/)
  assert.match(evidence, /未按用户条件筛选/)
})

test('ambiguous headers cannot establish an exact table total', () => {
  for (const text of [
    '## 工作表：汇总\n\n报表\n站点\t设备ID\nA\t1',
    '## 工作表：汇总\n\n站点\t\t设备ID\nA\t\t1',
    '## 工作表：汇总\n\n名称\t名称\nA\t1',
  ]) assert.deepEqual(spreadsheetStatistics(text), [])
})

test('spreadsheet counts cover final rows and respect truncation signals', async () => {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook><sheets><sheet name="Stations" r:id="rId1"/></sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
  const header = '<row><c r="A1" t="inlineStr"><is><t>站号</t></is></c><c r="B1" t="inlineStr"><is><t>数据库ID</t></is></c></row>'
  const rows = Array.from({length: 266}, (_, i) =>
    `<row><c r="A${i+2}" t="inlineStr"><is><t>D${i % 250}</t></is></c><c r="B${i+2}"><v>${i+1}</v></c></row>`).join('')
  zip.file('xl/worksheets/sheet1.xml', '<worksheet><sheetData>' + header + rows + '</sheetData></worksheet>')
  const extracted = await extractXlsx(await zip.generateAsync({type:'nodebuffer'}))
  const stats = spreadsheetStatistics(extracted.text)
  assert.equal(stats[0]?.rowCount, 266)
  assert.equal(stats[0]?.columns[0]?.distinct, 250)
  assert.equal(stats[0]?.columns[1]?.distinct, 266)
  assert.deepEqual(extracted.warnings, [])
})
