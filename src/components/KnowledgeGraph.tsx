import { useEffect, useRef, useState } from 'react'
import type { GraphData, GraphNode } from '../lib/types'

type SimNode = GraphNode & {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  phase: number
}

type SimEdge = {
  source: SimNode
  target: SimNode
  kind: 'tree' | 'link'
  phase: number
}

function rgba(hex: string, alpha: number): string {
  const value = hex.replace('#', '')
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
  const int = Number.parseInt(full.slice(0, 6), 16)
  if (!Number.isFinite(int)) return `rgba(143, 211, 255, ${alpha})`
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`
}

function makeGlow(color: string): HTMLCanvasElement {
  const size = 96
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  gradient.addColorStop(0, rgba(color, 0.85))
  gradient.addColorStop(0.35, rgba(color, 0.3))
  gradient.addColorStop(1, rgba(color, 0))
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return canvas
}

export function KnowledgeGraph({ data, onOpen }: { data: GraphData | null; onOpen: (node: GraphNode) => void }) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const onOpenRef = useRef(onOpen)
  const [tip, setTip] = useState<{ x: number; y: number; node: GraphNode } | null>(null)

  useEffect(() => {
    onOpenRef.current = onOpen
  }, [onOpen])

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas || !data) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const glowCache = new Map<string, HTMLCanvasElement>()
    let width = wrap.clientWidth || 800
    let height = wrap.clientHeight || 480
    let centerX = width * 0.65
    let centerY = height * 0.5
    let stars: { x: number; y: number; r: number; phase: number }[] = []
    let nodes: SimNode[] = []
    let edges: SimEdge[] = []
    let hovered: SimNode | null = null
    let raf = 0
    let disposed = false

    const nodeRadius = (node: GraphNode) => Math.max(2.6, node.size)

    const seedPositions = () => {
      const bySpace = new Map<string, SimNode[]>()
      for (const node of nodes) {
        const list = bySpace.get(node.spaceId) ?? []
        list.push(node)
        bySpace.set(node.spaceId, list)
      }
      const spaceIds = [...bySpace.keys()]
      const radius = Math.min(width, height) * 0.26
      spaceIds.forEach((spaceId, spaceIndex) => {
        const angle = (Math.PI * 2 * spaceIndex) / Math.max(1, spaceIds.length) - Math.PI / 2
        const spaceX = spaceIds.length === 1 ? centerX : centerX + Math.cos(angle) * radius
        const spaceY = spaceIds.length === 1 ? centerY : centerY + Math.sin(angle) * radius * 0.82
        const group = bySpace.get(spaceId) ?? []
        const spaceNode = group.find((node) => node.type === 'space')
        if (spaceNode) {
          spaceNode.x = spaceX
          spaceNode.y = spaceY
        }
        const wikis = group.filter((node) => node.type === 'wiki')
        wikis.forEach((wiki, wikiIndex) => {
          const wikiAngle = angle + ((wikiIndex - (wikis.length - 1) / 2) * Math.PI) / 5
          wiki.x = spaceX + Math.cos(wikiAngle) * 92
          wiki.y = spaceY + Math.sin(wikiAngle) * 76
          const pages = group.filter((node) => node.type === 'page' && node.wikiId === wiki.wikiId)
          pages.forEach((page, pageIndex) => {
            const pageAngle = wikiAngle + (pageIndex / Math.max(1, pages.length)) * Math.PI * 2
            page.x = wiki.x + Math.cos(pageAngle) * (38 + (pageIndex % 3) * 22)
            page.y = wiki.y + Math.sin(pageAngle) * (32 + (pageIndex % 2) * 18)
          })
        })
        // Orphan pages (when a wiki node was capped away) orbit the space.
        for (const page of group.filter((node) => node.type === 'page' && !group.some((w) => w.type === 'wiki' && w.wikiId === node.wikiId))) {
          const pageAngle = Math.random() * Math.PI * 2
          page.x = spaceX + Math.cos(pageAngle) * 120
          page.y = spaceY + Math.sin(pageAngle) * 90
        }
      })
      for (const node of nodes) {
        if (!Number.isFinite(node.x)) {
          node.x = centerX + (Math.random() - 0.5) * width * 0.5
          node.y = centerY + (Math.random() - 0.5) * height * 0.5
        }
        node.x = Math.max(42, Math.min(width - 42, node.x))
        node.y = Math.max(42, Math.min(height - 42, node.y))
        node.vx = 0
        node.vy = 0
      }
    }

    const build = () => {
      const byId = new Map<string, SimNode>()
      nodes = data.nodes.map((node, index) => {
        const sim: SimNode = {
          ...node,
          r: nodeRadius(node),
          x: Number.NaN,
          y: Number.NaN,
          vx: 0,
          vy: 0,
          phase: index * 0.73 + Math.random() * 0.4,
        }
        byId.set(node.id, sim)
        return sim
      })
      edges = data.edges
        .map((edge, index) => {
          const source = byId.get(edge.source)
          const target = byId.get(edge.target)
          if (!source || !target) return null
          return { source, target, kind: edge.kind, phase: (index % 11) / 11 }
        })
        .filter((edge): edge is SimEdge => Boolean(edge))
      seedPositions()
    }

    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const nextWidth = Math.max(320, Math.round(rect.width))
      const nextHeight = Math.max(320, Math.round(rect.height))
      const ratioX = width > 0 ? nextWidth / width : 1
      const ratioY = height > 0 ? nextHeight / height : 1
      width = nextWidth
      height = nextHeight
      centerX = width > 900 ? width * 0.65 : width * 0.52
      centerY = height * 0.5
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      stars = Array.from({ length: Math.round(Math.min(150, (width * height) / 9000)) }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() * 1.2 + 0.25,
        phase: Math.random() * Math.PI * 2,
      }))
      if (nodes.length) {
        for (const node of nodes) {
          node.x = Number.isFinite(node.x) ? Math.max(42, Math.min(width - 42, node.x * ratioX)) : Number.NaN
          node.y = Number.isFinite(node.y) ? Math.max(42, Math.min(height - 42, node.y * ratioY)) : Number.NaN
        }
        seedPositions()
        for (let i = 0; i < 50; i++) simulate(1 - i / 50)
      }
    }

    const simulate = (alpha: number) => {
      const count = nodes.length
      for (let i = 0; i < count; i++) {
        const a = nodes[i]!
        for (let j = i + 1; j < count; j++) {
          const b = nodes[j]!
          let dx = a.x - b.x
          let dy = a.y - b.y
          let dist2 = dx * dx + dy * dy
          if (dist2 < 1) {
            dx = (Math.random() - 0.5) * 2
            dy = (Math.random() - 0.5) * 2
            dist2 = 4
          }
          if (dist2 > 360 * 360) continue
          let strength = ((a.type === 'space' || b.type === 'space' ? 1250 : 440) * alpha) / dist2
          if ((a.type === 'space' || b.type === 'space') && a.spaceId === b.spaceId) strength *= 0.28
          const dist = Math.sqrt(dist2)
          const fx = (dx / dist) * strength
          const fy = (dy / dist) * strength
          a.vx += fx
          a.vy += fy
          b.vx -= fx
          b.vy -= fy
        }
      }

      for (const edge of edges) {
        const dx = edge.target.x - edge.source.x
        const dy = edge.target.y - edge.source.y
        const dist = Math.sqrt(dx * dx + dy * dy) || 1
        const isSpaceEdge = edge.kind === 'tree' && edge.source.type === 'space'
        const rest = edge.kind === 'link' ? 82 : isSpaceEdge ? 110 : 64
        const force = ((dist - rest) / dist) * (isSpaceEdge ? 0.07 : edge.kind === 'tree' ? 0.045 : 0.02) * alpha
        const fx = dx * force
        const fy = dy * force
        edge.source.vx += fx
        edge.source.vy += fy
        edge.target.vx -= fx
        edge.target.vy -= fy
      }

      for (const node of nodes) {
        const gravity = node.type === 'space' ? 0.007 : 0.0009
        node.vx += (centerX - node.x) * gravity * alpha
        node.vy += (centerY - node.y) * gravity * alpha
        node.vx *= 0.9
        node.vy *= 0.9
        const maxSpeed = 4
        node.vx = Math.max(-maxSpeed, Math.min(maxSpeed, node.vx))
        node.vy = Math.max(-maxSpeed, Math.min(maxSpeed, node.vy))
        node.x += node.vx
        node.y += node.vy
        node.x = Math.max(38, Math.min(width - 38, node.x))
        node.y = Math.max(34, Math.min(height - 34, node.y))
      }
    }

    const drawStars = (time: number) => {
      for (const star of stars) {
        const alpha = 0.16 + (Math.sin(time / 1400 + star.phase) + 1) * 0.12
        ctx.fillStyle = `rgba(180, 215, 255, ${alpha})`
        ctx.beginPath()
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height)
      const nebula = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.min(width, height) * 0.52)
      nebula.addColorStop(0, 'rgba(125, 207, 255, 0.055)')
      nebula.addColorStop(0.45, 'rgba(125, 207, 255, 0.02)')
      nebula.addColorStop(1, 'rgba(125, 207, 255, 0)')
      ctx.fillStyle = nebula
      ctx.fillRect(0, 0, width, height)
      drawStars(time)

      const connected = new Set<string>()
      if (hovered) {
        for (const edge of edges) {
          if (edge.source === hovered || edge.target === hovered) {
            connected.add(edge.source.id)
            connected.add(edge.target.id)
          }
        }
      }

      ctx.globalCompositeOperation = 'lighter'
      for (const edge of edges) {
        const active = hovered && (edge.source === hovered || edge.target === hovered)
        const dim = hovered && !active
        const spaceEdge = edge.kind === 'tree' && edge.source.type === 'space'
        const base = edge.kind === 'link'
          ? rgba('#7dcfff', 0.22)
          : spaceEdge
            ? rgba('#b9e7ff', 0.26)
            : rgba('#e2b45c', 0.15)
        ctx.strokeStyle = active ? rgba('#b9e7ff', 0.7) : base
        ctx.lineWidth = active ? 1.25 : spaceEdge ? 1.05 : 0.8
        ctx.globalAlpha = dim ? 0.25 : 1
        ctx.beginPath()
        ctx.moveTo(edge.source.x, edge.source.y)
        ctx.lineTo(edge.target.x, edge.target.y)
        ctx.stroke()

        if (edge.phase * 1000 < 550) {
          const t = ((time / 2600 + edge.phase) % 1 + 1) % 1
          const x = edge.source.x + (edge.target.x - edge.source.x) * t
          const y = edge.source.y + (edge.target.y - edge.source.y) * t
          ctx.fillStyle = rgba(edge.kind === 'link' ? '#9fe4ff' : '#f0c96b', dim ? 0.12 : 0.85)
          ctx.beginPath()
          ctx.arc(x, y, active ? 2 : 1.25, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.globalAlpha = 1

      for (const node of nodes) {
        if (!glowCache.has(node.color)) glowCache.set(node.color, makeGlow(node.color))
        const glow = glowCache.get(node.color)!
        const dim = hovered && hovered !== node && !connected.has(node.id)
        const breathe = 1 + Math.sin(time / 900 + node.phase) * 0.08
        const glowSize = node.r * (node.type === 'space' ? 7 : node.type === 'wiki' ? 5.4 : 4) * breathe
        ctx.globalAlpha = dim ? 0.25 : node.type === 'page' ? 0.72 : 0.95
        ctx.drawImage(glow, node.x - glowSize / 2, node.y - glowSize / 2, glowSize, glowSize)

        ctx.globalAlpha = dim ? 0.3 : 1
        ctx.fillStyle = node.color
        ctx.beginPath()
        ctx.arc(node.x, node.y, node.r * (hovered === node ? 1.18 : 1), 0, Math.PI * 2)
        ctx.fill()

        if (node.type === 'space') {
          ctx.strokeStyle = rgba(node.color, 0.32)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.arc(node.x, node.y, node.r + 7 + Math.sin(time / 700 + node.phase) * 2, 0, Math.PI * 2)
          ctx.stroke()

          // rotating orbital rings for a radar-like HUD feel
          ctx.save()
          ctx.translate(node.x, node.y)
          for (const [radius, speed, alpha] of [
            [node.r + 16, 0.00022, 0.2],
            [node.r + 30, -0.00014, 0.11],
          ] as const) {
            ctx.save()
            ctx.rotate(time * speed + node.phase)
            ctx.strokeStyle = rgba(node.color, alpha)
            ctx.lineWidth = 0.8
            ctx.setLineDash([2, 7])
            ctx.beginPath()
            ctx.ellipse(0, 0, radius, radius * 0.55, 0, 0, Math.PI * 2)
            ctx.stroke()
            ctx.restore()
          }
          ctx.setLineDash([])
          ctx.restore()

          // expanding pulse ring
          const pulse = ((time / 2800 + node.phase) % 1 + 1) % 1
          ctx.strokeStyle = rgba(node.color, 0.32 * (1 - pulse))
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.arc(node.x, node.y, node.r + 9 + pulse * 52, 0, Math.PI * 2)
          ctx.stroke()

          // rotating radar sweep
          const sweep = time * 0.0007 + node.phase
          for (let i = 0; i < 4; i++) {
            const angle = sweep - i * 0.14
            ctx.strokeStyle = rgba(node.color, 0.16 - i * 0.035)
            ctx.lineWidth = 0.8
            ctx.beginPath()
            ctx.arc(node.x, node.y, node.r + 14, angle, angle + 0.09)
            ctx.stroke()
          }

          // small satellites
          for (let i = 0; i < 3; i++) {
            const angle = time * 0.00035 * (i % 2 === 0 ? 1 : -1) + node.phase + (i * Math.PI * 2) / 3
            const orbit = node.r + 18 + i * 7
            const sx = node.x + Math.cos(angle) * orbit
            const sy = node.y + Math.sin(angle) * orbit * 0.55
            ctx.fillStyle = rgba(node.color, dim ? 0.15 : 0.65)
            ctx.beginPath()
            ctx.arc(sx, sy, 1.1, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        if ((node.type === 'space' && width > 560) || (node.type === 'wiki' && width > 700)) {
          ctx.globalAlpha = dim ? 0.18 : 0.92
          ctx.font = node.type === 'space' ? '500 11px ui-monospace, "SF Mono", monospace' : '10px ui-monospace, "SF Mono", monospace'
          ctx.fillStyle = node.type === 'space' ? '#e9edf3' : '#aebccd'
          ctx.shadowColor = rgba(node.color, 0.8)
          ctx.shadowBlur = 6
          ctx.fillText(node.label, node.x + node.r + 8, node.y + 3.5)
          ctx.shadowBlur = 0
        }

        if (hovered === node) {
          ctx.globalAlpha = 1
          ctx.strokeStyle = rgba(node.color, 0.9)
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(node.x, node.y, node.r + 5, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    const loop = (time: number) => {
      if (disposed) return
      if (!document.hidden) {
        simulate(0.024)
        draw(time)
      }
      raf = requestAnimationFrame(loop)
    }

    const hitTest = (x: number, y: number): SimNode | null => {
      let best: SimNode | null = null
      let bestDistance = Number.POSITIVE_INFINITY
      for (const node of nodes) {
        const distance = Math.hypot(node.x - x, node.y - y)
        if (distance < Math.max(node.r + 8, 14) && distance < bestDistance) {
          best = node
          bestDistance = distance
        }
      }
      return best
    }

    const pointer = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const onMove = (event: MouseEvent) => {
      const { x, y } = pointer(event)
      const next = hitTest(x, y)
      hovered = next
      canvas.style.cursor = next ? 'pointer' : 'default'
      if (next) {
        setTip({ x: event.clientX + 18, y: event.clientY + 16, node: next })
      } else {
        setTip(null)
      }
      if (reduceMotion) draw(performance.now())
    }

    const onLeave = () => {
      hovered = null
      setTip(null)
      canvas.style.cursor = 'default'
      if (reduceMotion) draw(performance.now())
    }

    const onClick = (event: MouseEvent) => {
      const { x, y } = pointer(event)
      const node = hitTest(x, y)
      if (node) onOpenRef.current(node)
    }

    build()
    resize()
    for (let i = 0; i < 160; i++) simulate(1 - i / 170)
    if (reduceMotion) {
      draw(0)
    } else {
      raf = requestAnimationFrame(loop)
    }

    const observer = new ResizeObserver(() => {
      resize()
      if (reduceMotion) draw(0)
    })
    observer.observe(wrap)
    canvas.addEventListener('mousemove', onMove)
    canvas.addEventListener('mouseleave', onLeave)
    canvas.addEventListener('click', onClick)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      observer.disconnect()
      canvas.removeEventListener('mousemove', onMove)
      canvas.removeEventListener('mouseleave', onLeave)
      canvas.removeEventListener('click', onClick)
    }
  }, [data])

  return (
    <div ref={wrapRef} className="knowledge-graph" aria-hidden="true">
      <canvas ref={canvasRef} />
      {tip && (
        <div className="graph-tooltip" style={{ left: tip.x + 16, top: tip.y + 14 }}>
          <span className={`graph-tip-type is-${tip.node.type}`}>{tip.node.type === 'space' ? 'SCENE' : tip.node.type === 'wiki' ? 'WIKI' : 'PAGE'}</span>
          <strong>{tip.node.label}</strong>
          <small>{tip.node.subtitle}</small>
          <em>点击打开</em>
        </div>
      )}
    </div>
  )
}
