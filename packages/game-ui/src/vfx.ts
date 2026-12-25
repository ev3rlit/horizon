import type { Receipt } from '../../engine/src/domains'
import { compileVfxSequence, onContact, vfxSequence, type Vfx } from '../../engine/src/vfx'
import type {
  BurstFrame,
  Emission,
  Particle,
  VfxSequencePlan,
  VisibleLayer,
  Vector,
} from '../../engine/src/vfx'
import { EngineFault, asIssue, issue, type EngineIssue } from '../../engine/src/result'

type Lens = Readonly<{ space: Emission['space']; verticalDegrees: number }>
type Paint = CanvasRenderingContext2D

// The range has its own local camera at (0,0,0) looking along +Z. In this
// projection the coastline and terrain camera never move a recorded hit.
function paint(ctx: Paint, focal: number, layer: VisibleLayer, point: Particle, normal: Vector) {
  const [x, y, z] = point.position
  if (z < 0.01 || !layer.radius || !layer.opacity) return
  const scale = focal / z
  const u = x * scale,
    v = -y * scale,
    r = layer.radius * scale
  if (!Number.isFinite(u) || !Number.isFinite(v) || !Number.isFinite(r)) return
  const { shape, color, opacity } = layer
  ctx.save()
  ctx.translate(u, v)
  ctx.globalAlpha = opacity
  ctx.fillStyle = ctx.strokeStyle = color
  if (shape === 'ring' || shape === 'mark') {
    // Project a circle in the tangent plane of the contacted surface.
    const [nx, ny, nz] = normal
    const face = Math.abs((nx * x + ny * y + nz * z) / Math.hypot(x, y, z))
    ctx.rotate(Math.atan2(-ny, nx))
    ctx.scale(Math.max(0.02, face), 1)
  }
  if (shape === 'ring') {
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.lineWidth = Math.max(1, 0.018 * scale)
    ctx.shadowColor = color
    ctx.shadowBlur = 0.04 * scale
    ctx.stroke()
  } else if (shape === 'streak') {
    // Project the tail and the leading edge separately. A particle moving
    // straight toward the viewer remains a dot rather than a diagonal dash.
    const [vx, vy, vz] = point.velocity
    const exposure = Math.min(0.044, layer.age)
    const tail = focal / Math.max(0.01, z - vz * exposure)
    const a = (x - vx * exposure) * tail - u,
      b = -(y - vy * exposure) * tail - v
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    ctx.shadowColor = color
    ctx.shadowBlur = r * 1.8
    if (Math.hypot(a, b) > 0.2) {
      const light = ctx.createLinearGradient(a, b, 0, 0)
      light.addColorStop(0, color + '00')
      light.addColorStop(0.75, color + 'de')
      light.addColorStop(1, '#fffceb')
      ctx.strokeStyle = light
      ctx.lineWidth = Math.max(1, r * 0.9)
      ctx.beginPath()
      ctx.moveTo(a, b)
      ctx.lineTo(0, 0)
      ctx.stroke()
    }
    ctx.fillStyle = '#fff6db'
    ctx.beginPath()
    ctx.arc(0, 0, Math.max(0.5, r * 0.66), 0, Math.PI * 2)
    ctx.fill()
  } else {
    if (shape !== 'disc') {
      const brush = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
      if (shape === 'glow') ctx.globalCompositeOperation = 'lighter'
      brush.addColorStop(0, shape === 'glow' ? '#fffef4' : color)
      brush.addColorStop(shape === 'mark' ? 0.62 : 0.3, color + 'aa')
      brush.addColorStop(1, color + '00')
      ctx.fillStyle = brush
    }
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function draw(ctx: Paint, lens: Lens, frames: readonly BurstFrame[]) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height
  const focal = h / (2 * Math.tan((lens.verticalDegrees * Math.PI) / 360))
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, w, h)
  ctx.translate(w / 2, h / 2)
  for (const { frame, index } of frames) {
    if (frame.space.id !== lens.space.id)
      throw new EngineFault(
        issue('vfx.space', {
          phase: 'effect',
          path: ['bursts', index, 'input', 'space'],
          context: { expected: lens.space.id, actual: frame.space.id },
        }),
      )
    for (const layer of frame.layers)
      for (const point of layer.points) paint(ctx, focal, layer, point, frame.normal)
  }
}

function visualFailure(cause: unknown) {
  return issue('presentation.vfx', {
    phase: 'effect',
    context: { committed: true },
    cause: asIssue(cause, 'effect', 'device.unavailable'),
  })
}

/** Repaint only on a new simulation tick, a different score or an invalid
 * view. The host owns no animation timer and cannot advance the game. */
export function particleLayer(
  surface: HTMLCanvasElement,
  lens: Lens,
  report: (error: EngineIssue) => void,
) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let current: VfxSequencePlan | undefined
  let tick = 0,
    disposed = false
  let target: Paint | undefined
  function hide() {
    if (!target) return
    target.canvas.remove()
    target.canvas.width = target.canvas.height = 1
    target = undefined
  }
  function redraw() {
    if (disposed) return
    if (!current || motion.matches) return hide()
    try {
      const result = current.read(tick / 1e6)
      if (!result.ok) throw new EngineFault(result.error)
      if (!result.value.length) return hide()
      const bounds = surface.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return hide()
      if (!target) {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        if (!ctx) throw new EngineFault(issue('vfx.canvas', { phase: 'effect' }))
        canvas.className = 'game-vfx'
        canvas.setAttribute('aria-hidden', 'true')
        canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:1;display:block'
        target = ctx
      }
      const { canvas } = target,
        dpr = window.devicePixelRatio || 1
      const width = Math.ceil(bounds.width * dpr),
        height = Math.ceil(bounds.height * dpr)
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      Object.assign(canvas.style, {
        left: bounds.left + 'px',
        top: bounds.top + 'px',
        width: bounds.width + 'px',
        height: bounds.height + 'px',
      })
      draw(target, lens, result.value)
      if (!canvas.isConnected) document.body.append(canvas)
    } catch (error) {
      hide()
      report(visualFailure(error))
    }
  }
  const observer = new ResizeObserver(redraw)
  observer.observe(surface)
  motion.addEventListener('change', redraw)
  window.addEventListener('resize', redraw)
  return {
    present(plan: VfxSequencePlan, time: number) {
      const at = Math.round(time * 1e6)
      if (disposed || (current === plan && tick === at)) return
      current = plan
      tick = at
      redraw()
    },
    dispose() {
      disposed = true
      current = undefined
      observer.disconnect()
      window.removeEventListener('resize', redraw)
      motion.removeEventListener('change', redraw)
      hide()
    },
  }
}

/** Bind the same projection to a board, firing range or other local scene.
 * A recorded command first cuts off the old future, including on denial.
 * Device failures can never roll this cut back or replay the command. */
export function contactLayer(
  surface: HTMLCanvasElement,
  options: Lens & { output: string; effect: Vfx },
  report: (error: EngineIssue) => void,
) {
  const initial = compileVfxSequence(vfxSequence(options.effect))
  const screen = particleLayer(surface, options, report)
  let score = initial
  return {
    record(time: number, seed: number, receipt?: Receipt) {
      const prefix = score.branch(time)
      if (!prefix.ok) return report(visualFailure(new EngineFault(prefix.error)))
      score = prefix.value
      if (!receipt?.contact) return
      const sample = onContact(options.output, options.space, (seed + score.ir.bursts.length) >>> 0)
      const next = score.branch(time, sample(receipt))
      if (!next.ok) return report(visualFailure(new EngineFault(next.error)))
      score = next.value
    },
    present(time: number) {
      screen.present(score, time)
    },
    reset() {
      score = initial
    },
    dispose() {
      score = initial
      screen.dispose()
    },
  }
}
