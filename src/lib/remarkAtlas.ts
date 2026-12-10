import type { Root, Text, PhrasingContent } from 'mdast'
import { visit } from 'unist-util-visit'

type Options = {
  citationIndexes?: number[]
  resolveWikiLink?: (target: string) => string | null
}

const WIKI = /\[\[([^\]|#]+?)(?:#([^\]|]+?))?(?:\|([^\]]+?))?\]\]/g
const CITE = /\[(\d{1,2}(?:\s*[,，]\s*\d{1,2})*)\]/g

/**
 * Turns [[wikilinks]] into internal links and [1] markers into citation chips.
 * Runs on mdast text nodes, so code blocks and inline code are never touched.
 */
export function remarkAtlas(options: Options = {}) {
  return (tree: Root) => {
    const citations = new Set(options.citationIndexes ?? [])
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || index === null || index === undefined) return
      if (parent.type === 'link' || parent.type === 'linkReference') return
      const value = node.value
      if (!value.includes('[[') && !value.includes('[')) return

      const out: PhrasingContent[] = []
      let last = 0
      const combined = /\[\[([^\]|#]+?)(?:#([^\]|]+?))?(?:\|([^\]]+?))?\]\]|\[(\d{1,2}(?:\s*[,，]\s*\d{1,2})*)\]/g
      let match: RegExpExecArray | null
      while ((match = combined.exec(value))) {
        const [whole, rawTarget, , label, rawCites] = match
        if (rawTarget) {
          const target = rawTarget.trim()
          const slug = options.resolveWikiLink ? options.resolveWikiLink(target) : target
          if (!slug) continue
          if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) })
          out.push({
            type: 'link',
            url: `#page/${encodeURIComponent(slug)}`,
            children: [{ type: 'text', value: (label ?? target).trim() }],
            data: { hProperties: { className: ['wikilink'] } },
          })
          last = match.index + whole.length
          continue
        }
        if (rawCites) {
          const numbers = rawCites
            .split(/[,，]/)
            .map((n) => Number(n.trim()))
            .filter((n) => Number.isInteger(n) && citations.has(n))
          if (!numbers.length) continue
          if (match.index > last) out.push({ type: 'text', value: value.slice(last, match.index) })
          numbers.forEach((n, i) => {
            if (i > 0) out.push({ type: 'text', value: ' ' })
            out.push({
              type: 'link',
              url: `#cite/${n}`,
              children: [{ type: 'text', value: String(n) }],
              data: { hProperties: { className: ['cite-ref'], 'data-cite': String(n) } },
            })
          })
          last = match.index + whole.length
        }
      }
      if (!out.length) return
      if (last < value.length) out.push({ type: 'text', value: value.slice(last) })
      parent.children.splice(index, 1, ...out)
      return index + out.length
    })
  }
}
