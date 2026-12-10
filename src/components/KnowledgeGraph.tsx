import { useEffect, useRef, useState } from 'react'
import type { GraphData, GraphNode } from '../lib/types'

type Vec3 = { x: number; y: number; z: number }

type MeshParticle = {
  offset: Vec3
  phase: number
  speed: number
  color: string
  size: number
  alpha: number
  glow: boolean
}

type Cluster = {
  node: GraphNode
  center: Vec3
  color: string
  radius: number
  start: number
  end: number
  phase: number
  driftSpeed: number
}

type MeshEdge = { a: number; b: number; tint: string }

type LinkEdge = { a: number; b: number; kind: 'tree' | 'link'; phase: number; soft: boolean }

type HaloParticle = { dir: Vec3; radius: number; phase: number; speed: number; size: number; alpha: number; white: boolean }

type Star = {
  x: number
  y: number
  r: number
  phase: number
  depth: number
  hue: 'white' | 'cyan' | 'amber'
  baseAlpha: number
  speed: number
  glintSpeed: number
  glintPhase: number
}
type Meteor = { x: number; y: number; vx: number; vy: number; life: number; max: number }

const TAU = Math.PI * 2
const PALETTE = ['#8ef0c8', '#82c8ff', '#ff9fd6', '#b4a2ff', '#ffe08a', '#83e8e4', '#ffb38f']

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

function fibonacciPoint(index: number, count: number): Vec3 {
  const y = 1 - (index / Math.max(1, count - 1)) * 2
  const radius = Math.sqrt(Math.max(0, 1 - y * y))
  const theta = index * 2.399963229728653
  return { x: Math.cos(theta) * radius, y, z: Math.sin(theta) * radius }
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
  if (!Number.isFinite(int)) return `rgba(160, 230, 255, ${alpha})`
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`
}

function makeGlow(color: string): HTMLCanvasElement {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  gradient.addColorStop(0, rgba(color, 0.9))
  gradient.addColorStop(0.28, rgba(color, 0.3))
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
    let yaw = 0.18
    let pitch = -0.08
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
    let clusters: Cluster[] = []
    let particles: MeshParticle[] = []
    let meshEdges: MeshEdge[] = []
    let links: LinkEdge[] = []
    let ambient: MeshParticle[] = []
    let halo: HaloParticle[] = []
    let hits: { id: string; node: GraphNode; x: number; y: number; r: number }[] = []
    const glowCache = new Map<string, HTMLCanvasElement>()

    const makeParticle = (center: Vec3, radius: number, color: string, rand: () => number): MeshParticle => {
      const dir = normalize({ x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() * 2 - 1 })
      const distance = radius * Math.cbrt(rand()) * (0.45 + rand() * 0.75)
      const roll = rand()
      return {
        offset: add(scale(dir, distance), {
          x: (rand() - 0.5) * radius * 0.15,
          y: (rand() - 0.5) * radius * 0.15,
          z: (rand() - 0.5) * radius * 0.15,
        }),
        phase: rand() * TAU,
        speed: 0.00018 + rand() * 0.00042,
        color: roll < 0.68 ? color : roll < 0.9 ? '#e8f6ff' : '#ffffff',
        size: 0.65 + rand() * 2.3,
        alpha: 0.58 + rand() * 0.4,
        glow: rand() < 0.05,
      }
    }

    // ---------------------------------------------------------- scene build

    const buildScene = () => {
      const isCompact = width < 560
      const rand = mulberry32(0x51ed270b)
      const real = graph.nodes
      const spaceNodes = real.filter((node) => node.type === 'space')
      const pagesBySpace = new Map<string, GraphNode[]>()
      for (const node of real) {
        if (node.type !== 'page') continue
        const list = pagesBySpace.get(node.spaceId) ?? []
        list.push(node)
        pagesBySpace.set(node.spaceId, list)
      }

      const spaceCenters = new Map<string, Vec3>()
      spaceNodes.forEach((node, index) => {
        const center =
          spaceNodes.length === 1
            ? { x: 0, y: 0, z: 0 }
            : scale(fibonacciPoint(index, spaceNodes.length), 0.3)
        spaceCenters.set(node.id, center)
      })

      clusters = []
      particles = []
      meshEdges = []
      links = []
      ambient = []
      halo = []

      const clusterIndex = new Map<string, number>()
      const colorFor = (id: string) => PALETTE[hashSeed(id) % PALETTE.length]!

      for (const node of real) {
        let center: Vec3
        let radius: number
        if (node.type === 'space') {
          center = spaceCenters.get(node.id) ?? { x: 0, y: 0, z: 0 }
          radius = isCompact ? 0.12 : 0.15
        } else if (node.type === 'wiki') {
          const parent = spaceCenters.get(node.spaceId) ?? { x: 0, y: 0, z: 0 }
          const dir = normalize({ x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() * 2 - 1 })
          center = add(parent, scale(dir, 0.16))
          radius = isCompact ? 0.085 : 0.11
        } else {
          const pages = pagesBySpace.get(node.spaceId) ?? []
          const index = pages.findIndex((page) => page.id === node.id)
          const parent = spaceCenters.get(node.spaceId) ?? { x: 0, y: 0, z: 0 }
          const dir = fibonacciPoint(Math.max(0, index), Math.max(1, pages.length))
          const shell = 0.34 + ((hashSeed(node.id) % 100) / 100) * 0.16
          center = add(parent, add(scale(dir, shell), {
            x: (rand() - 0.5) * 0.05,
            y: (rand() - 0.5) * 0.05,
            z: (rand() - 0.5) * 0.05,
          }))
          radius = (isCompact ? 0.065 : 0.08) + Math.min(0.024, node.metric * 0.003)
        }

        const color = colorFor(node.id)
        const start = particles.length
        const count =
          node.type === 'space'
            ? isCompact ? 80 : 155
            : node.type === 'wiki'
              ? isCompact ? 55 : 110
              : Math.min(isCompact ? 44 : 68, 30 + node.metric * 5)
        const nodeRand = mulberry32(hashSeed(`cluster:${node.id}`))
        for (let i = 0; i < count; i++) {
          if (particles.length >= (isCompact ? 1700 : 2900)) break
          particles.push(makeParticle(center, radius, color, nodeRand))
        }
        clusterIndex.set(node.id, clusters.length)
        clusters.push({
          node,
          center,
          color,
          radius,
          start,
          end: particles.length,
          phase: nodeRand() * TAU,
          driftSpeed: 0.00012 + nodeRand() * 0.00018,
        })
      }

      const edgeSet = new Set<string>()
      for (const cluster of clusters) {
        const local = particles.slice(cluster.start, cluster.end)
        const limit = 2
        for (let i = 0; i < local.length; i++) {
          const distances: { index: number; distance: number }[] = []
          for (let j = 0; j < local.length; j++) {
            if (i === j) continue
            const dx = local[i]!.offset.x - local[j]!.offset.x
            const dy = local[i]!.offset.y - local[j]!.offset.y
            const dz = local[i]!.offset.z - local[j]!.offset.z
            distances.push({ index: j, distance: dx * dx + dy * dy + dz * dz })
          }
          distances.sort((a, b) => a.distance - b.distance)
          for (let k = 0; k < Math.min(limit, distances.length); k++) {
            const a = cluster.start + i
            const b = cluster.start + distances[k]!.index
            const key = a < b ? `${a}-${b}` : `${b}-${a}`
            if (edgeSet.has(key)) continue
            edgeSet.add(key)
            meshEdges.push({ a, b, tint: k === 0 ? '#e6f8ff' : cluster.color })
            if (meshEdges.length >= (isCompact ? 2100 : 3600)) break
          }
          if (meshEdges.length >= (isCompact ? 2100 : 3600)) break
        }
        if (meshEdges.length >= (isCompact ? 2100 : 3600)) break
      }

      const byId = new Map<string, number>()
      clusters.forEach((cluster, index) => byId.set(cluster.node.id, index))
      graph.edges.forEach((edge, index) => {
        const a = byId.get(edge.source)
        const b = byId.get(edge.target)
        if (a === undefined || b === undefined) return
        links.push({ a, b, kind: edge.kind, phase: (index % 11) / 11, soft: false })
      })

      let soft = 0
      for (let i = 0; i < (isCompact ? 60 : 160) && soft < (isCompact ? 60 : 160); i++) {
        const a = Math.floor(rand() * clusters.length)
        const b = Math.floor(rand() * clusters.length)
        if (a === b) continue
        const ca = clusters[a]!
        const cb = clusters[b]!
        const distance = Math.hypot(ca.center.x - cb.center.x, ca.center.y - cb.center.y, ca.center.z - cb.center.z)
        if (distance > 0.52) continue
        links.push({ a, b, kind: 'link', phase: rand(), soft: true })
        soft += 1
      }

      const ambientCount = isCompact ? 160 : 320
      for (let i = 0; i < ambientCount; i++) {
        const dir = normalize({ x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() * 2 - 1 })
        particles.push({
          offset: scale(dir, 0.22 + rand() * 0.5),
          phase: rand() * TAU,
          speed: 0.00012 + rand() * 0.00025,
          color: rand() < 0.3 ? '#bfeaff' : '#ffffff',
          size: 0.4 + rand() * 1.1,
          alpha: 0.18 + rand() * 0.4,
          glow: false,
        })
        ambient.push(particles[particles.length - 1]!)
      }

      const haloCount = isCompact ? 520 : 920
      for (let i = 0; i < haloCount; i++) {
        const dir = normalize({ x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand() * 2 - 1 })
        halo.push({
          dir,
          radius: 0.72 + Math.pow(rand(), 0.7) * 0.62,
          phase: rand() * TAU,
          speed: 0.00005 + rand() * 0.00012,
          size: 0.3 + rand() * 1.05,
          alpha: 0.22 + rand() * 0.6,
          white: rand() < 0.82,
        })
      }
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
          baseAlpha: 0.28 + Math.random() * 0.5,
          speed: 0.0004 + Math.random() * 0.0017,
          glintSpeed: 0.00016 + Math.random() * 0.00095,
          glintPhase: Math.random() * TAU,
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
        { x: 0.7, y: 0.42, r: 0.58, color: '120, 210, 255', alpha: 0.035, drift: Math.sin(time / 9000) * 0.02 },
        { x: 0.45, y: 0.64, r: 0.5, color: '128, 104, 255', alpha: 0.04, drift: Math.cos(time / 11000) * 0.02 },
        { x: 0.3, y: 0.25, r: 0.4, color: '226, 180, 92', alpha: 0.02, drift: Math.sin(time / 14000) * 0.012 },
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

      for (const star of stars) {
        const shift = star.depth * 6
        const x = star.x + parallax.x * shift
        const y = star.y + parallax.y * shift
        const twinkle = 0.5 + 0.5 * Math.sin(time * star.speed + star.phase)
        const glint = Math.pow(Math.max(0, Math.sin(time * star.glintSpeed + star.glintPhase)), 24)
        const alpha = Math.min(0.9, star.baseAlpha * (0.35 + star.depth * 0.5 + twinkle * 0.45 + glint * 0.8))
        const radius = Math.max(0.45, star.r * (0.7 + twinkle * 0.48 + glint * 0.9))
        ctx.fillStyle = starColor(star.hue, alpha)
        if (radius < 0.8) {
          ctx.fillRect(x, y, 1, 1)
        } else {
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, TAU)
          ctx.fill()
        }
        if (glint > 0.18 && radius > 0.7) {
          ctx.strokeStyle = starColor(star.hue, alpha * 0.35)
          ctx.lineWidth = 0.6
          const flare = 2.5 + radius * 2.5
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

    // ---------------------------------------------------------- breathing cloud

    const draw = (time: number, dt = 16) => {
      ctx.clearRect(0, 0, width, height)
      drawCosmos(time, dt)

      const compact = width < 900
      const centerX = compact ? width * 0.5 : width * 0.73
      const centerY = compact ? height * 0.66 : height * 0.5
      const baseR = compact ? Math.min(width * 0.5, height * 0.26) : Math.min(width * 0.32, height * 0.43)
      const breath = 1 + Math.sin(time / 2800) * 0.035
      const R = baseR * breath
      const cosYaw = Math.cos(yaw)
      const sinYaw = Math.sin(yaw)
      const cosPitch = Math.cos(pitch)
      const sinPitch = Math.sin(pitch)

      const project = (point: Vec3) => {
        const x1 = point.x * cosYaw + point.z * sinYaw
        const z1 = -point.x * sinYaw + point.z * cosYaw
        const y1 = point.y
        const y2 = y1 * cosPitch - z1 * sinPitch
        const z2 = y1 * sinPitch + z1 * cosPitch
        return { x: centerX + x1 * R, y: centerY - y2 * R, z: z2 }
      }

      // soft center glow
      ctx.globalCompositeOperation = 'lighter'
      const atmosphere = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, R * 1.35)
      atmosphere.addColorStop(0, 'rgba(160, 230, 255, 0.055)')
      atmosphere.addColorStop(0.6, 'rgba(120, 200, 255, 0.02)')
      atmosphere.addColorStop(1, 'rgba(120, 200, 255, 0)')
      ctx.fillStyle = atmosphere
      ctx.fillRect(0, 0, width, height)

      // projected cluster centers + colored haze
      const clusterPoints: { x: number; y: number; z: number }[] = []
      for (const cluster of clusters) {
        const drift = {
          x: Math.sin(time * cluster.driftSpeed + cluster.phase) * 0.016,
          y: Math.cos(time * cluster.driftSpeed * 0.8 + cluster.phase) * 0.016,
          z: Math.sin(time * cluster.driftSpeed * 1.2 + cluster.phase) * 0.012,
        }
        const world = scale(add(cluster.center, drift), breath)
        const screen = project(world)
        clusterPoints.push(screen)
        const glowRadius = cluster.radius * R * 2.8 * (1 + Math.sin(time / 1600 + cluster.phase) * 0.09)
        const depth = Math.max(0.12, (screen.z + 1) / 2)
        const haze = ctx.createRadialGradient(screen.x, screen.y, 0, screen.x, screen.y, glowRadius)
        haze.addColorStop(0, rgba(cluster.color, 0.23 * depth))
        haze.addColorStop(0.55, rgba(cluster.color, 0.09 * depth))
        haze.addColorStop(1, rgba(cluster.color, 0))
        ctx.fillStyle = haze
        ctx.beginPath()
        ctx.arc(screen.x, screen.y, glowRadius, 0, TAU)
        ctx.fill()
      }

      // rotate all mesh particles around their cluster centers
      const particlePoints: { x: number; y: number; z: number }[] = []
      const hoveredCluster = clusters.findIndex((cluster) => cluster.node.id === hoveredId)
      for (const cluster of clusters) {
        const centerWorld = scale(cluster.center, breath)
        const localBreath = 1 + Math.sin(time / 1500 + cluster.phase) * 0.1
        for (let i = cluster.start; i < cluster.end; i++) {
          const particle = particles[i]!
          const angle = time * particle.speed + particle.phase
          const ca = Math.cos(angle)
          const sa = Math.sin(angle)
          const offset = {
            x: (particle.offset.x * ca + particle.offset.z * sa) * localBreath,
            y: particle.offset.y * (1 + Math.sin(time / 1100 + particle.phase * 1.7) * 0.12),
            z: (-particle.offset.x * sa + particle.offset.z * ca) * localBreath,
          }
          particlePoints[i] = project(add(centerWorld, offset))
        }
      }
      for (let i = 0; i < ambient.length; i++) {
        const particle = ambient[i]!
        const angle = time * particle.speed + particle.phase
        const ca = Math.cos(angle)
        const sa = Math.sin(angle)
        const offset = {
          x: particle.offset.x * ca + particle.offset.z * sa,
          y: particle.offset.y,
          z: -particle.offset.x * sa + particle.offset.z * ca,
        }
        const index = particles.length - ambient.length + i
        particlePoints[index] = project(scale(offset, breath))
      }

      // white mesh inside each cluster
      for (const edge of meshEdges) {
        const a = particlePoints[edge.a]!
        const b = particlePoints[edge.b]!
        if (!a || !b) continue
        const front = Math.max(0, (a.z + b.z) / 2)
        const edgeCluster = clusters.find((cluster) => edge.a >= cluster.start && edge.a < cluster.end)
        const isHovered = hoveredCluster >= 0 && edgeCluster === clusters[hoveredCluster]
        ctx.strokeStyle = rgba(edge.tint, isHovered ? 0.55 : 0.12 + front * 0.32)
        ctx.lineWidth = isHovered ? 1.1 : 0.65
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }

      // inter-cluster links
      for (const link of links) {
        const a = clusterPoints[link.a]
        const b = clusterPoints[link.b]
        if (!a || !b) continue
        const connected = hoveredId && (clusters[link.a]?.node.id === hoveredId || clusters[link.b]?.node.id === hoveredId)
        const front = Math.max(0, (a.z + b.z) / 2)
        const dx = b.x - a.x
        const dy = b.y - a.y
        const mx = (a.x + b.x) / 2 - dy * 0.08
        const my = (a.y + b.y) / 2 + dx * 0.08
        ctx.strokeStyle = link.soft
          ? `rgba(220, 245, 255, ${0.04 + front * 0.09})`
          : link.kind === 'tree'
            ? `rgba(255, 226, 160, ${0.05 + front * 0.12})`
            : `rgba(205, 245, 255, ${0.05 + front * 0.14})`
        ctx.lineWidth = connected ? 1 : 0.55
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.quadraticCurveTo(mx, my, b.x, b.y)
        ctx.stroke()

        if (!link.soft && front > 0.2) {
          const t = ((time / 3600 + link.phase) % 1 + 1) % 1
          const x = (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * mx + t * t * b.x
          const y = (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * my + t * t * b.y
          ctx.fillStyle = `rgba(230, 250, 255, ${0.15 + front * 0.35})`
          ctx.beginPath()
          ctx.arc(x, y, 1, 0, TAU)
          ctx.fill()
        }
      }

      // halo: white dust outside the cloud
      for (const particle of halo) {
        const angle = time * particle.speed + particle.phase
        const drift = 1 + Math.sin(angle) * 0.05
        const world = scale(particle.dir, particle.radius * breath * drift)
        const point = project(world)
        const front = Math.max(0, point.z)
        const twinkle = 0.6 + Math.sin(time * 0.0013 + particle.phase * 2.1) * 0.4
        const alpha = particle.alpha * (0.2 + front * 0.8) * twinkle
        ctx.fillStyle = particle.white
          ? `rgba(245, 250, 255, ${alpha})`
          : `rgba(170, 230, 255, ${alpha})`
        if (particle.size < 0.8) ctx.fillRect(point.x, point.y, particle.size + 0.5, particle.size + 0.5)
        else {
          ctx.beginPath()
          ctx.arc(point.x, point.y, particle.size * (0.8 + front * 0.4), 0, TAU)
          ctx.fill()
        }
      }

      // mesh particles
      for (let i = 0; i < particlePoints.length; i++) {
        const point = particlePoints[i]
        if (!point) continue
        const particle = particles[i]!
        const front = Math.max(0, point.z)
        const cluster = clusters.find((item) => i >= item.start && i < item.end)
        const isHovered = cluster && cluster.node.id === hoveredId
        const shimmer = 0.8 + Math.sin(time * 0.0018 + particle.phase * 2.4) * 0.2
        const alpha = Math.min(1, particle.alpha * (0.15 + front * 0.85) * shimmer * (isHovered ? 1.65 : 1))
        let size = particle.size * (0.7 + front * 0.55) * (isHovered ? 1.3 : 1)
        if (particle.glow && front > 0.1) {
          const glow = glowCache.get(particle.color) ?? makeGlow(particle.color)
          glowCache.set(particle.color, glow)
          const glowSize = size * 10
          ctx.globalAlpha = alpha * 0.35
          ctx.drawImage(glow, point.x - glowSize / 2, point.y - glowSize / 2, glowSize, glowSize)
          ctx.globalAlpha = 1
        }
        ctx.fillStyle = rgba(particle.color, alpha)
        if (size < 1.05) {
          ctx.fillRect(point.x, point.y, size, size)
        } else {
          ctx.beginPath()
          ctx.arc(point.x, point.y, size, 0, TAU)
          ctx.fill()
        }
      }

      // cluster cores + hover targets
      hits = []
      for (let i = 0; i < clusters.length; i++) {
        const cluster = clusters[i]!
        const point = clusterPoints[i]!
        if (point.z < -0.1) continue
        const depth = Math.max(0.25, (point.z + 1) / 2)
        const glow = glowCache.get(cluster.color) ?? makeGlow(cluster.color)
        glowCache.set(cluster.color, glow)
        const coreSize = 13 + cluster.radius * R * 1.4
        ctx.globalAlpha = depth * 0.9
        ctx.drawImage(glow, point.x - coreSize / 2, point.y - coreSize / 2, coreSize, coreSize)
        ctx.globalAlpha = 1
        ctx.fillStyle = rgba(cluster.color, 0.75 + depth * 0.25)
        ctx.beginPath()
        ctx.arc(point.x, point.y, cluster.node.type === 'page' ? 1.4 : 2.4, 0, TAU)
        ctx.fill()
        if (cluster.node.id === hoveredId) {
          ctx.strokeStyle = rgba(cluster.color, 0.9)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.arc(point.x, point.y, Math.max(12, cluster.radius * R * 1.6), 0, TAU)
          ctx.stroke()
        }
        hits.push({
          id: cluster.node.id,
          node: cluster.node,
          x: point.x,
          y: point.y,
          r: Math.max(14, cluster.radius * R * 1.35),
        })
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
        if (distance < hit.r && (!best || distance < best.distance)) best = { node: hit.node, distance }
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
        hoveredId = node.id
        setTip({ x: event.clientX + 18, y: event.clientY + 16, node })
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
        yaw += yawVelocity
        yawVelocity *= 0.94
        draw(time, dt)
      }
      raf = requestAnimationFrame(loop)
    }

    resize()
    buildScene()
    draw(0, 16)
    if (!reduceMotion) raf = requestAnimationFrame(loop)

    const observer = new ResizeObserver(() => resize())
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
          <strong>{tip.node.label}</strong>
          <small>{tip.node.subtitle}</small>
        </div>
      )}
    </div>
  )
}
