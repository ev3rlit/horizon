import * as T from 'three'
import { strokes, type Brushes } from '../energy'
import { clamp, type Position } from '../flight'
import { hz } from '../gas'
import { habitatFor } from '../habitats'
import { colors, combatPose, palette, position, scale, team, type Troupe } from '../herd'
import { createViewport } from '../viewport'
import type { GameFrame } from './frame'

type Unit = GameFrame['fighters'][number]
const at = (p: Position) => position(p, p.y * scale)

// Same gait, charge and recovery cues as the game. Only the rendered pose
// changes here. No battle, actor or simulation clock lives in the observer.
function pose(animals: Troupe, unit: Unit, tick: number, moving: number) {
  const { release, hurt, peace, yaw } = combatPose(unit, tick, unit.charge)
  return animals.seat(
    unit.kind,
    {
      time: tick / hz,
      steps: unit.steps,
      moving,
      wave: unit.wave,
      charge: unit.charge,
      release,
      hurt,
      peace,
      down: unit.fallen < 0 ? 0 : clamp((tick - unit.fallen) / 34, 0, 1),
    },
    position(unit),
    yaw,
    unit.size,
    unit.coat,
  )
}

function spells(frame: GameFrame, brush: Brushes) {
  for (const field of frame.fields) {
    const center = position(field.center, 0.06)
    brush.limits(center, field.radius * scale, colors(field.element), 0.85)
    brush.pool(center, field.radius * scale, colors(field.element), 0.5)
  }
  for (const m of frame.missiles) {
    const head = at(m),
      tail = at(m.previous)
    const dir = head.clone().sub(tail)
    if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0)
    const radius = clamp(m.radius * scale * 0.8, 0.16, 0.34)
    const hue = colors(m.element)
    brush.bolt(head, dir.normalize(), radius, m.element, hue, team[m.side], 1, m.id)
    brush.stroke(tail, head, radius * 0.8, hue)
    brush.dot(head, radius * 2.8, hue, 0.8)
  }
  for (const event of frame.events) {
    const [hue, bright] = palette[event.element]
    const to = at(event.to)
    if (event.kind === 'beam' || event.kind === 'link') {
      brush.stroke(at(event.from), to, 0.16, hue, 1.2, strokes.laser, event.source, 1)
    }
    brush.dot(to, event.kind === 'burst' ? 1.2 : 0.5, bright, 1)
  }
}

// Two camera-facing quads per fighter, drawn together after the scene.
function healthBars() {
  const bars = new T.InstancedMesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: true,
    }),
    2 * 12,
  )
  bars.frustumCulled = false
  bars.renderOrder = 100
  const matrix = new T.Matrix4(),
    color = new T.Color()
  const rect = (w: number, h: number, shade: string, camera: T.Camera, center: T.Vector3) => {
    const i = bars.count++
    bars.setMatrixAt(i, matrix.compose(center, camera.quaternion, new T.Vector3(w, h, 1)))
    bars.setColorAt(i, color.set(shade))
  }
  return {
    bars,
    show(unit: Unit, top: number, camera: T.OrthographicCamera, pixel: number) {
      const ratio = clamp(unit.hp / unit.maxHp, 0, 1)
      const width = clamp(1.5 * unit.size, 20 * pixel, 42 * pixel)
      const center = position(unit, top + 0.25)
      rect(width + 2 * pixel, 5 * pixel, '#16202d', camera, center)
      center.addScaledVector(
        new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion),
        (ratio - 1) * width * 0.5,
      )
      rect(width * ratio, 3 * pixel, team[unit.side], camera, center)
    },
    update() {
      bars.instanceMatrix.needsUpdate = true
      if (bars.instanceColor) bars.instanceColor.needsUpdate = true
    },
  }
}

export async function openScreen(canvas: HTMLCanvasElement) {
  const view = await createViewport(canvas, { embedded: true })
  const health = healthBars()
  view.village.add(health.bars)
  let current: GameFrame | undefined,
    disposed = false
  let movement: number[] = []
  function paint() {
    if (disposed || !current || !canvas.clientWidth || !canvas.clientHeight || document.hidden) return
    const frame = current
    view.explore(
      habitatFor(frame.round),
      frame.frame / hz,
      false,
      (aspect) => ({
        center: new T.Vector3(0, 0.85, 0),
        angle: 0.25,
        tilt: 0.73,
        half: Math.max(5.7, 9.6 / aspect),
        close: false,
      }),
      (animals, brush, camera) => {
        health.bars.count = 0
        const pixel = (camera.top - camera.bottom) / canvas.clientHeight
        for (const [i, u] of frame.fighters.entries()) {
          const { top } = pose(animals, u, frame.frame, movement[i])
          if (u.hp <= 0) continue
          const foot = position(u, 0.07)
          brush.shade(foot, 0.9 * u.size)
          brush.band(foot, 0.84 * u.size, team[u.side], 1.15)
          if (u.elite) brush.band(foot, 1.0 * u.size, '#ffd458', 0.9)
          health.show(u, top, camera, pixel)
        }
        health.update()
        spells(frame, brush)
      },
    )
  }
  const resize = new ResizeObserver(paint)
  resize.observe(canvas)
  function cameraChanged() {
    if (view.needsRender()) paint()
  }
  canvas.addEventListener('pointermove', cameraChanged)
  canvas.addEventListener('wheel', cameraChanged)
  document.addEventListener('visibilitychange', paint)
  return {
    draw(frame: GameFrame) {
      if (disposed) return
      const previous = current
      const dt =
        previous && previous.round === frame.round && previous.seed === frame.seed
          ? frame.frame - previous.frame
          : 0
      movement = frame.fighters.map((unit, i) => {
        const last = previous?.fighters[i]
        return dt > 0 && last ? clamp((unit.steps - last.steps) / (dt * 0.42), 0, 1) : 0
      })
      current = frame
      paint()
    },
    reset() {
      view.reset()
      paint()
    },
    dispose() {
      if (disposed) return
      disposed = true
      current = undefined
      resize.disconnect()
      canvas.removeEventListener('pointermove', cameraChanged)
      canvas.removeEventListener('wheel', cameraChanged)
      document.removeEventListener('visibilitychange', paint)
      view.dispose()
    },
  }
}
