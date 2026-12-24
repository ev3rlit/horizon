import type { Cue, Missile } from './battle'
import type { Habitat } from './habitats'
import type { Element } from './spell'

// The land remembers. A small grid over the combat ground stores what magic
// left behind, and the ground, grass and snow read it. It never feeds back
// into the battle, so a replay leaves the same marks as the original.
export const plot = { columns: 128, rows: 72, width: 28, depth: 15.75 }
const cells = plot.columns * plot.rows
/** Four channels each: burn, frost, wet, ember — and push x, push z, press, stir. */
export type Trace = { marks: Float32Array; bend: Float32Array; version: number }
export const trace = (): Trace => ({ marks: new Float32Array(cells * 4), bend: new Float32Array(cells * 4), version: 0 })

export type Reaction = { burn?: number; frost?: number; wet?: number; ember?: number; push?: number; stir?: number }
/** What each energy does to a meadow. Negative values undo a mark. */
export const reactions: Record<Element, Reaction> = {
  fire: { burn: 0.75, ember: 1, frost: -1, wet: -0.6, push: 0.35, stir: 0.4 },
  ice: { frost: 0.95, ember: -1, stir: 0.2 },
  bolt: { burn: 0.32, ember: 0.55, stir: 0.5, push: 0.3 },
  venom: { wet: 0.75, ember: -0.5 },
  gravity: { push: -1.1, stir: 1 },
  light: { burn: 0.2, ember: 0.35, frost: -0.5 },
  wind: { push: 1.3, stir: 1, ember: -0.3 },
}
/** Share of a mark that is still there after one second. */
export const memory = { burn: 0.985, frost: 0.9, wet: 0.95, ember: 0.35, push: 0.16, press: 0.6, stir: 0.2 }
/** Laser and blast cues dig deeper than a thrown bolt. */
const force: Partial<Record<Cue['kind'], number>> = { beam: 0.8, burst: 1, pulse: 0.5, fall: 1.5, hit: 0.35, clash: 0.7, link: 0.2 }
const unit = 1 / 40
const cell = (x: number, z: number) => [
  ((x + plot.width / 2) / plot.width) * plot.columns - 0.5,
  ((z + plot.depth / 2) / plot.depth) * plot.rows - 0.5,
]
type Spot = { x: number; z: number; radius: number }

function around(at: Spot, visit: (i: number, weight: number, dx: number, dz: number) => void) {
  const [cx, cz] = cell(at.x, at.z)
  const rx = (at.radius / plot.width) * plot.columns
  const rz = (at.radius / plot.depth) * plot.rows
  for (let r = Math.max(0, Math.ceil(cz - rz)); r <= Math.min(plot.rows - 1, cz + rz); r++)
    for (let c = Math.max(0, Math.ceil(cx - rx)); c <= Math.min(plot.columns - 1, cx + rx); c++) {
      const u = (c - cx) / rx, v = (r - cz) / rz
      const d = Math.hypot(u, v)
      if (d < 1) visit((r * plot.columns + c) * 4, (1 - d * d) ** 1.5, d ? u / d : 0, d ? v / d : 0)
    }
}
const hold = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const steer = (x: number) => (x < -1 ? -1 : x > 1 ? 1 : x)

export function leave(t: Trace, r: Reaction, at: Spot, strength: number, surface: Habitat['surface']) {
  const { marks, bend } = t
  around(at, (i, w, dx, dz) => {
    const k = w * strength
    // Uneven edges: neighbouring cells take a mark differently.
    const rough = 0.72 + 0.56 * Math.abs(Math.sin(i * 12.9898))
    if (r.burn) marks[i] = hold(marks[i] + r.burn * k * rough * surface.burn * (1 - marks[i + 2] * 0.7))
    if (r.frost) marks[i + 1] = hold(marks[i + 1] + r.frost * k * rough * surface.frost)
    if (r.wet) marks[i + 2] = hold(marks[i + 2] + r.wet * k * surface.wet)
    if (r.ember) marks[i + 3] = hold(marks[i + 3] + r.ember * k * rough * surface.burn)
    if (r.push) {
      bend[i] = steer(bend[i] + dx * r.push * k)
      bend[i + 1] = steer(bend[i + 1] + dz * r.push * k)
    }
    if (r.stir) bend[i + 3] = hold(bend[i + 3] + r.stir * k)
  })
  t.version++
}
export function react(t: Trace, cue: Cue, surface: Habitat['surface']) {
  const power = force[cue.kind]
  if (!power || cue.ward) return
  const r = reactions[cue.element]
  const to = { x: cue.to.x * unit, z: cue.to.z * unit }
  if (cue.kind === 'beam') {
    // A laser draws one continuous line on the ground below it.
    const a = { x: cue.from.x * unit, z: cue.from.z * unit }
    const length = Math.hypot(to.x - a.x, to.z - a.z)
    const count = Math.max(1, Math.ceil(length / 0.24))
    for (let i = Math.ceil(count * 0.1); i <= count; i++) {
      const k = i / count
      leave(t, r, { x: a.x + (to.x - a.x) * k, z: a.z + (to.z - a.z) * k, radius: 0.42 }, power * (0.35 + 0.4 * k), surface)
    }
    return
  }
  const wide = cue.kind === 'burst' || cue.kind === 'pulse' ? Math.max(0.6, cue.amount * unit) : cue.kind === 'fall' ? 2 : 0.75
  leave(t, r, { ...to, radius: wide }, power, surface)
  // Every heavy impact also flattens plants outward, whatever its element.
  if (cue.kind === 'burst' || cue.kind === 'fall')
    leave(t, { push: 1, stir: 0.8 }, { ...to, radius: wide * 1.5 }, power * 0.6, surface)
}
/** Low flying energy parts the grass sideways as it passes. */
export function wake(t: Trace, m: Missile, surface: Habitat['surface']) {
  if (m.y > 62) return
  const part = m.cast.node.elements[0] === 'gravity' ? -0.6 : 0.5
  leave(t, { push: part, stir: 0.12 }, { x: m.x * unit, z: m.z * unit, radius: 0.55 }, 0.3, surface)
}
export function tread(t: Trace, x: number, z: number, size: number, surface: Habitat['surface']) {
  around({ x, z, radius: 0.34 * size }, (i, w) => {
    t.bend[i + 2] = hold(t.bend[i + 2] + w * 0.55 * surface.press)
  })
  t.version++
}
export function settle(t: Trace, seconds: number) {
  const { marks, bend } = t
  const [burn, frost, wet, ember] = [memory.burn, memory.frost, memory.wet, memory.ember].map((k) => k ** seconds)
  const [push, press, stir] = [memory.push, memory.press, memory.stir].map((k) => k ** seconds)
  for (let i = 0; i < marks.length; i += 4) {
    marks[i] *= burn
    marks[i + 1] *= frost
    marks[i + 2] *= wet
    marks[i + 3] *= ember
    bend[i] *= push
    bend[i + 1] *= push
    bend[i + 2] *= press
    bend[i + 3] *= stir
  }
  t.version++
}
export function sample(t: Trace, x: number, z: number) {
  const [c, r] = cell(x, z).map(Math.round)
  if (c < 0 || r < 0 || c >= plot.columns || r >= plot.rows) return
  const i = (r * plot.columns + c) * 4
  return {
    burn: t.marks[i], frost: t.marks[i + 1], wet: t.marks[i + 2], ember: t.marks[i + 3],
    push: [t.bend[i], t.bend[i + 1]] as const, press: t.bend[i + 2], stir: t.bend[i + 3],
  }
}
