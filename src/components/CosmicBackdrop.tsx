import { useEffect, useRef } from 'react'
import { useRoute } from '../lib/router'

type Star = { x: number; y: number; r: number; phase: number; depth: number; hue: 'white' | 'cyan' | 'amber' }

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
    let raf = 0
    let disposed = false

    const makeStars = () => {
      const count = Math.round(Math.min(380, Math.max(180, (width * height) / 4200)))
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
        }
      })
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

    const draw = (time: number) => {
      ctx.clearRect(0, 0, width, height)

      const nebula = ctx.createRadialGradient(width * 0.78, height * 0.16, 0, width * 0.78, height * 0.16, width * 0.6)
      nebula.addColorStop(0, 'rgba(80, 180, 235, 0.055)')
      nebula.addColorStop(0.5, 'rgba(80, 180, 235, 0.02)')
      nebula.addColorStop(1, 'rgba(80, 180, 235, 0)')
      ctx.fillStyle = nebula
      ctx.fillRect(0, 0, width, height)

      const violet = ctx.createRadialGradient(width * 0.16, height * 0.86, 0, width * 0.16, height * 0.86, width * 0.5)
      violet.addColorStop(0, 'rgba(112, 88, 220, 0.045)')
      violet.addColorStop(1, 'rgba(112, 88, 220, 0)')
      ctx.fillStyle = violet
      ctx.fillRect(0, 0, width, height)

      ctx.globalCompositeOperation = 'lighter'
      for (const star of stars) {
        const twinkle = 0.55 + Math.sin(time / (900 + star.depth * 1100) + star.phase) * 0.45
        const alpha = (0.08 + star.depth * 0.5) * (0.5 + twinkle * 0.5)
        ctx.fillStyle = color(star.hue, alpha)
        if (star.r < 0.8) {
          ctx.fillRect(star.x, star.y, 1, 1)
        } else {
          ctx.beginPath()
          ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2)
          ctx.fill()
        }
        if (star.depth > 0.9 && twinkle > 0.82) {
          const flare = 2.5 + star.r * 2
          ctx.strokeStyle = color(star.hue, alpha * 0.35)
          ctx.lineWidth = 0.6
          ctx.beginPath()
          ctx.moveTo(star.x - flare, star.y)
          ctx.lineTo(star.x + flare, star.y)
          ctx.moveTo(star.x, star.y - flare)
          ctx.lineTo(star.x, star.y + flare)
          ctx.stroke()
        }
      }
      ctx.globalCompositeOperation = 'source-over'
    }

    const loop = (time: number) => {
      if (disposed) return
      if (!document.hidden) draw(time)
      raf = requestAnimationFrame(loop)
    }

    resize()
    draw(0)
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
