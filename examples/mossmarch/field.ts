import { paintCell, portraits, poses } from './atlas'
import type { Battle, Moment } from './battle'
import { lanes, ranks, roles, type Lane, type Role, type Side, type Unit } from './company'
import { point, place, type Point } from './roads'

const sheet = (id: string) => document.getElementById(id) as HTMLImageElement
const prints = { blue: sheet('allies'), red: sheet('foes') }
const strips = { blue: sheet('marchers'), red: sheet('raiders') }
export const illustrations = Promise.all(
  [...Object.values(prints), ...Object.values(strips)].map((i) => i.decode()),
)

export function portrait(canvas: HTMLCanvasElement, side: Side, role: Role) {
  const [left, top, right, base] = portraits[side][roles.indexOf(role)]
  const size = (canvas.width = canvas.height = 256)
  const w = right - left,
    h = base - top + 3
  const scale = (size - 8) / Math.max(w, h)
  canvas
    .getContext('2d')!
    .drawImage(
      prints[side],
      left,
      top,
      w,
      h,
      (size - w * scale) / 2,
      (size - h * scale) / 2,
      w * scale,
      h * scale,
    )
}

const color = { blue: '#38d6ff', red: '#ff6048' }
const ink = '#302219'
const tau = 2 * Math.PI
const clamp = (n: number) => Math.max(0, Math.min(1, n))
type Effect = { event: Moment; time: number }
type Figure = Point & {
  unit: Unit
  pose: number
  scale: number
  marked: boolean
  wind: boolean
  hp: number
  hurt: number
}

export function field(board: HTMLCanvasElement) {
  const ctx = board.getContext('2d')!
  const quiet = matchMedia('(prefers-reduced-motion: reduce)')
  let clock = 0,
    effects: Effect[] = [],
    aim: Lane | undefined
  const previous = new Map<number, number>()
  const moving = new Map<number, number>()
  function resize() {
    const ratio = Math.min(2.5, window.devicePixelRatio)
    const { width, height } = board.getBoundingClientRect()
    board.width = Math.round(width * ratio)
    board.height = Math.round(height * ratio)
  }
  function reset() {
    clock = 0
    effects = []
    previous.clear()
    moving.clear()
    aim = undefined
  }
  function accept(event: Moment) {
    effects.push({ event, time: clock })
    if (event.kind === 'fall') {
      previous.delete(event.id)
      moving.delete(event.id)
    }
  }
  function disc(x: number, y: number, r: number, fill: string, h = r) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.ellipse(x, y, r, h, 0, 0, tau)
    ctx.fill()
  }
  function stroke(points: Point[], width: number, shade: string) {
    ctx.strokeStyle = shade
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(points[0].x, points[0].y)
    for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
    ctx.stroke()
  }
  function star(x: number, y: number, r: number, fill: string) {
    ctx.beginPath()
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8,
        radius = i % 2 ? r * 0.35 : r
      ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius * 1.3)
    }
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  function ambient() {
    if (quiet.matches) return
    for (let i = 0; i < 24; i++) {
      const x = (39 + i * 143 + clock * 0.045) % 1024,
        y = 733 + ((i * 17) % 70) + 4 * Math.sin(clock * 0.003 + i)
      if (Math.abs(x - 246) < 66 || Math.abs(x - 771) < 66) continue
      ctx.globalAlpha = 0.45 + 0.38 * Math.cos(i * 3 + clock * 0.004)
      star(x, y, 5 + 2 * Math.sin(clock * 0.006 + i), '#ecffef')
    }
    for (let i = 0; i < 14; i++) {
      const t = clock * 0.0004 + i * 45.5
      const x = 74 + ((i * 257) % 882) + 36 * Math.cos(t),
        y = ((i * 113 + 54 + clock * 0.018) % 1490) + 17 * Math.sin(t * 2)
      ctx.globalAlpha = 0.32 + 0.31 * Math.sin(t * 2)
      disc(x, y, 9, '#fff77544')
      disc(x, y, 3.8, '#fffabd')
    }
    ctx.globalAlpha = 1
  }

  function standards(b: Battle) {
    const selected = aim ?? b.state.flag
    if (aim) {
      ctx.fillStyle = '#feed7463'
      ctx.fillRect(aim === 'left' ? 0 : 512, 0, 512, 1536)
    }
    for (const lane of lanes) {
      const x = lane === 'left' ? 242 : 774,
        dir = lane === 'left' ? -1 : 1
      const owner = b.state.bridges[lane]
      if (owner) {
        ctx.save()
        ctx.translate(x + 78 * dir, 829)
        ctx.scale(dir, 1)
        stroke(
          [
            { x: 0, y: 0 },
            { x: 0, y: -144 },
          ],
          11,
          ink,
        )
        stroke(
          [
            { x: 0, y: 0 },
            { x: 0, y: -144 },
          ],
          5,
          '#f4bc55',
        )
        const sway = quiet.matches ? 0 : 6 * Math.sin(clock * 0.004)
        ctx.beginPath()
        ctx.moveTo(4, -133)
        ctx.bezierCurveTo(25, -146, 48, -118 + sway, 76, -134 + sway)
        ctx.lineTo(59, -104 + sway)
        ctx.lineTo(75, -79 + sway)
        ctx.bezierCurveTo(48, -66 + sway, 27, -93, 4, -81)
        ctx.closePath()
        ctx.fillStyle = owner === 'blue' ? '#147add' : '#e84028'
        ctx.fill()
        ctx.strokeStyle = ink
        ctx.lineWidth = 4
        ctx.stroke()
        star(32, -106, 12, '#fff5ac')
        disc(0, -146, 10, ink)
        disc(0, -146, 7, '#ffda66')
        ctx.restore()
      }
      if (lane === selected) {
        const off = quiet.matches ? 0 : 7 * Math.sin(clock * 0.006)
        for (let i = 0; i < 2; i++) {
          const y = 1220 - i * 24 + off
          const center = x + dir * 49
          const shape = [
            { x: center - 26, y: y + 9 },
            { x: center, y: y - 10 },
            { x: center + 26, y: y + 9 },
          ]
          stroke(shape, 22, '#204754')
          stroke(shape, 14, '#fff8c2')
          stroke(shape, 7, '#38d6ff')
        }
      }
    }
  }

  function figures(b: Battle) {
    const cast: Figure[] = []
    // Resolve close ranks in screen space only. Simulation coordinates are
    // shared by all devices regardless of aspect ratio, DPR and motion settings.
    const ordered = b.state.units.slice().sort((a, b) => a.id - b.id)
    for (const unit of ordered) {
      const { id, side, role, distance } = unit
      const { x: cx, y: cy } = point(place(unit))
      const scale = 0.445 * ranks[role].size
      const near = cast.filter((f) => Math.abs(f.y - cy) < 80 && Math.abs(f.x - cx) < 140)
      const offsets = unit.lane === 'left' ? [0, -88, 88, -144, 144] : [0, 88, -88, 144, -144]
      const shift = offsets.find((n) => !near.some((f) => Math.abs(cx + n - f.x) < 83)) ?? 0
      const x = cx + shift
      let y = cy + 12
      if (previous.has(id) && previous.get(id) !== distance) moving.set(id, clock)
      previous.set(id, distance)
      const walking = clock - (moving.get(id) ?? -1000) < 105
      let pose = unit.windup ? 2 : !quiet.matches && walking ? Math.floor(clock / 144 + id) % 2 : 0
      let hurt = 0,
        dx = 0
      for (const { event, time } of effects) {
        const age = clock - time
        if (event.kind === 'hit') {
          if (event.id === id && age < 180) pose = 3
          if (event.victim === id && age < 165) hurt = 1 - age / 165
        }
        if (quiet.matches) continue
        if (event.kind === 'signal' && age < 330) {
          const path = event.paths.find((p) => p.id === id)
          if (path) {
            const from = point(path.from),
              t = 1 - (1 - age / 330) ** 2
            dx = (from.x - x) * (1 - t)
            y += (from.y - y) * (1 - t) - Math.sin(t * Math.PI) * 100
          }
        }
        if (event.kind === 'arrive' && event.id === id && age < 220)
          y += (side === 'blue' ? 1 : -1) * 45 * (1 - age / 220)
      }
      if (!quiet.matches) {
        if (pose === 3) y += side === 'blue' ? -11 : 11
        if (walking && !unit.windup) y -= Math.abs(5 * Math.sin((clock / 144) * Math.PI))
        y += (side === 'blue' ? 1 : -1) * hurt * 13
      }
      const actor = b.actor(id)
      cast.push({
        unit,
        x: x + dx,
        y,
        pose,
        scale,
        hurt,
        hp: b.health(unit) / ranks[role].hp,
        marked: !!actor.readTagCount('Marked.Star'),
        wind: !!actor.readTagCount('March.Wind'),
      })
    }
    return cast.sort((a, b) => a.y - b.y)
  }
  function soldier(f: Figure) {
    const {
      unit: { side, role },
      x,
      y,
      pose,
      scale,
      marked,
      wind,
      hp,
      hurt,
    } = f
    disc(x, y - 4, (53 * scale) / 0.445, '#39260974', 13)
    if (wind) {
      for (let i = 0; i < 3; i++) {
        const offset = quiet.matches ? 0 : (clock * 0.022 + i * 6) % 20
        stroke(
          [
            { x: x - 29 + i * 28, y: y - 10 },
            { x: x - 41 + i * 28, y: y + 14 + offset },
          ],
          6,
          '#bfffe1',
        )
      }
    }
    const strip = poses[side][roles.indexOf(role)]
    // Preserve each cel's proportions on shorter phones as well.
    const aspect = (board.height / board.width) * (1024 / 1536)
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(Math.min(1, aspect), Math.min(1.07, 1 / aspect))
    paintCell(ctx, strips[side], strip[pose], 0, 0, scale)
    ctx.restore()
    if (hurt) {
      ctx.globalAlpha = hurt * 0.85
      star(x, y - 47, 40, '#fff3a2')
      ctx.globalAlpha = 1
    }
    const h = y - 116 * ranks[role].size - 9
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.roundRect(x - 41, h, 82, 15, 6)
    ctx.fill()
    ctx.fillStyle = color[side]
    ctx.fillRect(x - 37, h + 4, 74 * hp, 7)
    if (marked) {
      star(x + 40, h + 6, 19, '#714126')
      star(x + 40, h + 6, 14, '#ffe44e')
      star(x + 40, h + 6, 8, '#fffde6')
    }
  }

  function show(effect: Effect, cast: Figure[]) {
    const { event: e, time } = effect
    const age = clock - time
    if (e.kind === 'hit') {
      const victim = cast.find((f) => f.unit.id === e.victim)
      const source = cast.find((f) => f.unit.id === e.id)
      const to = victim ?? point(e.to),
        from = point(e.from)
      const x = to.x,
        y = to.y - (e.gate ? 0 : 52)
      if (source && Math.abs(place(source.unit).at - e.from.at) < 30) {
        from.x = source.x
        from.y = source.y
      }
      from.y -= e.role === 'tower' ? 0 : 54
      const power = e.role === 'mage' || e.boosted
      if (age < 175) {
        const arc = [from]
        const count = power ? 7 : 1
        for (let i = 1; i < count; i++) {
          const offset = (i % 2 ? 1 : -1) * 16
          arc.push({
            x: from.x + ((x - from.x) * i) / count + offset,
            y: from.y + ((y - from.y) * i) / count + offset * 0.3,
          })
        }
        arc.push({ x, y })
        ctx.globalAlpha = clamp(1.4 - age / 150)
        if (power || e.role === 'archer' || e.role === 'tower') {
          stroke(arc, power ? 17 : 11, power ? '#a55aff' : e.role === 'tower' ? '#ff8739' : '#914626')
          stroke(arc, power ? 7 : 5, power ? '#eaffff' : '#fffaa2')
        }
        star(x, y, power ? 44 : 31, '#ffbf32')
        star(x, y, power ? 34 : 25, '#fffad8')
      }
      ctx.globalAlpha = clamp((630 - age) / 280)
      ctx.font = (e.boosted || e.gate ? '49' : '39') + 'px Jua, sans-serif'
      const label = (e.boosted ? '✦' : '') + e.damage,
        h = y - 36 - (quiet.matches ? 0 : age * 0.12)
      ctx.lineWidth = 9
      ctx.strokeStyle = ink
      ctx.strokeText(label, x, h)
      ctx.fillStyle = e.boosted ? '#ff9ee5' : e.gate ? '#ffca57' : '#ffffe2'
      ctx.fillText(label, x, h)
    } else if (e.kind === 'signal') {
      for (const path of e.paths) {
        const a = point(path.from),
          c = point(path.to)
        const length = clamp(age / 305)
        ctx.globalAlpha = clamp((510 - age) / 280)
        ctx.strokeStyle = '#eeffc2'
        ctx.lineWidth = 8
        ctx.setLineDash([22, 24])
        ctx.beginPath()
        for (let i = 0; i <= 20; i++) {
          const p = (length * i) / 20
          ctx.lineTo(a.x + (c.x - a.x) * p, a.y + (c.y - a.y) * p - Math.sin(p * Math.PI) * 100)
        }
        ctx.stroke()
        ctx.setLineDash([])
      }
    } else if (e.kind !== 'end') {
      const where = e.kind === 'bridge' ? { at: 500, lane: e.lane } : e.at
      const { x, y } = point(where)
      const t = clamp(age / 490)
      ctx.globalAlpha = (1 - t) * 0.94
      const burn = e.kind === 'fall'
      for (let i = 0; i < 9; i++) {
        const angle = (i * tau) / 9
        const r = quiet.matches ? 48 : 30 + t * (i % 2 ? 85 : 42)
        const a = x + Math.sin(angle) * r,
          b = y - 40 + Math.cos(angle) * r * 0.6 - (quiet.matches ? 0 : t * 52)
        if (burn) disc(a, b, 25 * (1 - t), '#fff4d3')
        else star(a, b, 14 * (1 - t), i % 2 ? '#fffb95' : color[e.side])
      }
    }
    ctx.globalAlpha = 1
  }
  function finish(b: Battle) {
    if (quiet.matches || !b.terminal()) return
    const event = effects.find((f) => f.event.kind === 'end')
    if (!event) return
    const t = clamp((clock - event.time) / 620)
    for (const side of ['red', 'blue'] as const) {
      if (b.life(side) > 0) continue
      const y = side === 'red' ? 180 : 1420
      ctx.globalAlpha = 1 - t * t
      for (let i = 0; i < 26; i++) {
        const angle = (tau * i) / 26,
          v = i % 2 ? 290 : 180
        const dx = Math.cos(angle) * t * v,
          dy = Math.sin(angle) * t * v
        const x = 512 + dx,
          h = y + dy * 0.63 - 147 * t + 162 * t * t
        if (i % 2) disc(x, h, 40 * (1 - t), '#ffd59f')
        else star(x, h, 37 * (1 - t), i % 3 ? '#ffb735' : '#fffbbe')
      }
      ctx.globalAlpha = 1
    }
  }
  function draw(b: Battle, elapsed: number) {
    clock += elapsed
    effects = effects.filter((f) => clock - f.time < 630)
    ctx.setTransform(board.width / 1024, 0, 0, board.height / 1536, 0, 0)
    ctx.clearRect(0, 0, 1024, 1536)
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.textAlign = 'center'
    ambient()
    standards(b)
    const cast = figures(b)
    for (const figure of cast) soldier(figure)
    for (const effect of effects) show(effect, cast)
    finish(b)
  }
  function laneAt(x: number, y: number): Lane | undefined {
    const r = board.getBoundingClientRect()
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return
    return x < r.left + r.width / 2 ? 'left' : 'right'
  }
  resize()
  return {
    draw,
    resize,
    accept,
    reset,
    laneAt,
    aim: (lane?: Lane) => {
      aim = lane
    },
  }
}
