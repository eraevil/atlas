import { useEffect, useRef } from 'react'
import { useRoute } from '../lib/router'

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
type Dust = { x: number; y: number; vx: number; vy: number; r: number; alpha: number; phase: number }

export function CosmicBackdrop() {
  const route = useRoute()
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (route.name === 'home') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    let width = window.innerWidth
    let height = window.innerHeight
    let stars: Star[] = []
    let meteors: Meteor[] = []
    let dust: Dust[] = []
    let nextMeteor = 0
    let raf = 0
    let disposed = false
    let lastFrame = 0

    const makeStars = () => {
      const count = Math.round(Math.min(460, Math.max(200, (width * height) / 3600)))
      stars = Array.from({ length: count }, (_, index) => {
        const inBand = index < count * 0.36
        let x = Math.random() * width
        let y = Math.random() * height
        if (inBand) {
          const t = Math.random()
          x = -width * 0.1 + t * width * 1.2
          y = height * 0.82 - t * height * 0.66
          const spread = (Math.random() + Math.random() + Math.random() - 1.5) * height * 0.12
          x += spread * 0.65
          y += spread
        }
        const roll = Math.random()
        return {
          x,
          y,
          r: Math.pow(Math.random(), 2) * 1.5 + 0.25,
          phase: Math.random() * Math.PI * 2,
          depth: 0.2 + Math.random() * 0.8,
          hue: roll < 0.05 ? 'amber' : roll < 0.17 ? 'cyan' : 'white',
          baseAlpha: 0.25 + Math.random() * 0.5,
          speed: 0.0004 + Math.random() * 0.0018,
          glintSpeed: 0.00018 + Math.random() * 0.001,
          glintPhase: Math.random() * Math.PI * 2,
        }
      })
      const dustCount = Math.round(Math.min(46, Math.max(22, (width * height) / 26000)))
      dust = Array.from({ length: dustCount }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.008,
        vy: -0.004 - Math.random() * 0.01,
        r: 0.5 + Math.random() * 1.2,
        alpha: 0.1 + Math.random() * 0.25,
        phase: Math.random() * Math.PI * 2,
      }))
    }

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      makeStars()
    }

    const color = (hue: Star['hue'], alpha: number) => {
      if (hue === 'amber') return `rgba(246, 211, 146, ${alpha})`
      if (hue === 'cyan') return `rgba(150, 225, 255, ${alpha})`
      return `rgba(214, 228, 255, ${alpha})`
    }

    const draw = (time: number, dt = 16) => {
      ctx.clearRect(0, 0, width, height)

      const nebulaX = width * (0.78 + Math.sin(time / 24000) * 0.022)
      const nebulaY = height * (0.16 + Math.cos(time / 29000) * 0.018)
      const nebula = ctx.createRadialGradient(nebulaX, nebulaY, 0, nebulaX, nebulaY, width * 0.6)
      nebula.addColorStop(0, 'rgba(80, 180, 235, 0.055)')
      nebula.addColorStop(0.5, 'rgba(80, 180, 235, 0.02)')
      nebula.addColorStop(1, 'rgba(80, 180, 235, 0)')
      ctx.fillStyle = nebula
      ctx.fillRect(0, 0, width, height)

      const violetX = width * (0.16 + Math.cos(time / 31000) * 0.018)
      const violetY = height * (0.86 + Math.sin(time / 26000) * 0.016)
      const violet = ctx.createRadialGradient(violetX, violetY, 0, violetX, violetY, width * 0.5)
      violet.addColorStop(0, 'rgba(112, 88, 220, 0.045)')
      violet.addColorStop(1, 'rgba(112, 88, 220, 0)')
      ctx.fillStyle = violet
      ctx.fillRect(0, 0, width, height)

      ctx.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        const twinkle = 0.5 + 0.5 * Math.sin(time * star.speed + star.phase)
        const glint = Math.pow(Math.max(0, Math.sin(time * star.glintSpeed + star.glintPhase)), 24)
        const alpha = Math.min(0.86, star.baseAlpha * (0.32 + star.depth * 0.45 + twinkle * 0.45 + glint * 0.75))
        const scale = 0.68 + twinkle * 0.48 + glint * 0.85
        const radius = Math.max(0.45, star.r * scale)
        ctx.fillStyle = color(star.hue, alpha)
        if (radius < 0.8) {
          ctx.fillRect(star.x, star.y, 1, 1)
        } else {
          ctx.beginPath()
          ctx.arc(star.x, star.y, radius, 0, Math.PI * 2)
          ctx.fill()
        }
        if (glint > 0.18 && radius > 0.7) {
          const flare = 2.2 + radius * 2.6
          ctx.strokeStyle = color(star.hue, alpha * 0.25)
          ctx.lineWidth = 0.55
          ctx.beginPath()
          ctx.moveTo(star.x - flare, star.y)
          ctx.lineTo(star.x + flare, star.y)
          ctx.moveTo(star.x, star.y - flare)
          ctx.lineTo(star.x, star.y + flare)
          ctx.stroke()
        }
        if (glint > 0.08 && star.r > 1) {
          ctx.fillStyle = color(star.hue, 0.025 + glint * 0.07)
          ctx.beginPath()
          ctx.arc(star.x, star.y, radius * (3 + glint * 4), 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // slow drifting stardust
      if (!reduceMotion) {
        for (const mote of dust) {
          mote.x += mote.vx * dt
          mote.y += mote.vy * dt
          if (mote.y < -8) {
            mote.y = height + 8
            mote.x = Math.random() * width
          }
          if (mote.x < -8) mote.x = width + 8
          if (mote.x > width + 8) mote.x = -8
          const alpha = mote.alpha * (0.6 + Math.sin(time / 1800 + mote.phase) * 0.4)
          ctx.fillStyle = `rgba(190, 228, 255, ${alpha})`
          ctx.beginPath()
          ctx.arc(mote.x, mote.y, mote.r, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // occasional shooting stars
      if (!reduceMotion) {
        if (time > nextMeteor && meteors.length < 2) {
          const speed = 0.24 + Math.random() * 0.18
          meteors.push({
            x: width * (0.5 + Math.random() * 0.55),
            y: height * Math.random() * 0.28,
            vx: -speed,
            vy: speed * 0.55,
            life: 0,
            max: 760 + Math.random() * 520,
          })
          nextMeteor = time + 2600 + Math.random() * 4200
        }
        for (const meteor of meteors) {
          meteor.life += dt
          meteor.x += meteor.vx * dt
          meteor.y += meteor.vy * dt
        }
        meteors = meteors.filter((meteor) => meteor.life < meteor.max)
        for (const meteor of meteors) {
          const progress = meteor.life / meteor.max
          const alpha = Math.sin(progress * Math.PI)
          const tailX = meteor.x - meteor.vx * 300
          const tailY = meteor.y - meteor.vy * 300
          const trail = ctx.createLinearGradient(meteor.x, meteor.y, tailX, tailY)
          trail.addColorStop(0, `rgba(255, 255, 255, ${0.72 * alpha})`)
          trail.addColorStop(0.28, `rgba(185, 230, 255, ${0.28 * alpha})`)
          trail.addColorStop(1, 'rgba(125, 207, 255, 0)')
          ctx.strokeStyle = trail
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(meteor.x, meteor.y)
          ctx.lineTo(tailX, tailY)
          ctx.stroke()
          ctx.fillStyle = `rgba(255, 255, 255, ${0.78 * alpha})`
          ctx.beginPath()
          ctx.arc(meteor.x, meteor.y, 1.25, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.globalCompositeOperation = 'source-over'
    }

    const loop = (time: number) => {
      if (disposed) return
      const dt = lastFrame ? Math.min(64, time - lastFrame) : 16
      lastFrame = time
      if (!document.hidden) draw(time, dt)
      raf = requestAnimationFrame(loop)
    }

    resize()
    meteors = []
    nextMeteor = 0
    draw(0, 0)
    if (!reduceMotion) raf = requestAnimationFrame(loop)

    const onResize = () => {
      resize()
      if (reduceMotion) draw(0)
    }
    window.addEventListener('resize', onResize)
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [route.name])

  if (route.name === 'home') return null
  return <canvas ref={canvasRef} className="app-cosmos" aria-hidden="true" />
}
