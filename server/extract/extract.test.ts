import assert from 'node:assert/strict'
import test from 'node:test'
import JSZip from 'jszip'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { extractBuffer } from './index.js'
import { extractImages } from './images.js'
import { decodeTextBuffer } from '../util/text.js'
import { encodePng } from '../util/png.js'

async function zip(files: Record<string, string | Buffer>): Promise<Buffer> {
  const archive = new JSZip()
  for (const [name, content] of Object.entries(files)) archive.file(name, content)
  return archive.generateAsync({ type: 'nodebuffer' })
}

function samplePng(width = 120, height = 80): Buffer {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      rgba[i] = x < width / 2 ? 210 : 40
      rgba[i + 1] = 90
      rgba[i + 2] = y < height / 2 ? 40 : 180
      rgba[i + 3] = 255
    }
  }
  return encodePng(width, height, rgba)
}

async function pdf(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const font = await doc.embedFont(StandardFonts.Helvetica)
  page.drawText(text, { x: 60, y: 760, size: 16, font })
  return Buffer.from(await doc.save())
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
</Types>`

test('pdf embedded image extraction', async () => {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const png = samplePng()
  const image = await doc.embedPng(png)
  page.drawImage(image, { x: 50, y: 500, width: 240, height: 160 })
  const buffer = Buffer.from(await doc.save())
  const result = await extractImages(buffer, 'with-image.pdf')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0]!.mime, 'image/png')
  assert.equal(result.images[0]!.page, 1)
  assert.equal(result.images[0]!.width, 120)
  assert.equal(result.images[0]!.data.subarray(1, 4).toString(), 'PNG')
})

test('docx embedded images keep alt text', async () => {
  const buffer = await zip({
    '[Content_Types].xml': CONTENT_TYPES,
    'word/document.xml': `<w:document xmlns:w="w" xmlns:wp="wp"><w:body><w:p><w:r><w:drawing><wp:docPr id="1" name="pic" descr="架构图"/></w:drawing></w:r></w:p></w:body></w:document>`,
    'word/media/image1.png': samplePng(),
  })
  const result = await extractImages(buffer, 'doc.docx')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0]!.label, '架构图')
  assert.ok(result.images[0]!.width === 120)
})

test('pptx embedded images map to slides', async () => {
  const buffer = await zip({
    'ppt/presentation.xml': '<presentation/>',
    'ppt/slides/slide2.xml': '<p:sld/>',
    'ppt/slides/_rels/slide2.xml.rels': `<Relationships><Relationship Id="rId2" Target="../media/image1.png"/></Relationships>`,
    'ppt/media/image1.png': samplePng(),
  })
  const result = await extractImages(buffer, 'deck.pptx')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0]!.slide, 2)
  assert.match(result.images[0]!.label, /第 2 页/)
})

test('plain documents have no images', async () => {
  const result = await extractImages(Buffer.from('# hi'), 'note.md')
  assert.deepEqual(result.images, [])
})

test('pdf text extraction', async () => {
  const result = await extractBuffer(await pdf('Atlas PDF extraction works'), 'report.pdf')
  assert.equal(result.format, 'pdf')
  assert.match(result.text, /Atlas PDF extraction works/)
  assert.equal(result.meta.pages, 1)
})

test('docx text extraction', async () => {
  const buffer = await zip({
    '[Content_Types].xml': CONTENT_TYPES.replace(
      '</Types>',
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'docProps/core.xml': `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Word 标题</dc:title></cp:coreProperties>`,
    'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>第一段文字</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>`,
  })
  const result = await extractBuffer(buffer, 'notes.docx')
  assert.equal(result.format, 'docx')
  assert.equal(result.title, 'Word 标题')
  assert.match(result.text, /第一段文字/)
  assert.match(result.text, /Second paragraph/)
})

test('docx tables keep header, data rows and merged cells', async () => {
  const cell = (text: string, properties = '') =>
    `<w:tc><w:tcPr>${properties}</w:tcPr><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`
  const buffer = await zip({
    '[Content_Types].xml': CONTENT_TYPES.replace(
      '</Types>',
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:r><w:t>设备清单</w:t></w:r></w:p>
      <w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>
        <w:tr>${cell('设备类型')}${cell('本地记录数')}${cell('天元记录数')}</w:tr>
        <w:tr>${cell('管理区', '<w:gridSpan w:val="3"/>')}</w:tr>
        <w:tr>${cell('风廓线雷达')}${cell('5')}${cell('1')}</w:tr>
      </w:tbl>
    </w:body></w:document>`,
  })
  const result = await extractBuffer(buffer, 'devices.docx')
  assert.equal(result.format, 'docx')
  assert.match(result.text, /^\| 设备类型 \| 本地记录数 \| 天元记录数 \|$/m)
  assert.match(result.text, /^\| --- \| --- \| --- \|$/m)
  assert.match(result.text, /^\| 管理区 \|\s+\|\s+\|$/m)
  assert.match(result.text, /^\| 风廓线雷达 \| 5 \| 1 \|$/m)
})

test('html tables keep spans, empty cells and escaped pipes', async () => {
  const html = `<html><head><title>表格页</title></head><body><p>前言</p>
    <table><thead><tr><th rowspan="2">设备类型</th><th colspan="2">数量</th><th>备注</th></tr>
    <tr><th>本地</th><th>天元</th><th>状态</th></tr></thead>
    <tbody><tr><td>风廓线雷达</td><td>5</td><td>1</td><td>A|B</td></tr>
    <tr><td>微波辐射计</td><td>6</td><td></td><td>&amp;#x20;正常</td></tr></tbody></table>
    <p>表后段落</p></body></html>`
  const result = await extractBuffer(Buffer.from(html), 'table.html')
  assert.match(result.text, /^\| 设备类型 \| 数量 \|\s+\| 备注 \|$/m)
  assert.match(result.text, /^\|\s+\| 本地 \| 天元 \| 状态 \|$/m)
  assert.match(result.text, /^\| 风廓线雷达 \| 5 \| 1 \| A\\\|B \|$/m)
  assert.match(result.text, /^\| 微波辐射计 \| 6 \|\s+\| 正常 \|$/m)
  assert.match(result.text, /表后段落/)
})

test('pptx slides and notes extraction', async () => {
  const buffer = await zip({
    'ppt/presentation.xml': '<presentation/>',
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>第一页标题</a:t></a:r></a:p><a:p><a:r><a:t>要点一</a:t></a:r></a:p></p:sld>`,
    'ppt/slides/slide2.xml': `<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>第二页内容</a:t></a:r></a:p></p:sld>`,
    'ppt/notesSlides/notesSlide1.xml': `<p:notes xmlns:a="a"><a:p><a:r><a:t>讲稿备注</a:t></a:r></a:p></p:notes>`,
    'docProps/core.xml': `<cp:coreProperties xmlns:cp="c" xmlns:dc="d"><dc:title>演示标题</dc:title></cp:coreProperties>`,
  })
  const result = await extractBuffer(buffer, 'deck.pptx')
  assert.equal(result.format, 'pptx')
  assert.equal(result.meta.slides, 2)
  assert.match(result.text, /Slide 1/)
  assert.match(result.text, /第一页标题/)
  assert.match(result.text, /讲稿备注/)
  assert.equal(result.title, '演示标题')
})

test('xlsx sheets and shared strings extraction', async () => {
  const buffer = await zip({
    'xl/workbook.xml': `<workbook><sheets><sheet name="成绩" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<sst><si><t>姓名</t></si><si><t>分数</t></si><si><t>Alice</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
      <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42</v></c></row>
    </sheetData></worksheet>`,
  })
  const result = await extractBuffer(buffer, 'scores.xlsx')
  assert.equal(result.format, 'xlsx')
  assert.equal(result.meta.sheets, 1)
  assert.match(result.text, /工作表：成绩/)
  assert.match(result.text, /姓名\t分数/)
  assert.match(result.text, /Alice\t42/)
})

test('xlsx uses numeric display formats and preserves empty columns through extraction', async () => {
  const buffer = await zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Stations" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml': `<styleSheet>
      <numFmts count="3">
        <numFmt numFmtId="176" formatCode="yyyy/m/d;@"/>
        <numFmt numFmtId="177" formatCode="000000"/>
        <numFmt numFmtId="178" formatCode="0.000"/>
      </numFmts>
      <cellXfs count="7">
        <xf numFmtId="0"/><xf numFmtId="176"/><xf numFmtId="177"/>
        <xf numFmtId="178"/><xf numFmtId="9"/><xf numFmtId="14"/><xf numFmtId="22"/>
      </cellXfs>
    </styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>D0729</t></is></c>
        <c r="B1"><v>147.69999999999999</v></c>
        <c r="C1" s="1"><v>45650</v></c>
        <c r="D1" s="1"/>
        <c r="E1" s="1"><v>45992</v></c>
        <c r="G1" t="inlineStr"><is><t>CO2,CH4</t></is></c>
      </row>
      <row r="2">
        <c r="A2" s="2"><v>217</v></c>
        <c r="B2" s="3"><v>1.2</v></c>
        <c r="C2" s="4"><v>0.125</v></c>
        <c r="D2" s="3"><f>1.2+0.1</f><v>1.3</v></c>
        <c r="E2" t="inlineStr"><is><t>000147.69999999999999</t></is></c>
        <c r="F2" s="1" t="b"><v>0</v></c>
        <c r="G2" s="1" t="e"><v>#DIV/0!</v></c>
      </row>
      <row r="3">
        <c r="A3" s="5"><v>45650</v></c>
        <c r="B3" s="6"><v>45650.5</v></c>
      </row>
    </sheetData></worksheet>`,
  })
  const result = await extractBuffer(buffer, 'stations.xlsx')
  const rows = result.text.split('\n').slice(2).map((line) => line.split('\t'))
  assert.deepEqual(rows[0], ['D0729', '147.7', '2024/12/24', '', '2025/12/1', '', 'CO2,CH4'])
  assert.deepEqual(rows[1], ['000217', '1.200', '13%', '1.300', '000147.69999999999999', 'FALSE', '#DIV/0!'])
  assert.deepEqual(rows[2], ['12/24/24', '12/24/24 12:00'])
})

test('xlsx respects workbook date systems and avoids global format state', async () => {
  async function workbook(date1904: string, formatCode: string) {
    return zip({
      'xl/workbook.xml': `<workbook><workbookPr date1904="${date1904}"/><sheets><sheet name="Dates" r:id="rId1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="176" formatCode="${formatCode}"/></numFmts><cellXfs><xf numFmtId="176"/></cellXfs></styleSheet>`,
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1"><v>0</v></c><c r="B1"><v>1</v></c><c r="C1"><v>60</v></c></row></sheetData></worksheet>',
    })
  }
  const [mac, numeric, windows] = await Promise.all([
    workbook('true', 'yyyy-mm-dd').then((data) => extractBuffer(data, 'mac.xlsx')),
    workbook('0', '0.00').then((data) => extractBuffer(data, 'number.xlsx')),
    workbook('0', 'yyyy-mm-dd').then((data) => extractBuffer(data, 'windows.xlsx')),
  ])
  assert.equal(mac.text.split('\n')[2], '1904-01-01\t1904-01-02\t1904-03-01')
  assert.equal(numeric.text.split('\n')[2], '0.00\t1.00\t60.00')
  assert.equal(windows.text.split('\n')[2], '1900-01-00\t1900-01-01\t1900-02-29')
})

test('xlsx general numbers preserve measurement precision, text IDs and cells following empty cells', async () => {
  const buffer = await zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Values" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
      <row r="1"/>
      <row r="2">
        <c r="A2"><v>1.23456789012345</v></c>
        <c r="B2"><v>0.000000000000012345</v></c>
        <c r="C2" t="inlineStr"><is><t>001234567890123456789</t></is></c>
        <c r="D2"/><c r="E2" t="s"><v>0</v></c>
      </row>
      <row r="3"><c r="A3"><v>5</v></c><c r="BI3"><v>99</v></c></row>
    </sheetData></worksheet>`,
    'xl/sharedStrings.xml': '<sst><si><t>last column</t></si></sst>',
  })
  const result = await extractBuffer(buffer, 'values.xlsx')
  assert.deepEqual(result.text.split('\n').slice(2).map((line) => line.split('\t')), [
    ['1.23456789012345', '1.2345e-14', '001234567890123456789', '', 'last column'],
    ['5'],
  ])
})

test('epub spine order extraction', async () => {
  const buffer = await zip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': `<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'OEBPS/content.opf': `<package><metadata><dc:title>一本书</dc:title></metadata><manifest>
      <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
      <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    </manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    'OEBPS/ch1.xhtml': `<html><head><title>第一章</title></head><body><h1>第一章</h1><p>开始的故事。</p></body></html>`,
    'OEBPS/ch2.xhtml': `<html><body><h1>第二章</h1><p>结束的故事。</p></body></html>`,
  })
  const result = await extractBuffer(buffer, 'book.epub')
  assert.equal(result.format, 'epub')
  assert.equal(result.title, '一本书')
  assert.match(result.text, /开始的故事/)
  assert.match(result.text, /结束的故事/)
  assert.ok(result.text.indexOf('开始的故事') < result.text.indexOf('结束的故事'))
})

test('odt tables keep header, row spans and covered cells', async () => {
  const buffer = await zip({
    'META-INF/manifest.xml': '<manifest/>',
    'meta.xml': `<office:document-meta xmlns:office="o" xmlns:dc="d"><dc:title>ODT 标题</dc:title></office:document-meta>`,
    'content.xml': `<office:document-content xmlns:office="o" xmlns:text="t" xmlns:table="tb"><text:h text:outline-level="1">标题一</text:h><text:p>正文段落。</text:p>
      <table:table>
        <table:table-row><table:table-cell table:number-columns-spanned="3"><text:p>设备清单</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell><text:p>设备类型</text:p></table:table-cell><table:table-cell><text:p>本地</text:p></table:table-cell><table:table-cell><text:p>天元</text:p></table:table-cell></table:table-row>
        <table:table-row><table:table-cell table:number-rows-spanned="2"><text:p>雷达</text:p></table:table-cell><table:table-cell><text:p>11</text:p></table:table-cell><table:table-cell><text:p>9</text:p></table:table-cell></table:table-row>
        <table:table-row><table:covered-table-cell/><table:table-cell><text:p>5</text:p></table:table-cell><table:table-cell><text:p>1</text:p></table:table-cell></table:table-row>
      </table:table></office:document-content>`,
  })
  const result = await extractBuffer(buffer, 'doc.odt')
  assert.equal(result.format, 'odt')
  assert.equal(result.title, 'ODT 标题')
  assert.match(result.text, /# 标题一/)
  assert.match(result.text, /正文段落/)
  assert.match(result.text, /^\| 设备清单 \| \| \|$/m)
  assert.match(result.text, /\(1, 1\)–\(1, 3\)/)
  assert.match(result.text, /^\| 设备类型 \| 本地 \| 天元 \|$/m)
  assert.match(result.text, /^\| 雷达 \| 11 \| 9 \|$/m)
  assert.match(result.text, /^\| \| 5 \| 1 \|$/m)
})

test('pptx tables keep merged cells and stay out of paragraph text', async () => {
  const cell = (text: string, attributes = '') =>
    `<a:tc ${attributes}><a:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`
  const buffer = await zip({
    'ppt/presentation.xml': '<presentation/>',
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="p" xmlns:a="a">
      <a:p><a:r><a:t>设备统计</a:t></a:r></a:p>
      <a:tbl>
        <a:tr>${cell('站网', 'gridSpan="2"')}${cell('数量', 'rowSpan="2"')}</a:tr>
        <a:tr>${cell('雷达')}${cell('地面')}</a:tr>
      </a:tbl>
    </p:sld>`,
  })
  const result = await extractBuffer(buffer, 'deck.pptx')
  assert.equal(result.format, 'pptx')
  assert.match(result.text, /^\| 站网 \| \| 数量 \|$/m)
  assert.match(result.text, /^\| 雷达 \| 地面 \| \|$/m)
  assert.equal((result.text.match(/设备统计/g) ?? []).length, 1)
})

test('html / markdown / json / csv / notebook', async () => {
  const html = await extractBuffer(
    Buffer.from('<html><head><title>网页标题</title></head><body><h1>Hello</h1><p>正文内容</p></body></html>'),
    'page.html',
  )
  assert.equal(html.format, 'html')
  assert.equal(html.title, '网页标题')
  assert.match(html.text, /正文内容/)

  const md = await extractBuffer(Buffer.from('# Markdown 标题\n\n正文'), 'note.md')
  assert.equal(md.format, 'markdown')
  assert.equal(md.title, 'Markdown 标题')

  const json = await extractBuffer(Buffer.from('{"a":1}'), 'data.json')
  assert.equal(json.format, 'json')
  assert.match(json.text, /"a": 1/)

  const csv = await extractBuffer(Buffer.from('a,b\n1,2\n'), 'table.csv')
  assert.equal(csv.format, 'csv')
  assert.match(csv.text, /^\| a \| b \|$/m)

  const ipynb = await extractBuffer(
    Buffer.from(JSON.stringify({ cells: [{ cell_type: 'markdown', source: ['# 标题\n', '说明'] }, { cell_type: 'code', source: ['print(1)'], outputs: [{ text: ['1\n'] }] }] })),
    'notebook.ipynb',
  )
  assert.equal(ipynb.format, 'notebook')
  assert.match(ipynb.text, /打印|print\(1\)/)
})

test('rejects legacy / image / unknown binary formats with helpful messages', async () => {
  await assert.rejects(() => extractBuffer(Buffer.from('x'), 'old.doc'), /另存为/)
  await assert.rejects(() => extractBuffer(Buffer.from('x'), 'scan.png'), /OCR/)
  await assert.rejects(() => extractBuffer(Buffer.from([0x00, 0x01, 0x02, 0x03]), 'blob.bin'), /无法识别/)
})

test('decodes gb18030 text without a declared charset', () => {
  const buf = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) // 中文 in GBK
  assert.equal(decodeTextBuffer(buf).text, '中文')
})


test('delimited files preserve quoted fields, empty columns, and zero', async () => {
  const csv = await extractBuffer(Buffer.from('设备,状态,备注,预留\r\n"A,B",,"含\r\n换行 ""引号""",0\r\n'), 'table.csv')
  assert.match(csv.text, /^\| A,B \| \| 含 <br> 换行 "引号" \| 0 \|$/m)
  const tsv = await extractBuffer(Buffer.from('设备\t状态\t天元\t预留\n风廓线雷达\t\t1\t\n'), 'table.tsv')
  assert.match(tsv.text, /^\| 风廓线雷达 \| \| 1 \| \|$/m)
})

test('table placement retains empty rows and columns and skips occupied positions', async () => {
  const html = '<table><tr><td rowspan="3">组别</td></tr><tr></tr><tr><td>0</td><td></td></tr></table>'
  const result = await extractBuffer(Buffer.from(html), 'table.html')
  assert.match(result.text, /^\| 组别 \| \| \|\n\| --- \| --- \| --- \|\n\| \| \| \|\n\| \| 0 \| \|$/m)
  assert.match(result.text, /\(1, 1\)–\(3, 1\)/)
})
