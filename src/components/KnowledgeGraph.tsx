import { useEffect, useRef, useState } from 'react'
import type { GraphData, GraphNode } from '../lib/types'

type Vec3 = { x: number; y: number; z: number }

type Particle = {
  dir: Vec3
  size: number
  color: string
  alpha: number
  nodeId?: string
  glow?: boolean
}

type RealNode = {
  node: GraphNode
  dir: Vec3
  tag: boolean
}

type SphereEdge = {
  a: number
  b: number
  kind: 'tree' | 'link'
  phase: number
}

type Star = {
  x: number
  y: number
  r: number
  phase: number
  depth: number
  hue: 'white' | 'cyan' | 'amber'
}

type Meteor = {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  max: number
}

const TAU = Math.PI * 2

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v.x, v.y, v.z) || 1
  return { x: v.x / length, y: v.y / length, z: v.z / length }
}

function scale(v: Vec3, amount: number): Vec3 {
  return { x: v.x * amount, y: v.y * amount, z: v.z * amount }
}

function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function basisFor(center: Vec3): [Vec3, Vec3] {
  const helper = Math.abs(center.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
  const u = normalize({
    x: center.y * helper.z - center.z * helper.y,
    y: center.z * helper.x - center.x * helper.z,
    z: center.x * helper.y - center.y * helper.x,
  })
  const v = normalize({
    x: center.y * u.z - center.z * u.y,
    y: center.z * u.x - center.x * u.z,
    z: center.x * u.y - center.y * u.x,
  })
  return [u, v]
}

function randomCap(center: Vec3, maxAngle: number, rand: () => number): Vec3 {
  const [u, v] = basisFor(center)
  const angle = Math.acos(1 - rand() * (1 - Math.cos(maxAngle)))
  const phi = rand() * TAU
  return normalize(
    add(add(scale(center, Math.cos(angle)), scale(u, Math.sin(angle) * Math.cos(phi))), scale(v, Math.sin(angle) * Math.sin(phi))),
  )
}

function fibonacciPoint(index: number, count: number): Vec3 {
  const y = 1 - (index / Math.max(1, count - 1)) * 2
  const radius = Math.sqrt(Math.max(0, 1 - y * y))
  const theta = index * 2.399963229728653
  return { x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius }
}

function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z
  dot = Math.max(-1, Math.min(1, dot))
  if (dot > 0.9995) {
    return normalize({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })
  }
  const theta = Math.acos(dot) * t
  const sinTheta = Math.sin(theta)
  const sinTotal = Math.sin(Math.acos(dot))
  const wa = Math.cos(theta) - (dot * sinTheta) / (sinTotal || 1)
  const wb = sinTheta / (sinTotal || 1)
  return normalize({ x: a.x * wa + b.x * wb, y: a.y * wa + b.y * wb, z: a.z * wa + b.z * wb })
}

function hashSeed(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value += 0x6d2b79f5
    let t = value
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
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
  gradient.addColorStop(0.32, rgba(color, 0.28))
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
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const graph: GraphData = data ?? {
      nodes: [],
      edges: [],
      stats: { spaces: 0, wikis: 0, pages: 0, nodes: 0, edges: 0 },
    }

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    let width = wrap.clientWidth || 800
    let height = wrap.clientHeight || 480
    let raf = 0
    let disposed = false
    let lastFrame = 0
    let yaw = 0.35
    let pitch = -0.16
    let yawVelocity = 0
    let hoveredId: string | null = null
    let pointerInside = false
    let dragging = false
    let dragMoved = 0
    let lastPointer = { x: 0, y: 0 }
    let parallax = { x: 0, y: 0 }

    let stars: Star[] = []
    let meteors: Meteor[] = []
    let nextMeteor = 0
    let particles: Particle[] = []
    let realNodes: RealNode[] = []
    let edges: SphereEdge[] = []
    let networkLines: { a: Vec3; b: Vec3 }[] = []
    let latitudeRings: Vec3[][] = []
    let meridianRings: Vec3[][] = []
    let hits: { id: string; node: GraphNode; x: number; y: number }[] = []
    const glowCache = new Map<string, HTMLCanvasElement>()

    // ---------------------------------------------------------- scene build

    const buildScene = () => {
      realNodes = []
      const spaceDirs = new Map<string, Vec3>()
      const spaceNodes = graph.nodes.filter((node) => node.type === 'space')
      spaceNodes.forEach((node, index) => {
        const dir =
          spaceNodes.length === 1
            ? normalize({ x: 0, y: -0.04, z: 1 })
            : fibonacciPoint(index, spaceNodes.length)
        spaceDirs.set(node.id, dir)
      })

      const wikiDirs = new Map<string, Vec3>()
      for (const node of graph.nodes.filter((item) => item.type === 'wiki')) {
        const parent = spaceDirs.get(`space:${node.spaceId}`) ?? normalize({ x: 0.15, y: 0.1, z: 0.98 })
        const dir = randomCap(parent, 1.02, mulberry32(hashSeed(node.id)))
        if (node.wikiId) wikiDirs.set(node.wikiId, dir)
      }

      const pageCount = graph.nodes.filter((node) => node.type === 'page').length
      let tagBudget = 18
      for (const node of graph.nodes) {
        let dir: Vec3
        if (node.type === 'space') {
          dir = spaceDirs.get(node.id) ?? normalize({ x: 0.15, y: 0.1, z: 0.98 })
        } else if (node.type === 'wiki') {
          dir = (node.wikiId && wikiDirs.get(node.wikiId)) || normalize({ x: 0.15, y: 0.1, z: 0.98 })
        } else {
          const spaceDir = spaceDirs.get(`space:${node.spaceId}`)
          const parent =
            spaceDir ||
            (node.wikiId && wikiDirs.get(node.wikiId)) ||
            normalize({ x: 0.15, y: 0.1, z: 0.98 })
          const spread = spaceNodes.length <= 1 ? 1.75 : 1.1
          dir = randomCap(parent, spread, mulberry32(hashSeed(node.id)))
        }
        const tag = node.type !== 'page' ? true : tagBudget > 0
        if (node.type === 'page' && tag) tagBudget -= 1
        realNodes.push({ node, dir, tag })
      }

      const rand = mulberry32(0x9e3779b9)
      particles = []
      const isCompact = width < 560
      const baseCount = isCompact ? 640 : 1380
      const budget = isCompact ? 1450 : 3200
      for (let i = 0; i < baseCount; i++) {
        const point = randomCap(fibonacciPoint(i, baseCount), 0.2, rand)
        const roll = rand()
        particles.push({
          dir: point,
          size: 0.5 + rand() * 1.55,
          color: roll < 0.1 ? '#f0c96b' : roll < 0.46 ? '#9fe4ff' : '#e6f5ff',
          alpha: 0.36 + rand() * 0.55,
          glow: rand() < 0.09,
        })
      }

      const ordered = [...realNodes].sort((a, b) => {
        const order = { space: 0, wiki: 1, page: 2 } as const
        return order[a.node.type] - order[b.node.type]
      })
      for (const real of ordered) {
        if (particles.length >= budget) break
        const count =
          real.node.type === 'space'
            ? isCompact ? 65 : 135
            : real.node.type === 'wiki'
              ? isCompact ? 34 : 70
              : Math.min(28, 10 + real.node.metric * 2)
        const cap = real.node.type === 'space' ? 0.72 : real.node.type === 'wiki' ? 0.44 : 0.16
        const nodeRand = mulberry32(hashSeed(`cluster:${real.node.id}`))
        for (let i = 0; i < count && particles.length < budget; i++) {
          const roll = nodeRand()
          particles.push({
            dir: randomCap(real.dir, cap, nodeRand),
            size: 0.45 + nodeRand() * 1.45,
            color: roll < 0.6 ? real.node.color : roll < 0.82 ? '#9fe4ff' : '#f2fbff',
            alpha: 0.34 + nodeRand() * 0.6,
            nodeId: real.node.id,
            glow: nodeRand() < 0.05,
          })
        }
      }

      const byId = new Map<string, number>()
      realNodes.forEach((real, index) => byId.set(real.node.id, index))
      edges = graph.edges
        .map((edge, index) => {
          const a = byId.get(edge.source)
          const b = byId.get(edge.target)
          if (a === undefined || b === undefined) return null
          return { a, b, kind: edge.kind, phase: (index % 13) / 13 }
        })
        .filter((edge): edge is SphereEdge => Boolean(edge))

      networkLines = []
      for (let i = 0; i < 110 && particles.length > 1; i++) {
        const a = particles[Math.floor(rand() * particles.length)]!
        const b = particles[Math.floor(rand() * particles.length)]!
        if (Math.abs(a.dir.x * b.dir.x + a.dir.y * b.dir.y + a.dir.z * b.dir.z) > 0.88) continue
        networkLines.push({ a: a.dir, b: b.dir })
      }

      latitudeRings = [-1.05, -0.52, 0, 0.52, 1.05].map((lat) =>
        Array.from({ length: 48 }, (_, i) => {
          const lon = (i / 48) * TAU
          return normalize({ x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.sin(lon) })
        }),
      )
      meridianRings = Array.from({ length: 8 }, (_, m) =>
        Array.from({ length: 48 }, (_, i) => {
          const lat = -Math.PI / 2 + (i / 47) * Math.PI
          const lon = (m / 8) * TAU
          return normalize({ x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.sin(lon) })
        }),
      )
    }

    const makeStars = () => {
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
          phase: Math.random() * TAU,
          depth: 0.2 + Math.random() * 0.8,
          hue,
        }
      })
      meteors = []
      nextMeteor = 0
    }

    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      width = Math.max(320, Math.round(rect.width))
      height = Math.max(300, Math.round(rect.height))
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      makeStars()
      buildScene()
      if (reduceMotion) draw(0, 0)
    }

    // ---------------------------------------------------------- cosmos

    const starColor = (hue: Star['hue'], alpha: number): string => {
      if (hue === 'amber') return `rgba(246, 211, 146, ${alpha})`
      if (hue === 'cyan') return `rgba(150, 225, 255, ${alpha})`
      return `rgba(214, 228, 255, ${alpha})`
    }

    const drawCosmos = (time: number, dt: number) => {
      ctx.globalCompositeOperation = 'lighter'

      const clouds = [
        { x: 0.73, y: 0.4, r: 0.55, color: '125, 207, 255', alpha: 0.05, drift: Math.sin(time / 9000) * 0.02 },
        { x: 0.44, y: 0.66, r: 0.5, color: '128, 104, 255', alpha: 0.055, drift: Math.cos(time / 11000) * 0.02 },
        { x: 0.28, y: 0.2, r: 0.4, color: '226, 180, 92', alpha: 0.03, drift: Math.sin(time / 14000) * 0.012 },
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
          ctx.arc(x, y, star.r, 0, TAU)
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
          ctx.arc(meteor.x, meteor.y, 1.5, 0, TAU)
          ctx.fill()
        }
      }

      ctx.globalCompositeOperation = 'source-over'
    }

    // ---------------------------------------------------------- globe

    const draw = (time: number, dt = 16) => {
      ctx.clearRect(0, 0, width, height)
      drawCosmos(time, dt)

      const compact = width < 560
      const centerX = compact ? width * 0.5 : width * 0.68
      const centerY = compact ? height * 0.68 : height * 0.5
      const baseR = compact ? Math.min(width * 0.44, height * 0.34) : Math.min(width * 0.33, height * 0.44)
      const R = baseR * (1 + Math.sin(time / 4200) * 0.018)
      const cosYaw = Math.cos(yaw)
      const sinYaw = Math.sin(yaw)
      const cosPitch = Math.cos(pitch)
      const sinPitch = Math.sin(pitch)

      const project = (dir: Vec3, radius = R) => {
        const x1 = dir.x * cosYaw + dir.z * sinYaw
        const z1 = -dir.x * sinYaw + dir.z * cosYaw
        const y1 = dir.y
        const y2 = y1 * cosPitch - z1 * sinPitch
        const z2 = y1 * sinPitch + z1 * cosPitch
        return { x: centerX + x1 * radius, y: centerY - y2 * radius, z: z2 }
      }

      // atmosphere
      ctx.globalCompositeOperation = 'lighter'
      const atmosphere = ctx.createRadialGradient(centerX, centerY, R * 0.55, centerX, centerY, R * 1.35)
      atmosphere.addColorStop(0, 'rgba(80, 190, 235, 0.07)')
      atmosphere.addColorStop(0.7, 'rgba(80, 190, 235, 0.035)')
      atmosphere.addColorStop(1, 'rgba(80, 190, 235, 0)')
      ctx.fillStyle = atmosphere
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'source-over'

      // rim
      ctx.save()
      ctx.shadowColor = 'rgba(110, 215, 255, 0.45)'
      ctx.shadowBlur = 28
      ctx.strokeStyle = 'rgba(125, 220, 255, 0.22)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(centerX, centerY, R, 0, TAU)
      ctx.stroke()
      ctx.restore()

      ctx.globalCompositeOperation = 'lighter'

      const drawRing = (ring: Vec3[], frontAlpha: number, backAlpha: number, color: string) => {
        ctx.lineWidth = 0.55
        for (let i = 0; i < ring.length; i++) {
          const a = project(ring[i]!)
          const b = project(ring[(i + 1) % ring.length]!)
          const front = a.z + b.z > 0
          ctx.strokeStyle = rgba(color, front ? frontAlpha : backAlpha)
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }

      for (const ring of latitudeRings) drawRing(ring, 0.2, 0.045, '#9fdcff')
      for (const ring of meridianRings) drawRing(ring, 0.13, 0.03, '#9fdcff')

      // faint network chords
      for (const line of networkLines) {
        const a = project(line.a, R * 1.015)
        const b = project(line.b, R * 1.015)
        const front = Math.max(0, (a.z + b.z) / 2)
        ctx.strokeStyle = `rgba(125, 207, 255, ${0.05 + front * 0.12})`
        ctx.lineWidth = 0.5
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }

      // real graph edges as surface arcs
      for (const edge of edges) {
        const source = realNodes[edge.a]!
        const target = realNodes[edge.b]!
        const connected = hoveredId && (source.node.id === hoveredId || target.node.id === hoveredId)
        const steps = 18
        let averageZ = 0
        ctx.beginPath()
        for (let i = 0; i <= steps; i++) {
          const t = i / steps
          const dir = slerp(source.dir, target.dir, t)
          const elevated = 1 + Math.sin(Math.PI * t) * 0.05
          const point = project(dir, R * elevated)
          averageZ += point.z
          if (i === 0) ctx.moveTo(point.x, point.y)
          else ctx.lineTo(point.x, point.y)
        }
        averageZ /= steps + 1
        const front = Math.max(0, averageZ)
        const alpha = connected ? 0.5 : edge.kind === 'link' ? 0.05 + front * 0.14 : 0.04 + front * 0.1
        ctx.strokeStyle = edge.kind === 'link' ? `rgba(125, 220, 255, ${alpha})` : `rgba(240, 200, 115, ${alpha})`
        ctx.lineWidth = connected ? 1.2 : 0.55
        ctx.stroke()

        if (front > 0.1) {
          const t = ((time / 3200 + edge.phase) % 1 + 1) % 1
          const dir = slerp(source.dir, target.dir, t)
          const point = project(dir, R * (1 + Math.sin(Math.PI * t) * 0.05))
          ctx.fillStyle = `rgba(200, 245, 255, ${0.2 + front * 0.55})`
          ctx.beginPath()
          ctx.arc(point.x, point.y, connected ? 1.7 : 1, 0, TAU)
          ctx.fill()
        }
      }

      // particle cloud
      for (const particle of particles) {
        const point = project(particle.dir)
        const front = Math.max(0, point.z)
        let alpha = particle.alpha * (0.16 + front * 0.84)
        let size = particle.size * (0.72 + front * 0.5)
        if (hoveredId && particle.nodeId === hoveredId) {
          alpha = Math.min(1, alpha * 1.7)
          size += 0.5
        }
        if (particle.glow && point.z > 0.05) {
          const glow = glowCache.get(particle.color) ?? makeGlow(particle.color)
          glowCache.set(particle.color, glow)
          const glowSize = size * 9
          ctx.globalAlpha = alpha * 0.55
          ctx.drawImage(glow, point.x - glowSize / 2, point.y - glowSize / 2, glowSize, glowSize)
          ctx.globalAlpha = 1
        }
        ctx.fillStyle = rgba(particle.color, alpha)
        if (size < 1.15) {
          ctx.fillRect(point.x, point.y, size, size)
        } else {
          ctx.beginPath()
          ctx.arc(point.x, point.y, size, 0, TAU)
          ctx.fill()
        }
      }

      // real nodes, tags and hit targets
      hits = []
      const placedTags: { x: number; y: number; w: number; h: number }[] = []
      let tagCount = 0
      for (const real of realNodes) {
        const point = project(real.dir)
        if (point.z < -0.05) continue
        const node = real.node
        const isHovered = hoveredId === node.id
        const radius = node.type === 'space' ? 2.6 : node.type === 'wiki' ? 2 : 1.4
        const glow = glowCache.get(node.color) ?? makeGlow(node.color)
        glowCache.set(node.color, glow)
        ctx.globalAlpha = Math.max(0.25, point.z)
        ctx.drawImage(glow, point.x - radius * 12, point.y - radius * 12, radius * 24, radius * 24)
        ctx.globalAlpha = 1
        ctx.fillStyle = node.color
        ctx.beginPath()
        ctx.arc(point.x, point.y, isHovered ? radius * 1.5 : radius, 0, TAU)
        ctx.fill()
        if (node.type !== 'page') {
          ctx.strokeStyle = rgba(node.color, 0.4)
          ctx.lineWidth = 0.7
          ctx.beginPath()
          ctx.arc(point.x, point.y, radius + 5, 0, TAU)
          ctx.stroke()
        }

        if (point.z > 0.12) {
          hits.push({ id: node.id, node, x: point.x, y: point.y })
        }

        if (real.tag && point.z > 0.25 && !compact && tagCount < 18) {
          const meaningful = node.type !== 'page' || node.metric > 0
          if (meaningful) {
            const text = String(Math.max(0, node.metric)).padStart(2, '0')
            ctx.font = '7.5px ui-monospace, "SF Mono", monospace'
            const tagWidth = ctx.measureText(text).width + 7
            const angle = (hashSeed(node.id) % 360) * (Math.PI / 180)
            const distance = 15 + (hashSeed(node.id) % 4) * 7
            const rawX = point.x + Math.cos(angle) * distance
            const rawY = point.y + Math.sin(angle) * distance * 0.8
            const offsetX = Math.max(6, Math.min(width - tagWidth - 6, rawX))
            const offsetY = Math.max(6, Math.min(height - 22, rawY))
            const overlaps = placedTags.some(
              (box) =>
                offsetX < box.x + box.w + 3 &&
                offsetX + tagWidth + 3 > box.x &&
                offsetY < box.y + box.h + 2 &&
                offsetY + 12 + 2 > box.y,
            )
            if (!overlaps) {
              placedTags.push({ x: offsetX, y: offsetY, w: tagWidth, h: 12 })
              tagCount += 1
              ctx.strokeStyle = rgba(node.color, 0.3)
              ctx.lineWidth = 0.5
              ctx.beginPath()
              ctx.moveTo(point.x + radius, point.y - radius)
              ctx.lineTo(offsetX, offsetY + 5)
              ctx.stroke()
              ctx.fillStyle = 'rgba(5, 14, 20, 0.72)'
              ctx.fillRect(offsetX, offsetY, tagWidth, 12)
              ctx.strokeStyle = rgba(node.color, 0.32)
              ctx.lineWidth = 0.5
              ctx.strokeRect(offsetX, offsetY, tagWidth, 12)
              ctx.fillStyle = rgba('#c9f2ff', 0.92)
              ctx.fillText(text, offsetX + 3.5, offsetY + 8.5)
            }
          }
        }

        if (isHovered) {
          ctx.strokeStyle = rgba(node.color, 0.95)
          ctx.lineWidth = 1.1
          ctx.beginPath()
          ctx.arc(point.x, point.y, radius + 7, 0, TAU)
          ctx.stroke()
        }
      }

      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    // ---------------------------------------------------------- interaction

    const clearHover = () => {
      hoveredId = null
      setTip(null)
      canvas.style.cursor = 'grab'
    }

    const hitTest = (x: number, y: number): GraphNode | null => {
      let best: { node: GraphNode; distance: number } | null = null
      for (const hit of hits) {
        const distance = Math.hypot(hit.x - x, hit.y - y)
        if (distance < 15 && (!best || distance < best.distance)) best = { node: hit.node, distance }
      }
      return best?.node ?? null
    }

    const relativePointer = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      dragging = true
      dragMoved = 0
      lastPointer = { x: event.clientX, y: event.clientY }
      yawVelocity = 0
      canvas.setPointerCapture(event.pointerId)
      canvas.style.cursor = 'grabbing'
      hoveredId = null
      setTip(null)
    }

    const onPointerMove = (event: PointerEvent) => {
      pointerInside = true
      const point = relativePointer(event)
      parallax = { x: (point.x / width - 0.5) * 2, y: (point.y / height - 0.5) * 2 }

      if (dragging) {
        const dx = event.clientX - lastPointer.x
        const dy = event.clientY - lastPointer.y
        dragMoved += Math.abs(dx) + Math.abs(dy)
        yaw += dx * 0.006
        yawVelocity = dx * 0.00035
        pitch = Math.max(-0.9, Math.min(0.9, pitch + dy * 0.004))
        lastPointer = { x: event.clientX, y: event.clientY }
        if (reduceMotion) draw(performance.now(), 16)
        return
      }

      const node = hitTest(point.x, point.y)
      if (node) {
        canvas.style.cursor = 'pointer'
        if (hoveredId !== node.id) {
          hoveredId = node.id
          setTip({ x: event.clientX + 18, y: event.clientY + 16, node })
        } else {
          setTip({ x: event.clientX + 18, y: event.clientY + 16, node })
        }
      } else {
        hoveredId = null
        setTip(null)
        canvas.style.cursor = 'grab'
      }
      if (reduceMotion) draw(performance.now(), 16)
    }

    const onPointerUp = (event: PointerEvent) => {
      if (!dragging) return
      dragging = false
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
      canvas.style.cursor = pointerInside ? 'grab' : 'default'
      if (dragMoved < 6) {
        const point = relativePointer(event)
        const node = hitTest(point.x, point.y)
        if (node) onOpenRef.current(node)
      }
    }

    const onPointerLeave = () => {
      pointerInside = false
      if (dragging) return
      clearHover()
      parallax = { x: 0, y: 0 }
      if (reduceMotion) draw(performance.now(), 16)
    }

    const loop = (time: number) => {
      if (disposed) return
      const dt = lastFrame ? Math.min(64, time - lastFrame) : 16
      lastFrame = time
      if (!document.hidden) {
        if (!dragging) {
          yaw += dt * 0.000055 + yawVelocity
          yawVelocity *= 0.94
        }
        draw(time, dt)
      }
      raf = requestAnimationFrame(loop)
    }

    resize()
    buildScene()
    draw(0, 16)
    if (!reduceMotion) raf = requestAnimationFrame(loop)

    const observer = new ResizeObserver(() => {
      resize()
    })
    observer.observe(wrap)
    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointerleave', onPointerLeave)

    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointerleave', onPointerLeave)
    }
  }, [data])

  return (
    <div ref={wrapRef} className="knowledge-graph" aria-hidden="true">
      <canvas ref={canvasRef} />
      {tip && (
        <div className="graph-tooltip" style={{ left: tip.x + 16, top: tip.y + 14 }}>
          <span className={`graph-tip-type is-${tip.node.type}`}>
            {tip.node.type === 'space' ? 'SCENE' : tip.node.type === 'wiki' ? 'WIKI' : 'PAGE'}
          </span>
          <strong>{tip.node.label}</strong>
          <small>{tip.node.subtitle}</small>
          <em>点击打开</em>
        </div>
      )}
    </div>
  )
}
