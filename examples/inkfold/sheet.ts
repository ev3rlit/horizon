import {
  type Brush,
  type Point,
  dry,
  grain,
  ink,
  layer,
  line,
  local,
  milk,
  paper,
  pine,
  shape,
  spot,
  stamp,
  cinnabar,
} from './brush'
import { crane } from './birds'
import { spirits } from './masks'
import { column, row, side, type Fold } from './grid'
import type { Painting, Beat, Order } from './tale'

export const padding = 20,
  extent = 600,
  step = (extent - padding * 2) / side
export const center = (cell: number) => ({
  x: padding + (column(cell) + 0.5) * step,
  y: padding + (row(cell) + 0.5) * step,
})
function ground(scale: number) {
  const base = layer(extent * scale, extent * scale)
  base.scale(scale, scale)
  const rnd = grain(142)
  base.fillStyle = '#f7edcf'
  base.fillRect(0, 0, extent, extent)
  for (let i = 0; i < 26; i++) {
    const x = 600 * rnd(),
      y = 600 * rnd()
    const wash = base.createRadialGradient(x, y, 0, x, y, 170)
    wash.addColorStop(0, i % 2 ? '#75461817' : '#fffdeeb0')
    wash.addColorStop(1, '#fffdeb00')
    base.fillStyle = wash
    base.fillRect(x - 170, y - 170, 340, 340)
  }
  paper(base, extent, extent, 77, 1.6)
  for (let i = 0; i < 4; i++) {
    local(
      base,
      300,
      300,
      () => {
        dry(base, -280, -280, 280, -280, 2.5, ink, 49 + i)
        line(base, -286, -286, 286, -286, 1, '#9d7541')
        shape(base, 'M-290 -252V-290H-252L-262 -287H-287V-262Z', ink)
        shape(base, 'M-270 -270L-258 -270L-270 -258Z', '#be7448')
      },
      1,
      (i * Math.PI) / 2,
    )
  }
  for (let j = 1; j < side; j++) {
    const p = padding + j * step
    dry(base, p, 20, p, 580, 0.9, '#5b5d4259', 31 * j)
    dry(base, 20, p, 580, p, 1, '#5b5d424d', 18 * j)
    for (let k = 1; k < side; k++) {
      local(base, p, padding + k * step, () => {
        shape(base, 'M0 -5L5 0L0 5L-5 0Z', '#826538')
        shape(base, 'M0 -3L3 0L0 3L-3 0Z', milk)
      })
    }
  }
  return base.canvas
}
function mark(c: Brush, cell: number, t: number, seal: HTMLCanvasElement) {
  const p = center(cell)
  local(c, p.x, p.y, () => {
    c.fillStyle = '#c7402320'
    c.fillRect(-55, -55, 110, 110)
    const r = 55 * (1 + (Math.sin(t * 3) * 1.4) / 47)
    c.drawImage(seal, -r, -r, 2 * r, 2 * r)
    for (let i = 0; i < 4; i++)
      local(c, 0, 0, () => shape(c, 'M-7 -54L0 -43L7 -54Z', cinnabar), 1, (i * Math.PI) / 2)
    shape(c, 'M-25 -27L30 25L25 29L-29 -20ZM18 -23L-29 23L-23 26L29 -25Z', '#b8362375')
  })
}
function warning(c: Brush, cell: number, level: number) {
  const p = center(cell)
  local(c, p.x, p.y, () => {
    spot(c, -41, -39, 16, 16, milk)
    spot(c, -41, -39, 14, 14, '#a7281e')
    c.textAlign = 'center'
    c.font = 'bold 18px Georgia,serif'
    c.fillStyle = milk
    c.fillText(level ? '−' + level : '0', -41, -33)
  })
}
function axis(c: Brush, fold: Fold, u: number) {
  local(
    c,
    300,
    300,
    () => {
      const x = Math.abs(Math.sin(u * Math.PI)) * 277
      const g = c.createLinearGradient(-x - 28, 0, x + 28, 0)
      g.addColorStop(0, '#2b352600')
      g.addColorStop(0.45, '#23343c58')
      g.addColorStop(0.48, '#fffbdfd9')
      g.addColorStop(0.52, '#c2965eab')
      g.addColorStop(1, '#fffbdd00')
      c.fillStyle = g
      c.fillRect(-x - 28, -280, x * 2 + 56, 560)
      c.setLineDash([10, 6])
      line(c, 0, -280, 0, 280, 2, pine)
      c.setLineDash([])
      for (const s of [-1, 1])
        local(
          c,
          0,
          0,
          () => {
            shape(c, 'M-11 -267L0 -254L11 -267L0 -261Z', pine)
            shape(c, 'M-49 0L-32 -11L-35 -3H-10V3H-35L-32 11Z', pine)
          },
          1,
          s === -1 ? Math.PI : 0,
        )
    },
    1,
    fold === 'across' ? 0 : -Math.PI / 2,
  )
}
export type Action = {
  from: Painting
  beat: Beat
  progress: number
  preview?: boolean
  forecast?: Beat[]
}
function guide(c: Brush, m: Order, t: number) {
  if (!('cell' in m)) return
  const p = center(m.cell)
  local(c, p.x, p.y, () => {
    if (m.action === 'step') {
      spot(c, 0, 3, 19, 19, '#fcf6debd')
      spot(c, 0, 3, 16, 16, '#32695724')
      shape(c, 'M-10 12L-5 -1L10 -11L7 5L-1 10L3 0Z', pine)
      line(c, -10, 15, 3, -3, 2, pine)
    } else {
      for (let i = 0; i < 4; i++)
        local(
          c,
          0,
          0,
          () => {
            shape(c, 'M-53 -27L-53 -53L-27 -53L-47 -46Z', '#176750', milk, 1.4)
          },
          1,
          (Math.PI / 2) * i,
        )
      local(c, -37, 37 + 1.5 * Math.sin(t * 2), () => {
        spot(c, 0, 0, 15, 15, milk)
        spot(c, 0, 0, 13.7, 13.7, pine)
        shape(c, 'M-9 8L-4 0L4 -9L9 -6L0 4Z', milk)
      })
    }
  })
}
function pool(c: Brush, pos: number, t: number) {
  const p = center(pos)
  local(c, p.x, p.y, () => {
    spot(c, 0, 2, 42, 22, '#00869020')
    spot(c, 0, 2, 34, 17, '#216d703a')
    spot(c, 0, 2, 20, 11, '#186965a6')
    for (let j = 0; j < 4; j++) {
      const s = 30 + Math.sin(j + t * 2) * 6
      line(c, -s, 8 + j * 4, s * 0.73, 7 + j * 4, 1.3, milk)
    }
    shape(c, 'M0 -33Q-28 0 -1 6Q23 5 0 -33Z', '#23847b', milk, 2)
    shape(c, 'M-1 -21H2V-15H8V-12H2V-6H-1V-12H-7V-15H-1Z', milk)
  })
}

function location(a: Point, b: Point, t: number) {
  const u = 0.5 - 0.5 * Math.cos(t * Math.PI),
    lift = Math.sin(t * Math.PI)
  const dist = Math.hypot(a.x - b.x, a.y - b.y)
  return {
    x: a.x + (b.x - a.x) * u + lift * Math.sign(a.y - b.y) * dist * 0.12,
    y: a.y + (b.y - a.y) * u + lift * Math.sign(a.x - b.x) * dist * 0.17,
    lift: lift * dist * 0.12,
  }
}
export function page(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d', { alpha: false })!
  const scale = 2
  canvas.width = canvas.height = extent * scale
  const base = ground(scale)
  const seal = layer(110 * scale, 110 * scale)
  seal.scale(scale, scale)
  stamp(seal, 55, 55, 47, '#b93824af')
  c.scale(scale, scale)
  function render(sheet: Painting, t: number, action?: Action, options: Order[] = []) {
    c.drawImage(base, 0, 0, 600, 600)
    c.textAlign = 'center'
    const beat = action?.beat,
      u = action?.progress ?? 1
    const display = action?.preview ? sheet : beat?.kind === 'fold' ? action!.from : sheet
    const warnings = new Map<number, number>()
    const preview = action?.forecast
    for (const m of display.marks) {
      if (beat && !action?.preview && beat.kind === 'strike' && beat.who !== m.from) continue
      if (preview?.some((b) => b.kind === 'skip' && b.who === m.from)) continue
      const owner = display.figures.find((f) => f.id === m.from)
      if (!owner) continue
      const focus = center(owner.at),
        target = center(display.at)
      for (const cell of m.cells) warnings.set(cell, (warnings.get(cell) ?? 0) + m.danger)
      if (!beat && m.cells.length === 1) {
        c.setLineDash([6, 7])
        c.lineDashOffset = -t * 18
        line(c, focus.x, focus.y, target.x, target.y, 2.3, '#b5423390')
        c.setLineDash([])
      }
    }
    for (const pos of warnings.keys()) mark(c, pos, t, seal.canvas)
    for (const pos of sheet.wells) pool(c, pos, t)
    if (beat?.kind === 'fold') axis(c, beat.axis, u)
    for (const option of options) guide(c, option, t)
    const draw = (at: number, prev: number, art: (c: Brush, t: number) => void, hp?: number) => {
      const p = location(center(prev), center(at), u)
      if (action?.preview && prev !== at) {
        const a = center(prev)
        c.save()
        c.globalAlpha = 0.12
        local(c, a.x, a.y, () => art(c, t))
        c.restore()
      }
      local(c, p.x, p.y, () => {
        spot(c, 0, 23, 38, 10, '#172f2b2f')
        if (hp === undefined) {
          spot(c, 0, 22, 33, 8, '#2c716e6c')
          shape(c, 'M-6 39L0 45L6 39L0 41Z', pine)
        }
        const hit = !action?.preview && beat?.hits.some((h) => h.at === at && h.damage)
        c.save()
        if (hit && !hp && hp !== undefined) c.globalAlpha = 1 - u
        local(
          c,
          hit ? Math.sin(u * 17) * (1 - u) * 7 : 0,
          5 - p.lift,
          () => art(c, t),
          0.98 + p.lift * 0.005,
        )
        c.restore()
        if (hp !== undefined && hp > 0) {
          const w = hp > 7 ? 52 : hp * 7
          line(c, -w / 2, 43, w / 2, 43, 7, ink)
          line(c, -w / 2, 42, w / 2, 42, 4, cinnabar)
          if (hp <= 7)
            for (let i = 1; i < hp; i++) line(c, i * 7 - w / 2, 39, i * 7 - w / 2, 46, 1.5, ink)
        }
      })
    }
    for (const f of sheet.figures) {
      const prev = action?.from.figures.find((b) => b.id === f.id)?.at ?? f.at
      draw(f.at, prev, spirits[f.kind], f.hp)
      if (u >= 1) {
        const a = center(f.at)
        local(c, a.x, a.y, () => {
          const idx = sheet.marks.findIndex((m) => m.from === f.id)
          if (idx >= 0) {
            spot(c, 40, -39, 14, 14, milk)
            spot(c, 40, -39, 12.5, 12.5, ink)
            c.fillStyle = milk
            c.font = 'bold 18px Georgia,serif'
            c.fillText(String(idx + 1), 40, -33)
          }
          if (f.wet) spot(c, 36, 31, 6, 9, '#246583', 0.4)
          if (f.thorn) shape(c, 'M25 45L34 22L43 43L35 38Z', cinnabar)
        })
      }
    }
    draw(sheet.at, action?.from.at ?? sheet.at, crane)
    // Sum overlapping marks once. In a forecast show the resolved hit on
    // the figure now standing there, including friendly fire and echoes.
    if (preview) {
      warnings.clear()
      for (const reaction of preview)
        for (const hit of reaction.hits) warnings.set(hit.at, (warnings.get(hit.at) ?? 0) + hit.damage)
    }
    for (const [cell, power] of warnings) warning(c, cell, power)
    if (beat && ['strike', 'cut', 'echo', 'fog', 'thorn'].includes(beat.kind) && !action?.preview)
      for (const cell of beat.cells) {
        const p = center(cell)
        local(c, p.x, p.y, () => {
          const rnd = grain(26)
          c.globalAlpha = 1 - u
          for (let i = 0; i < 34; i++) {
            const a = rnd() * Math.PI * 2,
              r = (0.2 + 0.8 * rnd()) * (22 + 88 * Math.sqrt(u))
            spot(
              c,
              Math.cos(a) * r,
              Math.sin(a) * r,
              2 + 8 * rnd(),
              0.9 + rnd() * 3,
              i % 3 ? ink : cinnabar,
              a,
            )
          }
          dry(c, -56, 33, 58, -38, 8, ink, 12)
          dry(c, -33, 42, 51, -25, 2, milk, 21)
        })
      }
  }
  return render
}
