import { decodeTextBuffer, normalizeText } from '../util/text.js'
import { htmlToMarkdown } from '../util/fetchPage.js'
import { ExtractError, type ExtractResult } from './types.js'

type NotebookCell = {
  cell_type?: string
  source?: string[] | string
  outputs?: {
    text?: string[] | string
    data?: Record<string, string[] | string>
  }[]
}

function joinSource(value: string[] | string | undefined): string {
  if (Array.isArray(value)) return value.join('')
  return value ?? ''
}

function joinOutput(output: NonNullable<NotebookCell['outputs']>[number]): string {
  const text = joinSource(output.text)
  if (text) return text
  const data = output.data
  if (!data) return ''
  const plain = joinSource(data['text/plain'])
  if (plain) return plain
  const html = joinSource(data['text/html'])
  // Keep rendered DataFrame/table outputs readable instead of collapsing them
  // into one long line.
  return html ? htmlToMarkdown(html) : ''
}

export function extractNotebook(buffer: Buffer): ExtractResult {
  const { text: raw, encoding } = decodeTextBuffer(buffer)
  let notebook: { cells?: NotebookCell[]; metadata?: Record<string, unknown> }
  try {
    notebook = JSON.parse(raw)
  } catch {
    throw new ExtractError(422, '这个 .ipynb 不是合法的 JSON', 'ipynb_invalid')
  }
  const cells = Array.isArray(notebook.cells) ? notebook.cells : []
  const blocks: string[] = []
  for (const cell of cells) {
    const source = joinSource(cell.source).trim()
    if (!source) continue
    if (cell.cell_type === 'markdown') {
      blocks.push(source)
    } else if (cell.cell_type === 'code') {
      const language = /python/i.test(raw.slice(0, 5000)) ? 'python' : ''
      blocks.push(`\`\`\`${language}\n${source}\n\`\`\``)
      const outputs = (cell.outputs ?? [])
        .map(joinOutput)
        .filter(Boolean)
        .join('\n')
        .slice(0, 4000)
      if (outputs.trim()) blocks.push(`输出：\n\n\`\`\`\n${outputs.trim()}\n\`\`\``)
    }
  }
  const text = normalizeText(blocks.join('\n\n'))
  if (!text) throw new ExtractError(422, '这个 Notebook 里没有内容', 'ipynb_empty')
  return {
    format: 'notebook',
    title: '',
    text,
    meta: { encoding },
    warnings: [],
    truncated: false,
    chars: text.length,
  }
}
