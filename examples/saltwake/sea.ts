import { beacon, channels, height, lanes, reefs, width, type Point } from './chart'
import { halo, lighthouse, local, mark, oval, plate, trail, type Brush } from './etching'
import { hulls } from './fleets'
import { battery, ship } from './models'
import type { Projection } from './forecast'
import { position, progress, type Harbor, type Pulse, type Order } from './harbor'
export type Focus = { order: Order; preview: Projection }
const vertical = matchMedia('(max-aspect-ratio: 4/5) and (min-height: 610px)')
function line(c: Brush, a: Point, b: Point, ink: string, w: number) {
  c.strokeStyle = ink
  c.lineWidth = w
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.stroke()
}
function burst(c: Brush, f: Pulse, u: number, reduced: boolean) {
  const click = f.kind === 'bolt' || f.kind === 'fire'
  const color =
    f.kind === 'fire'
      ? '#ffad43'
      : f.kind === 'arrival'
        ? '#ff554d'
        : f.kind === 'ring' || f.kind === 'bolt'
          ? '#bcfff6'
          : '#ffe88f'
  const large = f.kind === 'ring' || f.kind === 'crown' || f.kind === 'victory'
  const scale = large ? 2 : click ? 0.73 : 1
  c.save()
  c.globalAlpha = Math.min(1, (1 - u) * 1.8)
  if (f.kind === 'ring' && f.lane && !reduced) {
    const path = channels[f.lane]
    for (let i = 0; i < 9; i++) {
      const d = path.length * (1 - Math.min(1, u * 1.14)) + i * 11
      const p = path.at(d)
      halo(c, p, 59, '#68f7eb71')
      oval(c, p.x, p.y, 8 + i * 1.5, 18 + i * 2, '#0000', i % 2 ? color : '#66f8d6', 1.8)
    }
  }
  if (click && f.from) {
    const d = Math.min(1, u * 1.25),
      a = f.from
    const tail = { x: a.x + (f.p.x - a.x) * d, y: a.y + (f.p.y - a.y) * d }
    line(c, tail, f.p, color + '55', f.kind === 'bolt' ? 7 : 12)
    line(c, tail, f.p, color, 2.4)
    halo(c, a, 26 * (1 - u), color + 'b0')
  }
  if (f.kind === 'fire') oval(c, f.p.x, f.p.y, 70, 70, '#ff8e4725', color, 2)
  const size = 9 + Math.sqrt(u) * scale * (reduced ? 10 : 42)
  halo(c, f.p, size, color + '79')
  if (!reduced)
    for (let j = 0; j < (large ? 20 : 9); j++) {
      const a = 2.4 * j,
        speed = 1 + 0.24 * Math.sin(1.71 * j),
        dx = speed * Math.cos(a),
        dy = speed * Math.sin(a)
      line(
        c,
        { x: f.p.x + dx * size, y: f.p.y + dy * size },
        { x: f.p.x + dx * size * 0.66, y: f.p.y + dy * size * 0.66 },
        color,
        (j % 3) + 1,
      )
    }
  c.restore()
}
export function sea(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d', { alpha: false })!
  let fixed: HTMLCanvasElement,
    verticalMap = false
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function resize() {
    if (!canvas.clientWidth) return
    const rotated = vertical.matches
    const r = Math.max(
      1,
      Math.min(2, (devicePixelRatio * canvas.clientWidth) / (rotated ? height : width)),
    )
    const w = Math.round((rotated ? height : width) * r)
    const h = Math.round((rotated ? width : height) * r)
    if (fixed && canvas.width === w && canvas.height === h && rotated === verticalMap) return
    verticalMap = rotated
    canvas.width = w
    canvas.height = h
    if (verticalMap)
      c.setTransform(0, -canvas.height / width, canvas.width / height, 0, 0, canvas.height)
    else c.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    fixed = plate(r, verticalMap)
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  const upright = (p: Point, draw: () => void, scale = 1) => {
    if (!verticalMap) {
      draw()
      return
    }
    local(
      c,
      p,
      () => {
        c.translate(-p.x, -p.y)
        draw()
      },
      scale,
      Math.PI / 2,
    )
  }
  let flashes: (Pulse & { birth: number; life: number })[] = []
  let tick = -1
  const flags = new Map<number, { burn: boolean; broken: boolean }>()
  function draw(h: Harbor, time: number, events: Pulse[], focus?: Focus) {
    if (!fixed) resize()
    if (!fixed) return
    const t = reduced.matches ? 0 : time
    for (const e of events)
      if (!['launch', 'brace', 'alarm', 'harvest'].includes(e.kind))
        flashes.push({ ...e, birth: time, life: e.kind === 'ring' ? 1.14 : e.from ? 0.31 : 0.59 })
    c.drawImage(fixed, 0, 0, width, height)
    upright(beacon, () => lighthouse(c, t, h.light.read('Health') > 0, verticalMap), 0.69)
    for (let i = 0; i < 95; i++) {
      const x = (i * 117.29 + 8 * t) % width,
        y = (i * 71.7) % height
      const glow = Math.max(0, Math.sin(i + t * 1.5))
      if (glow > 0.05) oval(c, x, y, 4 * glow, 0.8 * glow, '#9de3c969')
    }
    const planned = focus?.order
    for (const l of lanes) {
      const path = channels[l]
      const reversed = h.view(l) < 0
      const armed = planned?.op === 'ring' && planned.lane === l
      if (reversed || armed) {
        trail(c, l, '#66f9df33', 58)
        trail(c, l, armed ? '#fffba1' : '#bfffe392', 3)
      }
      const offset = (((t * (reversed ? -130 : 39)) % 84) + 84) % 84
      for (let d = offset; d < path.length - 2; d += 84) {
        const p = path.at(d),
          q = path.at(d + 1)
        local(
          c,
          p,
          () =>
            mark(
              c,
              'M-6 -5L6 0L-6 5L-2 0Z',
              reversed ? '#edffdb' : l === 'north' ? '#ffdf84' : '#9ceaef',
            ),
          reversed ? 1.5 : 1,
          Math.atan2(q.y - p.y, q.x - p.x) + (reversed ? Math.PI : 0),
        )
      }
    }
    if (focus && planned && planned.op !== 'ring') {
      const center = reefs[planned.spot],
        r = focus.preview.range
      const hue = planned.op === 'sell' || focus.preview.reason ? '#ff9677' : '#ffe29b'
      c.save()
      oval(c, center.x, center.y, r, r, hue + '18', hue + '64', 5)
      c.setLineDash([6, 5])
      oval(c, center.x, center.y, r, r, '#0000', hue, 1.75)
      c.restore()
      for (const id of focus.preview.targets) {
        const b = h.state.fleet.find((b) => b.id === id),
          a = h.state.towers.find((t) => t.id === id)
        if (a) line(c, center, reefs[a.spot], hue, 2)
        const p = b ? position(b) : a ? reefs[a.spot] : undefined
        if (p) oval(c, p.x, p.y, 31, 31, hue + '25', hue, 3)
      }
      if (planned.op === 'build') {
        c.save()
        c.globalAlpha = 0.78
        upright(center, () => battery(c, center, planned.kind, 0, t, false))
        c.restore()
      }
    }
    for (const tower of h.state.towers) {
      const ref = reefs[tower.spot],
        lenses = h.projections(tower)
      for (const a of lenses) {
        const v = reefs[a.spot]
        c.save()
        c.setLineDash([4, 8])
        c.lineDashOffset = -t * 20
        line(c, v, ref, '#68ffe69e', 2)
        c.restore()
      }
      upright(ref, () => battery(c, ref, tower.kind, tower.tier, t, lenses.length > 0))
    }
    // A paid bell can break a crown while the sailing clock is paused.
    if (h.run.tick !== tick || events.some((e) => e.kind === 'crown')) {
      flags.clear()
      tick = h.run.tick
      for (const b of h.state.fleet) {
        const owner = h.actor(b.id)
        flags.set(b.id, {
          burn: owner.readTagCount('Deck.Burning') > 0,
          broken: owner.readTagCount(b.hull === 'whale' ? 'Crown.Broken' : 'Hull.Sundered') > 0,
        })
      }
    }
    for (const b of [...h.state.fleet].sort((a, b) => a.d - b.d)) {
      const p = position(b),
        status = flags.get(b.id)!
      const info = hulls[b.hull],
        hp = h.health(b)
      if (progress(b) > 0.82)
        oval(c, p.x, p.y, info.radius + 10, info.radius + 10, '#ff321b40', '#ff935c', 3)
      upright(p, () => {
        ship(c, p, b.hull, t + b.id, h.view(b.lane) < 0, status.burn, status.broken)
        if (hp < info.hp || b.hull === 'whale') {
          const w = b.hull === 'whale' ? 81 : 33,
            y = p.y - (b.hull === 'whale' ? 76 : 41)
          c.fillStyle = '#081324'
          c.fillRect(p.x - w / 2 - 1, y - 1, w + 2, 6)
          c.fillStyle = status.broken ? '#ffdc87' : '#ff7271'
          c.fillRect(p.x - w / 2, y, (w * hp) / info.hp, 4)
        }
      })
    }
    if (focus?.preview.landfalls)
      for (const { from, to } of focus.preview.landfalls) {
        c.save()
        c.setLineDash([4, 4])
        line(c, from, to, '#ffeda3a6', 1.5)
        c.restore()
        oval(c, to.x, to.y, 12, 12, '#effff85e', '#ffeda3', 2)
      }
    flashes = flashes.filter((f) => time - f.birth < f.life)
    for (const f of flashes) {
      const u = (time - f.birth) / f.life
      burst(c, f, u, reduced.matches)
      if (f.value && ['bolt', 'fire', 'arrival', 'sink'].includes(f.kind))
        upright(f.p, () => {
          c.save()
          const dropped = f.kind === 'sink',
            major = f.kind === 'arrival'
          c.globalAlpha = 1 - u * u
          c.textAlign = 'center'
          c.font = '800 ' + (major ? 32 : dropped ? 16 : 19) + 'px system-ui'
          c.fillStyle = major ? '#ff836a' : dropped ? '#ffdf7c' : '#fff5cb'
          c.strokeStyle = '#122634'
          c.lineWidth = 4
          const msg = (dropped ? '+' : major ? '−' : '') + f.value
          const x = f.p.x + (dropped ? 23 : -4),
            y = f.p.y - (dropped ? 10 : 35) - (reduced.matches ? 0 : u * 27)
          c.strokeText(msg, x, y)
          c.fillText(msg, x, y)
          c.restore()
        })
    }
  }
  return {
    draw,
    resize,
    reset: () => {
      flashes = []
      tick = -1
      flags.clear()
    },
    dispose: () => observer.disconnect(),
  }
}
