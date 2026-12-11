import { memo, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Root } from 'mdast'
import { visit } from 'unist-util-visit'
import rehypeHighlight from 'rehype-highlight'
import { remarkAtlas } from '../lib/remarkAtlas'
import type { Citation } from '../lib/types'
import { cn } from '../lib/utils'

function remarkTableBreaks() {
  return (tree: Root) => {
    visit(tree, 'tableCell', (cell) => {
      cell.children = cell.children.map((child) => (
        child.type === 'html' && /^<br\s*\/?>$/i.test(child.value) ? { type: 'break' } : child
      ))
    })
  }
}

type Props = {
  content: string
  citations?: Citation[]
  resolveWikiLink?: (target: string) => string | null
  onCite?: (citation: Citation) => void
  onWikiLink?: (slug: string) => void
  className?: string
}

export const Markdown = memo(function Markdown({
  content,
  citations,
  resolveWikiLink,
  onCite,
  onWikiLink,
  className,
}: Props) {
  const byIndex = new Map((citations ?? []).map((c) => [c.index, c]))
  return (
    <div className={cn('markdown', className)}>
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          remarkTableBreaks,
          [remarkAtlas, { citationIndexes: [...byIndex.keys()], resolveWikiLink }],
        ]}
        rehypePlugins={[[rehypeHighlight, { ignoreMissing: true, detect: false }]]}
        components={{
          a: ({ href, children, ...rest }) => {
            if (href?.startsWith('#cite/')) {
              const index = Number(href.slice('#cite/'.length))
              const citation = byIndex.get(index)
              return (
                <button
                  type="button"
                  className="cite-ref"
                  title={citation ? `${citation.title} · ${citation.wikiName}` : '来源'}
                  onClick={(event) => {
                    event.preventDefault()
                    if (citation) onCite?.(citation)
                  }}
                >
                  {children}
                </button>
              )
            }
            if (href?.startsWith('#page/')) {
              const slug = decodeURIComponent(href.slice('#page/'.length))
              return (
                <a
                  href={href}
                  className="wikilink"
                  onClick={(event) => {
                    event.preventDefault()
                    onWikiLink?.(slug)
                  }}
                >
                  {children}
                </a>
              )
            }
            return (
              <a href={href} target="_blank" rel="noreferrer noopener" {...rest}>
                {children}
              </a>
            )
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})

export function MarkdownBlock({ children }: { children: ReactNode }) {
  return <div className="markdown">{children}</div>
}
