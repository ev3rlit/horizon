import { compile, curve, execute } from 'everlight-engine/operation'
import { EngineFault, issue, type Result } from 'everlight-engine/result'

export type Point = { x: number; y: number; z: number }
export type Section = Point & {
  s: number
  fx: number
  fz: number
  bank: number
  grade: number
  edge: string
}
export type Anchor = Point & { id: string; s: number }
type Span = { controls: Point[]; length: number; samples: Section[] }
export type Road = {
  sections: Section[]
  anchors: Anchor[]
  length: number
  laneM: number
  shoulderM: number
  spans: Span[]
  at(s: number): Section
  point(s: number, t: number): Point
}
export type Alignment = {
  anchors: { id: string; xyz: number[]; offsetM?: number }[]
  laneM: number
  shoulderM: number
  crown: number
  access: { at: string; to: number[]; widthM: number }
  culvertAt: string
  reserve: { from: string; towardXZ: number[]; halfAngleDeg: number }
}
export function fail(code: string, reason: string, id: string, path: string[] = []): never {
  throw new EngineFault(issue('pw.' + code, { phase: 'runtime', path, context: { reason, id } }))
}
export function read<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const shift = (p: Point, d: Point, k: number): Point => ({
  x: p.x + d.x * k,
  y: p.y + d.y * k,
  z: p.z + d.z * k,
})
const diff = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const horizontal = ({ x, z }: Point) => Math.hypot(x, z)
const norm = ({ x, y, z }: Point) => Math.hypot(x, y, z)
const avg = (a: Point, b: Point) => shift(a, diff(b, a), 0.5)
const vec = ({ x, y, z }: Point) => [x, y, z]
const point = ([x, y, z]: number[]): Point => ({ x, y, z })
export const clamp = (v: number, l: number, h: number) => Math.min(h, Math.max(l, v))
export const mix = (a: number, b: number, k: number) => a + (b - a) * k
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

// Velocity and acceleration of a cubic stay in the convex hulls of their controls.
// Bound the slope and signed curvature throughout each interval before tessellating it.
function measure(controls: Point[], id: string, side: boolean, width: number) {
  const [a, b, c, d] = controls
  const bez = curve.cubicBezier(vec(a), vec(b), vec(c), vec(d))
  const length = read(execute(read(compile(curve.length(bez))), {}))
  const samples: Section[] = []
  const seed = diff(d, a)
  let total = 0
  function append(p: Point, v: Point) {
    const n = horizontal(v)
    samples.push({ ...p, s: total, fx: v.x / n, fz: v.z / n, bank: 0, grade: v.y / n, edge: id })
    if (samples.length > 65536) fail('budget', 'section count', id)
  }
  function visit(a: Point, b: Point, c: Point, d: Point, depth: number) {
    const v = [diff(b, a), diff(c, b), diff(d, c)]
    const acc = [diff(v[1], v[0]), diff(v[2], v[1])]
    const chord = diff(d, a)
    const n = horizontal(chord)
    const lower = Math.min(...v.map((q) => (q.x * chord.x + q.z * chord.z) / n))
    const steep = Math.max(...v.map((q) => Math.abs(q.y)))
    let cross = 0
    for (const u of v) for (const r of acc) cross = Math.max(cross, Math.abs(u.x * r.z - u.z * r.x))
    const k = (2 * cross) / (3 * lower ** 3)
    const span = v.reduce((s, p) => s + norm(p), 0)
    const error = (3 * Math.max(...acc.map(norm))) / 4
    const valid =
      lower > 1e-10 &&
      steep <= lower * (side ? 0.1 : 0.08) &&
      k <= 1 / (side ? 12 : 50) &&
      k * width < 1 &&
      v.every((q) => q.x * seed.x + q.z * seed.z > 0)
    if (!valid || span > 1 || span * k > 0.0086 || error * (1 + k * width) > 0.00045) {
      if (depth >= 20) fail('alignment', 'unresolved grade, curvature or reversal', id, ['anchors'])
      const ab = avg(a, b),
        bc = avg(b, c),
        cd = avg(c, d),
        l = avg(ab, bc),
        r = avg(bc, cd),
        m = avg(l, r)
      visit(a, ab, l, m, depth + 1)
      visit(m, r, cd, d, depth + 1)
      return
    }
    if (!samples.length) append(a, v[0])
    total += (span + norm(chord)) / 2
    append(d, v[2])
  }
  visit(a, b, c, d, 0)
  for (const p of samples) p.s = (p.s / total) * length
  return { controls, length, samples }
}

export function profile(t: number, lane: number, crown: number) {
  const out = Math.max(0, Math.abs(t) - lane)
  return -crown * Math.min(lane, Math.abs(t)) - 0.2 * Math.min(0.1, out) - 0.04 * Math.max(0, out - 0.1)
}
export function sectionPoint(p: Section, t: number, h: number): Point {
  const cs = Math.cos(p.bank),
    sn = Math.sin(p.bank)
  const right = t * cs - h * sn,
    up = (t * sn + h * cs) / Math.hypot(1, p.grade)
  return {
    x: p.x - p.fz * right - p.fx * p.grade * up,
    y: p.y + up,
    z: p.z + p.fx * right - p.fz * p.grade * up,
  }
}
function road(
  spans: Span[],
  ids: string[],
  laneM: number,
  shoulderM: number,
  crown: number,
  access?: string,
): Road {
  const sections: Section[] = [],
    anchors: Anchor[] = []
  let length = 0
  for (const [i, span] of spans.entries()) {
    const { x, y, z } = span.samples[0]
    anchors.push({ id: ids[i], s: length, x, y, z })
    if (i) sections.pop()
    if (sections.length + span.samples.length > 65536) fail('budget', 'section count', ids[i])
    for (const p of span.samples) sections.push({ ...p, s: p.s + length, edge: ids[i] })
    length += span.length
  }
  const { x, y, z } = sections.at(-1)!
  anchors.push({ id: ids.at(-1)!, s: length, x, y, z })
  const junction = anchors.find((p) => p.id === access)?.s
  const last = sections.length - 1
  const turns = sections.map((_, i) => {
    const a = sections[Math.max(0, i - 1)],
      b = sections[Math.min(last, i + 1)]
    return (a.fz * b.fx - a.fx * b.fz) / (b.s - a.s)
  })
  for (let i = 0, start = 0; i <= last; i++) {
    const p = sections[i]
    let sum = 0,
      weight = 0
    while (p.s - sections[start].s > 12) start++
    for (let j = start; j <= last && sections[j].s - p.s <= 12; j++) {
      const w =
        (12 - Math.abs(p.s - sections[j].s)) *
        (sections[Math.min(j + 1, last)].s - sections[Math.max(j - 1, 0)].s)
      weight += w
      sum += w * turns[j]
    }
    const limit = Math.min(
      p.s,
      length - p.s,
      junction === undefined ? Infinity : Math.abs(p.s - junction),
    )
    p.bank = clamp((2 * sum) / weight, -0.04, 0.04) * smooth(0, 12, limit)
  }
  function at(s: number): Section {
    if (s <= 0) return sections[0]
    if (s >= length) return sections[last]
    let lo = 0,
      hi = last
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      if (sections[m].s <= s) lo = m
      else hi = m
    }
    const a = sections[lo],
      b = sections[hi],
      t = (s - a.s) / (b.s - a.s)
    const fx = mix(a.fx, b.fx, t),
      fz = mix(a.fz, b.fz, t),
      n = Math.hypot(fx, fz)
    return {
      s,
      x: mix(a.x, b.x, t),
      y: mix(a.y, b.y, t),
      z: mix(a.z, b.z, t),
      grade: mix(a.grade, b.grade, t),
      bank: mix(a.bank, b.bank, t),
      edge: a.edge,
      fx: fx / n,
      fz: fz / n,
    }
  }
  return {
    length,
    sections,
    spans,
    anchors,
    laneM,
    shoulderM,
    at,
    point: (s, t) => sectionPoint(at(s), t, profile(t, laneM, crown)),
  }
}

// Index the short measured chords once. V1 has no bridge constructor, so
// two distant stations occupying the same planar footprint are ambiguous
// for grading even if they differ in elevation.
function footprint(road: Road) {
  const entries = new Map<string, Section[]>()
  const width = road.laneM + road.shoulderM
  const cell = 2 * width + 1
  for (const p of road.sections) {
    const key = Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell)
    const row = entries.get(key) ?? []
    row.push(p)
    entries.set(key, row)
  }
  return (other: Road, junctionS?: number) => {
    const separation = width + other.laneM + other.shoulderM
    const radius = Math.ceil(separation / cell)
    for (const p of other.sections) {
      const ix = Math.floor(p.x / cell),
        iz = Math.floor(p.z / cell)
      for (let i = ix - radius; i <= ix + radius; i++)
        for (let j = iz - radius; j <= iz + radius; j++) {
          const row = entries.get(i + ',' + j)
          if (!row) continue
          for (const q of row) {
            if (road === other && p.s - q.s < separation * 2) continue
            if (
              junctionS !== undefined &&
              p.s < separation * 2 &&
              Math.abs(q.s - junctionS) < separation * 2
            )
              continue
            if ((p.x - q.x) ** 2 + (p.z - q.z) ** 2 < separation ** 2) {
              fail('alignment', 'overlapping unconnected surfaces', p.edge + ' / ' + q.edge, ['anchors'])
            }
          }
        }
    }
  }
}

export function mainRoad(args: Alignment, previous?: Road) {
  const { laneM, shoulderM, crown, anchors } = args
  const raw = anchors.map((a) => point(a.xyz))
  const p = raw.map((v, i) => {
    const delta = diff(raw[Math.min(i + 1, raw.length - 1)], raw[Math.max(0, i - 1)])
    const h = horizontal(delta)
    if (h < 0.001) fail('alignment', 'zero tangent', anchors[i].id)
    return shift(v, { x: -delta.z, y: 0, z: delta.x }, (anchors[i].offsetM ?? 0) / h)
  })
  const h = p.slice(1).map((b, i) => horizontal(diff(b, p[i])))
  if (h.some((x) => x < 0.001)) fail('alignment', 'coincident anchors', 'main')
  const d = p.map((_, i) =>
    shift(
      { x: 0, y: 0, z: 0 },
      diff(p[Math.min(i + 1, p.length - 1)], p[Math.max(0, i - 1)]),
      1 / ((h[i - 1] ?? 0) + (h[i] ?? 0)),
    ),
  )
  let total = 1
  const spans = h.map((m, i) => {
    const controls = [p[i], shift(p[i], d[i], m / 3), shift(p[i + 1], d[i + 1], -m / 3), p[i + 1]]
    const old = previous?.spans[i]
    const span =
      old &&
      laneM === previous?.laneM &&
      shoulderM === previous.shoulderM &&
      JSON.stringify(old.controls) === JSON.stringify(controls)
        ? old
        : measure(controls, anchors[i].id, false, laneM + shoulderM)
    total += span.samples.length - 1
    if (total > 65536) fail('budget', 'section count', anchors[i].id)
    return span
  })
  const main = road(
    spans,
    anchors.map((a) => a.id),
    laneM,
    shoulderM,
    crown,
    args.access.at,
  )
  footprint(main)(main)
  return main
}

export function accessRoad(main: Road, args: Alignment, original: (x: number, z: number) => number) {
  const { access, laneM, shoulderM, crown } = args
  const s = main.anchors.find((a) => a.id === access.at)?.s
  if (s === undefined) fail('alignment', 'unknown access anchor', access.at)
  const a = main.point(s, laneM),
    b = point(access.to),
    start = main.at(s)
  const v = { x: -start.fz, y: -crown, z: start.fx },
    u = { x: 1, y: 0, z: 0 }
  const length = horizontal(diff(b, a))
  const choices: { road: Road; cost: number; index: number }[] = []
  const rejected: string[] = []
  const check = footprint(main)
  for (const i of [4, 3, 2])
    for (const j of [4, 3, 2]) {
      try {
        const span = measure(
          [a, shift(a, v, length / i), shift(b, u, -length / j), b],
          'access',
          true,
          access.widthM / 2 + shoulderM,
        )
        const candidate = road([span], ['access', 'entry'], access.widthM / 2, shoulderM, crown)
        check(candidate, s)
        let cost = 0
        for (let k = 1; k < candidate.sections.length; k++) {
          const p = candidate.sections[k]
          cost +=
            Math.abs(p.y - original(p.x, p.z)) * access.widthM * (p.s - candidate.sections[k - 1].s)
        }
        choices.push({ road: candidate, cost, index: i * 10 + j })
      } catch (e) {
        if (!(e instanceof EngineFault) || e.data.code !== 'pw.alignment') throw e
        rejected.push(i + '/' + j)
      }
    }
  choices.sort((a, b) => a.cost - b.cost || a.road.length - b.road.length)
  if (!choices.length) fail('alignment', 'no feasible approach ' + rejected.join(','), access.at)
  const raw = choices[0].road
  const side: Road = {
    ...raw,
    point(station, t) {
      const p = raw.point(station, t)
      if (station < 8) {
        // Attach the entrance to exact main edge samples, then blend out
        // the tangent correction while preserving the designed centreline.
        const join = main.point(s - t, main.laneM),
          base = raw.point(0, t)
        p.x += (join.x - base.x) * (1 - station / 8)
        p.z += (join.z - base.z) * (1 - station / 8)
        p.y = mix(join.y, p.y, station / 8)
      }
      p.y = mix(b.y, p.y, smooth(0, 8, raw.length - station))
      return p
    },
  }
  return { side, junctionS: s }
}
