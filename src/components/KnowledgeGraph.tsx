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
  const size = 128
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
    type Star = {
      x: number
      y: number
      r: number
      phase: number
      depth: number
      hue: 'white' | 'cyan' | 'amber'
    }
    type Meteor = { x: number; y: number; vx: number; vy: number; life: number; max: number }
    let stars: Star[] = []
    let meteors: Meteor[] = []
    let nextMeteor = 0
    const parallax = { x: 0, y: 0 }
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
      centerY = width < 560 ? height * 0.72 : height * 0.5
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const starCount = Math.round(Math.min(620, Math.max(180, (width * height) / 2200)))
      stars = Array.from({ length: starCount }, (_, index) => {
        const inBand = index < starCount * 0.42
        let x: number
        let y: number
        if (inBand) {
          const t = Math.random()
          const baseX = -width * 0.12 + t * width * 1.24
          const baseY = height * 0.88 - t * height * 0.72
          const spread = (Math.random() + Math.random() + Math.random() - 1.5) * height * 0.14
          x = baseX + spread * 0.7
          y = baseY + spread
        } else {
          x = Math.random() * width
          y = Math.random() * height
        }
        const hueRoll = Math.random()
        const hue: Star['hue'] = hueRoll < 0.06 ? 'amber' : hueRoll < 0.2 ? 'cyan' : 'white'
        return {
          x,
          y,
          r: Math.pow(Math.random(), 2) * 1.5 + 0.24,
          phase: Math.random() * Math.PI * 2,
          depth: 0.2 + Math.random() * 0.8,
          hue,
        }
      })
      meteors = []
      nextMeteor = 0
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
        const rest = edge.kind === 'link' ? 82 : isSpaceEdge ? 150 : 64
        const force = ((dist - rest) / dist) * (isSpaceEdge ? 0.07 : edge.kind === 'tree' ? 0.045 : 0.02) * alpha
        const fx = dx * force
        const fy = dy * force
        edge.source.vx += fx
        edge.source.vy += fy
        edge.target.vx -= fx
        edge.target.vy -= fy
      }

      for (const node of nodes) {
        const gravity = node.type === 'space' ? 0.02 : 0.0009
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

    const starColor = (hue: Star['hue'], alpha: number): string => {
      if (hue === 'amber') return `rgba(246, 211, 146, ${alpha})`
      if (hue === 'cyan') return `rgba(150, 225, 255, ${alpha})`
      return `rgba(214, 228, 255, ${alpha})`
    }

    const drawCosmos = (time: number, dt: number) => {
      ctx.globalCompositeOperation = 'lighter'

      // nebula clouds
      const clouds = [
        { x: 0.73, y: 0.4, r: 0.55, color: '125, 207, 255', alpha: 0.055, drift: Math.sin(time / 9000) * 0.02 },
        { x: 0.44, y: 0.66, r: 0.5, color: '128, 104, 255', alpha: 0.06, drift: Math.cos(time / 11000) * 0.02 },
        { x: 0.28, y: 0.2, r: 0.4, color: '226, 180, 92', alpha: 0.035, drift: Math.sin(time / 14000) * 0.012 },
      ]
      for (const cloud of clouds) {
        const cx = (cloud.x + cloud.drift) * width
        const cy = (cloud.y + Math.sin(time / 12000 + cloud.x * 7) * 0.015) * height
        const radius = cloud.r * Math.max(width, height) * 0.7
        const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
        gradient.addColorStop(0, `rgba(${cloud.color}, ${cloud.alpha})`)
        gradient.addColorStop(0.55, `rgba(${cloud.color}, ${cloud.alpha * 0.35})`)
        gradient.addColorStop(1, `rgba(${cloud.color}, 0)`)
        ctx.fillStyle = gradient
        ctx.fillRect(0, 0, width, height)
      }

      // milky way haze band
      ctx.save()
      ctx.translate(width * 0.64, height * 0.46)
      ctx.rotate(-0.42)
      const band = ctx.createLinearGradient(0, -height * 0.22, 0, height * 0.22)
      band.addColorStop(0, 'rgba(130, 155, 255, 0)')
      band.addColorStop(0.42, 'rgba(145, 165, 255, 0.035)')
      band.addColorStop(0.5, 'rgba(225, 205, 255, 0.07)')
      band.addColorStop(0.58, 'rgba(145, 165, 255, 0.035)')
      band.addColorStop(1, 'rgba(130, 155, 255, 0)')
      ctx.fillStyle = band
      ctx.fillRect(-width, -height * 0.22, width * 2, height * 0.44)
      ctx.restore()

      // starfield with parallax + twinkle
      for (const star of stars) {
        const shift = star.depth * 6
        const x = star.x + parallax.x * shift
        const y = star.y + parallax.y * shift
        const twinkle = 0.55 + Math.sin(time / (750 + star.depth * 900) + star.phase) * 0.45
        const alpha = (0.1 + star.depth * 0.58) * (0.55 + twinkle * 0.45)
        ctx.fillStyle = starColor(star.hue, alpha)
        if (star.r < 0.8) {
          ctx.fillRect(x, y, 1, 1)
        } else {
          ctx.beginPath()
          ctx.arc(x, y, star.r, 0, Math.PI * 2)
          ctx.fill()
        }
        if (star.depth > 0.88 && twinkle > 0.8) {
          ctx.strokeStyle = starColor(star.hue, alpha * 0.4)
          ctx.lineWidth = 0.6
          const flare = 2.5 + star.r * 2.5
          ctx.beginPath()
          ctx.moveTo(x - flare, y)
          ctx.lineTo(x + flare, y)
          ctx.moveTo(x, y - flare)
          ctx.lineTo(x, y + flare)
          ctx.stroke()
        }
      }

      // shooting stars
      if (!reduceMotion && width > 560) {
        if (time > nextMeteor && meteors.length < 2) {
          const speed = 0.3 + Math.random() * 0.2
          meteors.push({
            x: width * (0.5 + Math.random() * 0.55),
            y: height * Math.random() * 0.3,
            vx: -speed,
            vy: speed * 0.55,
            life: 0,
            max: 850 + Math.random() * 550,
          })
          nextMeteor = time + 3200 + Math.random() * 5200
        }
        for (const meteor of meteors) {
          meteor.life += dt
          meteor.x += meteor.vx * dt
          meteor.y += meteor.vy * dt
        }
        meteors = meteors.filter((meteor) => meteor.life < meteor.max)
        for (const meteor of meteors) {
          const progress = meteor.life / meteor.max
          const alpha = Math.sin(progress * Math.PI) * 0.85
          const tailX = meteor.x - meteor.vx * 210
          const tailY = meteor.y - meteor.vy * 210
          const trail = ctx.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
          trail.addColorStop(0, `rgba(255, 255, 255, ${alpha})`)
          trail.addColorStop(0.25, `rgba(190, 230, 255, ${alpha * 0.55})`)
          trail.addColorStop(1, 'rgba(125, 207, 255, 0)')
          ctx.strokeStyle = trail
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.moveTo(meteor.x, meteor.y)
          ctx.lineTo(tailX, tailY)
          ctx.stroke()
          ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`
          ctx.beginPath()
          ctx.arc(meteor.x, meteor.y, 1.5, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.globalCompositeOperation = 'source-over'
    }

    const drawGlobe = (node: SimNode, time: number, dim: boolean) => {
      const R = node.r * 1.38 * (1 + Math.sin(time / 1400 + node.phase) * 0.055)
      const alphaBase = dim ? 0.22 : 1

      const body = ctx.createRadialGradient(
        node.x - R * 0.38,
        node.y - R * 0.42,
        R * 0.08,
        node.x,
        node.y,
        R * 1.06,
      )
      body.addColorStop(0, `rgba(235, 248, 255, ${0.72 * alphaBase})`)
      body.addColorStop(0.16, rgba(node.color, 0.62 * alphaBase))
      body.addColorStop(0.52, rgba(node.color, 0.3 * alphaBase))
      body.addColorStop(0.85, rgba(node.color, 0.12 * alphaBase))
      body.addColorStop(1, `rgba(4, 8, 13, ${0.92 * alphaBase})`)
      ctx.fillStyle = body
      ctx.beginPath()
      ctx.arc(node.x, node.y, R, 0, Math.PI * 2)
      ctx.fill()

      ctx.save()
      ctx.beginPath()
      ctx.arc(node.x, node.y, R, 0, Math.PI * 2)
      ctx.clip()

      const rotation = time * 0.00017 + node.phase
      const tilt = -0.34 + Math.sin(time / 6200 + node.phase) * 0.05
      ctx.save()
      ctx.translate(node.x, node.y)
      ctx.rotate(tilt)
      ctx.lineWidth = 0.7

      // longitudes: ellipses whose width changes as the globe spins
      for (let i = 0; i < 6; i++) {
        const phi = rotation + (i * Math.PI) / 6
        const rx = Math.max(0.4, Math.abs(Math.sin(phi)) * R)
        const front = Math.cos(phi) > 0
        ctx.strokeStyle = `rgba(220, 245, 255, ${(front ? 0.44 : 0.1) * alphaBase})`
        ctx.beginPath()
        ctx.ellipse(0, 0, rx, R, 0, 0, Math.PI * 2)
        ctx.stroke()
      }

      // latitudes
      for (const lat of [-1.15, -0.62, 0, 0.62, 1.15]) {
        const y = Math.sin(lat) * R
        const rx = Math.cos(lat) * R
        ctx.strokeStyle = `rgba(220, 245, 255, ${(lat === 0 ? 0.3 : 0.17) * alphaBase})`
        ctx.beginPath()
        ctx.ellipse(0, y, Math.max(0.5, rx), Math.max(0.5, rx * 0.24), 0, 0, Math.PI * 2)
        ctx.stroke()
      }

      // a bright latitude sweeps up and down like a scan pass
      const scan = Math.sin(time / 2600 + node.phase) * 1.1
      const scanY = Math.sin(scan) * R
      const scanRx = Math.cos(scan) * R
      ctx.strokeStyle = `rgba(230, 248, 255, ${0.42 * alphaBase})`
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.ellipse(0, scanY, Math.max(0.5, scanRx), Math.max(0.5, scanRx * 0.24), 0, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      // glossy highlight
      const gloss = ctx.createRadialGradient(
        node.x - R * 0.4,
        node.y - R * 0.44,
        0,
        node.x - R * 0.4,
        node.y - R * 0.44,
        R * 0.8,
      )
      gloss.addColorStop(0, `rgba(255, 255, 255, ${0.3 * alphaBase})`)
      gloss.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.fillStyle = gloss
      ctx.beginPath()
      ctx.arc(node.x, node.y, R, 0, Math.PI * 2)
      ctx.fill()

      // terminator shadow for volume
      const shade = ctx.createRadialGradient(
        node.x + R * 0.45,
        node.y + R * 0.5,
        R * 0.05,
        node.x,
        node.y,
        R * 1.1,
      )
      shade.addColorStop(0, 'rgba(0, 0, 0, 0)')
      shade.addColorStop(0.58, 'rgba(0, 0, 0, 0.08)')
      shade.addColorStop(1, 'rgba(0, 0, 0, 0.58)')
      ctx.fillStyle = shade
      ctx.fillRect(node.x - R, node.y - R, R * 2, R * 2)
      ctx.restore()

      // atmosphere + rim light
      ctx.strokeStyle = rgba(node.color, 0.14 * alphaBase)
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.arc(node.x, node.y, R + 2, 0, Math.PI * 2)
      ctx.stroke()

      ctx.strokeStyle = rgba(node.color, 0.72 * alphaBase)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(node.x, node.y, R, 0, Math.PI * 2)
      ctx.stroke()

      // outer HUD ring
      ctx.strokeStyle = rgba(node.color, 0.26 * alphaBase)
      ctx.beginPath()
      ctx.arc(node.x, node.y, R + 9 + Math.sin(time / 700 + node.phase) * 2, 0, Math.PI * 2)
      ctx.stroke()

      // rotating orbital rings
      ctx.save()
      ctx.translate(node.x, node.y)
      for (const [radius, speed, alpha] of [
        [R + 20, 0.00022, 0.2],
        [R + 34, -0.00014, 0.1],
      ] as const) {
        ctx.save()
        ctx.rotate(time * speed + node.phase)
        ctx.strokeStyle = rgba(node.color, alpha * alphaBase)
        ctx.lineWidth = 0.8
        ctx.setLineDash([2, 7])
        ctx.beginPath()
        ctx.ellipse(0, 0, radius, radius * 0.55, 0, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }
      ctx.setLineDash([])
      ctx.restore()

      // expanding pulse
      const pulse = ((time / 3000 + node.phase) % 1 + 1) % 1
      ctx.strokeStyle = rgba(node.color, 0.3 * (1 - pulse) * alphaBase)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(node.x, node.y, R + 10 + pulse * 58, 0, Math.PI * 2)
      ctx.stroke()

      // radar sweep
      const sweep = time * 0.0007 + node.phase
      for (let i = 0; i < 4; i++) {
        const angle = sweep - i * 0.14
        ctx.strokeStyle = rgba(node.color, (0.16 - i * 0.035) * alphaBase)
        ctx.lineWidth = 0.8
        ctx.beginPath()
        ctx.arc(node.x, node.y, R + 15, angle, angle + 0.09)
        ctx.stroke()
      }

      // satellites
      for (let i = 0; i < 3; i++) {
        const angle = time * 0.00035 * (i % 2 === 0 ? 1 : -1) + node.phase + (i * Math.PI * 2) / 3
        const orbit = R + 22 + i * 8
        ctx.fillStyle = rgba(node.color, dim ? 0.12 : 0.7)
        ctx.beginPath()
        ctx.arc(node.x + Math.cos(angle) * orbit, node.y + Math.sin(angle) * orbit * 0.55, 1.2, 0, Math.PI * 2)
        ctx.fill()
      }

      return R
    }

    const draw = (time: number, dt = 16) => {
      ctx.clearRect(0, 0, width, height)
      const nebula = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, Math.min(width, height) * 0.52)
      nebula.addColorStop(0, 'rgba(125, 207, 255, 0.055)')
      nebula.addColorStop(0.45, 'rgba(125, 207, 255, 0.02)')
      nebula.addColorStop(1, 'rgba(125, 207, 255, 0)')
      ctx.fillStyle = nebula
      ctx.fillRect(0, 0, width, height)
      drawCosmos(time, dt)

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
      const compact = width < 560
      for (const edge of edges) {
        if (compact) break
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
        if (compact && node.type !== 'space') continue
        if (!glowCache.has(node.color)) glowCache.set(node.color, makeGlow(node.color))
        const glow = glowCache.get(node.color)!
        const dim = hovered && hovered !== node && !connected.has(node.id)
        const breathe = 1 + Math.sin(time / 1100 + node.phase) * 0.05
        const globeR = node.type === 'space' ? node.r * 1.38 * (1 + Math.sin(time / 1400 + node.phase) * 0.055) : 0
        const visualR = globeR || node.r * breathe
        const glowSize = visualR * (node.type === 'space' ? 6.2 : node.type === 'wiki' ? 5.6 : 4.6)
        ctx.globalAlpha = dim ? 0.2 : node.type === 'page' ? 0.7 : 0.95
        ctx.drawImage(glow, node.x - glowSize / 2, node.y - glowSize / 2, glowSize, glowSize)

        if (node.type === 'space') {
          ctx.globalCompositeOperation = 'source-over'
          drawGlobe(node, time, Boolean(dim))
          if ((width > 560)) {
            ctx.globalAlpha = dim ? 0.18 : 0.94
            ctx.font = '500 11px ui-monospace, "SF Mono", monospace'
            ctx.fillStyle = '#e9edf3'
            ctx.shadowColor = rgba(node.color, 0.8)
            ctx.shadowBlur = 7
            ctx.fillText(node.label, node.x + globeR + 13, node.y + 4)
            ctx.shadowBlur = 0
          }
          if (hovered === node) {
            ctx.globalAlpha = 1
            ctx.strokeStyle = rgba(node.color, 0.9)
            ctx.lineWidth = 1.3
            ctx.beginPath()
            ctx.arc(node.x, node.y, globeR + 6, 0, Math.PI * 2)
            ctx.stroke()
          }
          ctx.globalCompositeOperation = 'lighter'
          continue
        }

        ctx.globalAlpha = dim ? 0.3 : 1
        ctx.fillStyle = node.color
        ctx.beginPath()
        ctx.arc(node.x, node.y, visualR * (hovered === node ? 1.16 : 1), 0, Math.PI * 2)
        ctx.fill()

        if (node.type === 'wiki') {
          // a thin rotating ring gives wiki nodes their own axial motion
          ctx.save()
          ctx.translate(node.x, node.y)
          ctx.rotate(time * 0.00028 + node.phase)
          ctx.strokeStyle = rgba(node.color, dim ? 0.1 : 0.3)
          ctx.lineWidth = 0.8
          ctx.beginPath()
          ctx.ellipse(0, 0, visualR + 7, (visualR + 7) * 0.34, 0, 0, Math.PI * 2)
          ctx.stroke()
          ctx.restore()
        }

        if (node.type === 'wiki' && width > 700) {
          ctx.globalCompositeOperation = 'source-over'
          ctx.globalAlpha = dim ? 0.18 : 0.92
          ctx.font = '10px ui-monospace, "SF Mono", monospace'
          ctx.fillStyle = '#aebccd'
          ctx.shadowColor = rgba(node.color, 0.8)
          ctx.shadowBlur = 6
          ctx.fillText(node.label, node.x + visualR + 8, node.y + 3.5)
          ctx.shadowBlur = 0
          ctx.globalCompositeOperation = 'lighter'
        }

        if (hovered === node) {
          ctx.globalAlpha = 1
          ctx.strokeStyle = rgba(node.color, 0.9)
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.arc(node.x, node.y, visualR + 5, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    let lastFrame = 0
    const loop = (time: number) => {
      if (disposed) return
      const dt = lastFrame ? Math.min(64, time - lastFrame) : 16
      lastFrame = time
      if (!document.hidden) {
        simulate(0.024)
        draw(time, dt)
      }
      raf = requestAnimationFrame(loop)
    }

    const hitTest = (x: number, y: number): SimNode | null => {
      let best: SimNode | null = null
      let bestDistance = Number.POSITIVE_INFINITY
      for (const node of nodes) {
        if (width < 560 && node.type !== 'space') continue
        const distance = Math.hypot(node.x - x, node.y - y)
        const radius = node.type === 'space' ? node.r * 1.62 : Math.max(node.r + 8, 14)
        if (distance < radius && distance < bestDistance) {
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
      parallax.x = (x / width - 0.5) * 2
      parallax.y = (y / height - 0.5) * 2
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
      parallax.x = 0
      parallax.y = 0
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
      draw(0, 0)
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
