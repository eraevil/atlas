import { ApiError } from '../util/http.js'

export type ExtractMeta = {
  pages?: number
  slides?: number
  sheets?: number
  chapters?: number
  encoding?: string
  /** raw size in bytes */
  size?: number
}

export type ExtractResult = {
  format: string
  title: string
  text: string
  meta: ExtractMeta
  warnings: string[]
  truncated: boolean
  chars: number
}

export class ExtractError extends ApiError {
  constructor(status: number, message: string, code = 'extract_failed') {
    super(status, message, code)
  }
}

export type FormatInfo = {
  id: string
  label: string
  extensions: string[]
  kind: 'document' | 'spreadsheet' | 'presentation' | 'ebook' | 'text' | 'web'
}

export const FORMATS: FormatInfo[] = [
  { id: 'pdf', label: 'PDF', extensions: ['.pdf'], kind: 'document' },
  { id: 'docx', label: 'Word', extensions: ['.docx'], kind: 'document' },
  { id: 'pptx', label: 'PowerPoint', extensions: ['.pptx'], kind: 'presentation' },
  { id: 'xlsx', label: 'Excel', extensions: ['.xlsx', '.xlsm'], kind: 'spreadsheet' },
  { id: 'epub', label: 'EPUB', extensions: ['.epub'], kind: 'ebook' },
  { id: 'odt', label: 'ODT', extensions: ['.odt'], kind: 'document' },
  { id: 'html', label: 'HTML', extensions: ['.html', '.htm', '.xhtml'], kind: 'web' },
  { id: 'markdown', label: 'Markdown', extensions: ['.md', '.markdown', '.mdx'], kind: 'text' },
  { id: 'text', label: '纯文本', extensions: ['.txt', '.text', '.log', '.org', '.rst', '.tex', '.yaml', '.yml', '.xml'], kind: 'text' },
  { id: 'csv', label: 'CSV', extensions: ['.csv', '.tsv'], kind: 'text' },
  { id: 'json', label: 'JSON', extensions: ['.json'], kind: 'text' },
  { id: 'notebook', label: 'Jupyter', extensions: ['.ipynb'], kind: 'text' },
]

export const FORMAT_BY_EXTENSION = new Map<string, FormatInfo>()
for (const format of FORMATS) {
  for (const ext of format.extensions) FORMAT_BY_EXTENSION.set(ext, format)
}

export const MAX_EXTRACT_CHARS = 400_000
export const MAX_UPLOAD_BYTES = 32 * 1024 * 1024

export function formatLabel(format: string): string {
  return FORMATS.find((f) => f.id === format)?.label ?? format
}
