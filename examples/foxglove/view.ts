import { webglScene } from '../../packages/scene/src/scene'
import type { InstanceBuffer } from '../../packages/engine/src/scene'
import { grove, tilt } from './geometry'
import { EngineFault } from '../../packages/engine/src/result'
import { animateFox, flashes } from './presentation'
import type { VfxPlan } from '../../packages/engine/src/vfx'
import { orthographic } from '../../packages/engine/src/projection'
import { hash } from '../../packages/engine/src/field-noise'
import { monsters } from './models'
import { orbit, type Run, type Effect, type Point } from './game'
import { creatures, type Species } from './rules'

export function createView(canvas: HTMLCanvasElement) {
  const groveScene = grove()
  const stage = webglScene(canvas, groveScene.plan, 'lens', groveScene.assets)
  const { pose: joint } = stage.state
  const hero = joint('hero'),
    camera = joint('lens'),
    body = joint('body'),
    head = joint('head'),
    tail = joint('tail'),
    cape = joint('cape'),
    feet = [joint('foot'), joint('rightFoot')]
  const aperture = () => {
    const aspect = innerWidth / innerHeight
    const span = Math.min(21, Math.max(14, Math.min(17.4, 26.3 / aspect), 11.4 / aspect))
    const height = aspect > 2.55 ? (span * 2.55) / aspect : span
    return orthographic(height)
  }
  const batches: InstanceBuffer[] = []
  function batch(id: string) {
    const buffer = stage.state.batch(id)
    batches.push(buffer)
    return (
      x: number,
      y: number,
      z: number,
      size: number,
      color: string | number = 0xffffff,
      ry = 0,
      rx = 0,
      rz = 0,
      sy = size,
      sz = size,
    ) => {
      buffer.push(x, y, z, size, sy, sz, rx, ry, rz, color)
    }
  }
  const actors = Object.fromEntries(Object.keys(monsters).map((k) => [k, batch(k)])) as Record<
    Species,
    ReturnType<typeof batch>
  >
  const flap = batch('wing'),
    diamond = batch('diamond'),
    orb = batch('orb'),
    arc = batch('arc'),
    shield = batch('shield'),
    sparkle = batch('sparkle'),
    glow = batch('glow'),
    groundShadow = batch('groundShadow'),
    ring = batch('ring'),
    disk = batch('disk')
  const shadow = (p: Point, w: number) => groundShadow(p.x, 0.023, p.z, w, 0x0c201c)
  const shine = (x: number, y: number, z: number, w: number, c: string) => glow(x, y, z, w, c, 0, -tilt)
  function resize() {
    stage.resize(
      innerWidth,
      innerHeight,
      Math.min(window.devicePixelRatio, 1.65, 2000 / innerWidth),
      aperture(),
    )
  }
  resize()
  window.addEventListener('resize', resize)
  const bursts: (Effect & { born: number; plan: VfxPlan })[] = []
  function effects(t: number, events: Effect[], reduced: boolean) {
    for (const e of events) {
      const plan = flashes.get(e.kind)
      if (plan) bursts.push({ ...e, born: t, plan })
    }
    let shake = 0
    for (let i = bursts.length - 1; i >= 0; i--) {
      const e = bursts[i]
      const profile = e.plan.sample(t - e.born)
      if (!profile.ok) throw new EngineFault(profile.error)
      const layer = profile.value.layers[0]
      if (!layer) {
        bursts.splice(i, 1)
        continue
      }
      const u = 1 - layer.opacity
      const color = e.plan.layers[0].color
      if (e.end) {
        let ax = e.x,
          az = e.z
        for (let j = 1; j <= 9; j++) {
          const wobble = j === 9 ? 0 : 0.36
          const bx = e.x + ((e.end.x - e.x) * j) / 9 + Math.sin(j * 51) * wobble,
            bz = e.z + ((e.end.z - e.z) * j) / 9 + Math.cos(j * 17) * wobble
          arc(
            (ax + bx) / 2,
            0.92,
            (az + bz) / 2,
            0.11 * (1 - u),
            color,
            Math.atan2(bx - ax, bz - az),
            0,
            0,
            0.09 * (1 - u),
            Math.hypot(bx - ax, bz - az) + 0.05,
          )
          ax = bx
          az = bz
        }
        continue
      }
      if (['hurt', 'slam'].includes(e.kind) && !reduced) shake = 0.14 * (1 - u)
      if (e.kind === 'comet' || e.kind === 'nova' || e.kind === 'slam')
        ring(e.x, 0.19, e.z, e.value * (1 - (1 - u) ** 3), color)
      if (e.kind === 'dash' || e.kind === 'level') ring(e.x, 0.18, e.z, 0.5 + u * 1.43, color)
      for (let j = 0; j < (e.kind === 'spark' ? 6 : 17); j++) {
        const a = j * 2.4,
          d = (0.32 + hash(j, i, 36)) * u * (e.kind === 'nova' ? 4 : 1)
        sparkle(
          e.x + Math.cos(a) * d,
          0.53 + u * (2.67 + Math.sin(a)) - 2.4 * u * u,
          e.z + Math.sin(a) * d,
          layer.radius,
          color,
          a,
          u * 5,
          a,
          0.163 * (1 - u),
        )
      }
    }
    return shake * Math.sin(t * 81)
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  function prepare(s: Run, t: number, events: Effect[]) {
    for (const batch of batches) batch.clear()
    const h = s.hero
    if (!s.frame) bursts.length = 0
    const shake = effects(t, events, reduced)
    const cx = h.x,
      cz = h.z
    camera.x = shake
    groveScene.update(stage.state, h)
    const pose = animateFox(t, h.walking)
    const { stride, bob } = pose
    body.y = bob
    head.y = 1.38 + bob
    head.z = 0.04
    head.rx = -0.4 + stride * 0.055
    tail.x = -0.14
    tail.y = 0.55 + bob
    tail.ry = pose.tail
    cape.x = 0.24
    cape.y = 0.93 + bob
    cape.z = -0.2
    cape.ry = pose.cape
    feet.forEach((foot, i) => {
      const side = i ? 1 : -1
      foot.x = 0.18 * side
      foot.y = 0.17 + Math.max(0, stride * side) * 0.18
      foot.z = stride * side * 0.22
    })
    hero.visible = !h.immune || h.dash > 0 || Math.sin(t * 38) > -0.5
    shadow(h, 2.03)
    ring(h.x, 0.132, h.z, 0.88 + 0.025 * Math.sin(t * 3), '#ffeb89')
    if (s.blocked) {
      shield(h.x, 1.06, h.z, 1.37, '#55ffbb')
      ring(h.x, 0.4, h.z, 1.15, '#abffb6')
    }
    for (const w of s.wells)
      if (!w.used) {
        ring(w.x, 0.24, w.z, 1.7, '#45fff7')
        shine(w.x, 2.63, w.z, 1.94 + 0.25 * Math.cos(t * 3), '#31dbc9')
      }
    for (const f of s.fields) {
      const cold = f.kind === 'ice'
      disk(f.x, 0.13, f.z, f.r, cold ? '#38c0ff' : '#ffaf43')
      ring(f.x, 0.2, f.z, f.r, cold ? '#9effff' : '#ffc860')
      if (cold) {
        for (let j = 0; j < 13; j++)
          diamond(
            f.x + Math.sin(j * 2.4) * f.r,
            0.26,
            f.z + Math.cos(j * 2.4) * f.r,
            0.14,
            '#b6ffff',
            j,
            0,
            0,
            0.52,
          )
      } else {
        const y = f.life * 13
        orb(f.x, y, f.z, 0.47, '#ffb036')
        shine(f.x, y, f.z, 2.6, '#ff6325')
        for (let i = 0; i < 7; i++)
          sparkle(f.x, y + i * 0.41, f.z, 0.36 - i * 0.04, '#ff6824', 0, 0, 0, 0.61)
      }
    }
    if (h.immune) ring(h.x, 0.18, h.z, 1.06, '#95fffc')
    shine(
      h.x + Math.cos(h.angle) * 0.8 + Math.sin(h.angle) * 0.18,
      1.87 + bob,
      h.z - Math.sin(h.angle) * 0.8 + Math.cos(h.angle) * 0.18,
      1.08,
      '#19ceff',
    )
    if (h.dash)
      for (let i = 1; i < 8; i++)
        shine(
          h.x - i * 0.24 * Math.sin(h.angle),
          0.65,
          h.z - i * 0.24 * Math.cos(h.angle),
          1.6 - i * 0.15,
          '#3afcfc',
        )
    for (const e of s.enemies) {
      const angle = Math.atan2(h.x - e.x, h.z - e.z + Math.abs(e.x - h.x) * 0.48),
        isBat = e.kind === 'bat'
      const phase = t * (e.kind === 'cap' ? 5 : 7) + e.id * 9.31
      const y = isBat ? 1.09 + Math.sin(phase) * 0.14 : Math.abs(Math.sin(phase)) * 0.112
      const size = (e.kind === 'imp' ? 1.18 : 1.08) * (e.elite ? 1.42 : 1)
      if (e.elite) {
        ring(e.x, 0.21, e.z, 1, '#ffb935')
        shine(e.x, y + 0.16, e.z, 2.4, '#ff7a00')
      }
      shadow(e, creatures[e.kind].radius * 3.8)
      const color = e.hit ? 0xff5555 : e.slow ? 0x58cdff : 0xffffff
      actors[e.kind](
        e.x,
        y,
        e.z,
        size,
        color,
        angle,
        -0.24,
        0.08 * Math.sin(phase),
        size + 0.05 * Math.sin(phase),
      )
      if (isBat)
        for (const side of [-1, 1]) {
          flap(
            e.x + 0.21 * side * Math.cos(angle),
            y,
            e.z - 0.21 * side * Math.sin(angle),
            1,
            color,
            angle + (side === -1 ? Math.PI : 0),
            0,
            Math.sin(phase * 2) * 0.72,
          )
        }
    }
    if (s.warning) {
      disk(s.target.x, 0.11, s.target.z, 2.65, '#ff2e26')
      ring(s.target.x, 0.19, s.target.z, 2.65, '#ff603b')
      ring(s.target.x, 0.19, s.target.z, 2.65 * (1 - s.warning), '#fff3ab')
    }
    for (const p of s.drops) {
      const y = 0.42 + Math.sin(t * 3 + p.x) * 0.087,
        color = p.xp === 0 ? '#ff4843' : p.xp === 1 ? '#24fff5' : '#51a0ff'
      shadow(p, 0.72)
      diamond(p.x, y, p.z, 0.168, color, t * 2, 0, 0, 0.293)
      shine(p.x, y, p.z, 1.05, color)
      sparkle(p.x - 0.045, y + 0.115, p.z + 0.083, 0.064, '#fbffff')
    }
    for (const b of s.seeds) {
      orb(b.x, 0.73, b.z, 0.218, '#b30830')
      orb(b.x, 0.84, b.z + 0.08, 0.148, '#fff099')
      shine(b.x, 0.75, b.z, 1.25, '#ff280b')
      ring(b.x, 0.2, b.z, 0.34, '#ff563f')
    }
    for (const b of s.shots) {
      orb(b.x, 0.82, b.z, 0.18, '#e0ffff')
      shine(b.x, 0.82, b.z, 1.17, '#11eaff')
      for (let j = 1; j <= 7; j++)
        orb(b.x - b.vx * j * 0.008, 0.82, b.z - b.vz * j * 0.008, 0.134 - j * 0.016, '#52faff')
    }
    for (let i = 0; i < s.stats.read('wisp'); i++) {
      const p = orbit(s, i)
      orb(p.x, 0.68, p.z, 0.21, '#fff095')
      shine(p.x, 0.68, p.z, 1.28, '#ff8526')
      for (let j = 0; j < 6; j++)
        sparkle(p.x + Math.sin(j + t * 7) * 0.105, 0.82 + j * 0.048, p.z, 0.119 - j * 0.018, '#ff892c')
    }
    for (let i = 0; i < 135; i++) {
      const x = cx + ((hash(i, 1, 915) * 32 - cx + 80) % 32) - 16 + Math.sin(0.46 * t + i),
        z = cz + ((hash(i, 2, 356) * 28 - cz + 70) % 28) - 14
      const y = 1.4 + Math.sin(i * 2.7 + t * 0.85),
        size = 0.038 * (0.56 + 0.44 * Math.sin(t * 2 + i))
      sparkle(x, y, z, size, '#ffffb3', 0, 0, t, size * 1.7)
      shine(x, y, z, size * 11, '#935325')
    }
  }
  return {
    draw(state: Run, time: number, events: Effect[]) {
      prepare(state, time, events)
      stage.draw(state.stats.run, time)
    },
    reset() {
      bursts.length = 0
    },
    screen(p: Point) {
      return stage.screen(p.x, 1.3, p.z)
    },
    dispose() {
      window.removeEventListener('resize', resize)
      stage.dispose()
    },
  }
}
