import { tick, compare, add, sub, mul, divide, publish, type GridPoint } from './grid.js'
import { curve } from '../curves/index.js'
import { snapshot } from '../cinematic/data.js'
import { fail, ok, type Failure, type Result } from '../cinematic/result.js'
import { isUnit, slerp, type Quat } from '../camera/space.js'
import { validRate, type Rate } from './clock.js'
import {
  type Clip,
  type Key,
  type Lane,
  type Marker,
  type Placement,
  type Sequence,
  type Value,
  type Warp,
} from './declaration.js'

type Output = Readonly<Record<string, Value>>
type Path = readonly (string | number)[]
type Reader = (at: number, endpoint?: boolean, grid?: GridPoint) => Result<Value>
type Readout = (at: number, endpoint?: boolean, port?: string, grid?: GridPoint) => Result<Output>
type EventRow = Readonly<{
  at: number
  grid?: GridPoint
  marker: Marker
  revision: number
  path: readonly string[]
  branch: readonly string[]
  iterations: readonly number[]
  direction: number
  visit: readonly number[]
  order: readonly number[]
  entry: boolean
}>
export type SequencePlan = Readonly<{ source: Sequence; read: Readout; events: readonly EventRow[] }>
// A malformed declaration and a cycle are both refused by snapshot. Inspect only data
// descriptors when diagnosing the latter so accessors cannot run during compilation.
function cyclePath(root: unknown): Path | undefined {
  const ancestors = new Set<object>()
  const complete = new Set<object>()
  function visit(node: unknown, path: Path): Path | undefined {
    if (!node || typeof node !== 'object' || complete.has(node) || path.length > 128) return
    if (ancestors.has(node)) return path
    ancestors.add(node)
    for (const name of Object.keys(node)) {
      const entry = Object.getOwnPropertyDescriptor(node, name)
      if (entry && 'value' in entry) {
        const found = visit(entry.value, [...path, Array.isArray(node) ? Number(name) : name])
        if (found) return found
      }
    }
    ancestors.delete(node)
    complete.add(node)
  }
  return visit(root, [])
}
const name = (s: unknown) => typeof s === 'string' && s.length > 0
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
const valueType = (v: Value, kind: Lane['type']) =>
  kind === 'event'
    ? true
    : kind === 'rotation'
      ? isUnit(v)
      : kind === 'caption'
        ? typeof v === 'string'
        : kind === 'boolean'
          ? typeof v === 'boolean'
          : kind === 'integer'
            ? Number.isSafeInteger(v)
            : Number.isFinite(v)
const span = (p: Placement) => p.window ?? p.parent

function scalarSegment(a: Key, b: Key, rate: Rate, unit: string) {
  const ticksPerSecond = rate[0] / rate[1]
  const polynomial = curve.keyframes(
    [
      { x: a.at, y: a.value as number, outSlope: (a.outSlope ?? 0) / ticksPerSecond },
      { x: b.at, y: b.value as number, inSlope: (b.inSlope ?? 0) / ticksPerSecond },
    ],
    'tick',
    unit,
    a.mode ?? 'linear',
  )
  return (t: number) => curve.sample(polynomial, t)
}

function compileKeys(source: Clip, lane: Lane, rate: Rate, path: Path): Result<Reader> {
  const { keys, markers } = source
  if (!Array.isArray(keys) || !Array.isArray(markers) || (!keys.length && lane.type !== 'event'))
    return fail('missing', [...path, 'keys'])
  const seen = new Set<string>()
  const segments: ((at: number) => Value)[] = []
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i] as Key,
      b = keys[i + 1] as Key | undefined
    if (
      !(a.at >= 0 && a.at <= source.length) ||
      !Number.isFinite(a.at) ||
      (b && b.at <= a.at) ||
      !valueType(a.value, lane.type) ||
      ![a.inSlope ?? 0, a.outSlope ?? 0].every(Number.isFinite) ||
      !['linear', 'step', 'hermite'].includes(a.mode ?? 'linear')
    )
      return fail('key', [...path, 'keys', i])
    if (a.id !== undefined) {
      if (!name(a.id) || seen.has(a.id)) return fail('duplicate', [...path, 'keys', i, 'id'])
      seen.add(a.id)
    }
    if (b && a.mode !== 'step' && lane.type === 'rotation')
      segments.push((t) => slerp(a.value as Quat, b.value as Quat, (t - a.at) / (b.at - a.at)))
    else if (b && a.mode !== 'step' && ['scalar', 'audio'].includes(lane.type))
      segments.push(scalarSegment(a, b, rate, lane.unit))
    else segments.push(() => a.value)
  }
  seen.clear()
  for (const [i, m] of markers.entries()) {
    if (
      !name(m.id) ||
      !Number.isFinite(m.at) ||
      m.at < 0 ||
      m.at > source.length ||
      !['mark', 'action', 'annotation', 'audio', 'state'].includes(m.kind ?? 'mark')
    )
      return fail('marker', [...path, 'markers', i])
    if (seen.has(m.id)) return fail('duplicate', [...path, 'markers', i, 'id'])
    seen.add(m.id)
  }
  return ok((at: number, _endpoint?: boolean, grid?: GridPoint) => {
    if (!keys.length) return ok(false)
    if (relative(at, grid, keys[0].at) <= 0) return ok(keys[0].value)
    let first = 0,
      last = keys.length
    while (first + 1 < last) {
      const middle = (first + last) >> 1
      if (relative(at, grid, keys[middle].at) >= 0) first = middle
      else last = middle
    }
    const value = segments[first](at)
    return typeof value === 'number' && !Number.isFinite(value) ? fail('range', path) : ok(value)
  })
}

function traversal(p: Placement): Warp {
  const n = (p.parent[1] - p.parent[0]) / p.repeat
  return (
    p.warp ?? [
      [0, 0],
      [n, n],
    ]
  )
}

// A decimal approximation may fall on the opposite side of a key or seam.
// Use the same rational edit grid as the inverse marker index for both queries.
function relative(at: number, grid: GridPoint | undefined, boundary: number) {
  return grid ? compare(tick(at, grid), tick(boundary)) : at - boundary
}
function localTime(p: Placement, warp: Warp, rate: Rate, t: number, endpoint = false, grid?: GridPoint) {
  if (
    !grid &&
    !p.warp &&
    p.repeat === 1 &&
    p.sourceIn === 0 &&
    Number.isSafeInteger(t) &&
    Number.isSafeInteger(p.parent[0])
  )
    return { at: t - p.parent[0] }
  const cycle = tick(warp[warp.length - 1][0])
  const offset = sub(tick(t, grid), tick(p.parent[0]))
  const [n, d] = divide(offset, cycle)
  const remainder = sub(offset, mul([n / d, 1n], cycle))
  const x =
    relative(t, grid, p.parent[1]) === 0 || (endpoint && !remainder[0] && n > 0n) ? cycle : remainder
  for (let i = 1; i < warp.length; i++) {
    const [a, b] = warp[i - 1].map((v) => tick(v))
    const [u, v] = warp[i].map((v) => tick(v))
    if (compare(x, u) <= 0) {
      const delta = divide(mul(sub(x, a), sub(v, b)), sub(u, a))
      return publish(add(add(tick(p.sourceIn), b), delta), rate)
    }
  }
}

// Map each source marker back through every monotone span. Holds never create a second crossing.
function placeEvents(
  out: EventRow[],
  lane: Lane,
  p: Placement,
  warp: Warp,
  markers: readonly EventRow[],
  rate: Rate,
  path: Path,
): Failure | undefined {
  if (!markers.length) return
  if (p.repeat * warp.length * markers.length > 4_000_000) return fail('budget', path)
  const [lower, upper] = span(p)
  const a = tick(lower),
    b = tick(upper),
    start = tick(p.parent[0]),
    sourceIn = tick(p.sourceIn)
  const cycle = tick(warp[warp.length - 1][0])
  const mapped = markers.map((row) => ({ row, at: sub(tick(row.at, row.grid), sourceIn) }))
  for (let n = 0; n < p.repeat; n++) {
    const base = add(start, mul(tick(n), cycle))
    if (compare(base, b) > 0 || compare(add(base, cycle), a) < 0) continue
    for (let i = 1; i < warp.length; i++) {
      const [x, u] = warp[i - 1].map((v) => tick(v)),
        [y, v] = warp[i].map((v) => tick(v))
      const direction = compare(v, u)
      for (const { row, at } of mapped) {
        const from = compare(at, u),
          to = compare(at, v)
        const entry = i === 1 && from === 0
        if (!entry && !(direction > 0 ? from > 0 && to <= 0 : from < 0 && to >= 0)) continue
        const local = entry ? x : add(x, divide(mul(sub(y, x), sub(at, u)), sub(v, u)))
        const parent = add(base, local)
        const seam = compare(parent, a)
        if (seam < 0 || compare(parent, b) > 0 || (seam === 0 && lower !== p.parent[0])) continue
        if (out.length >= 1_000_000) return fail('budget', path)
        const position = publish(parent, rate)
        if (!position) return fail('warp', [...path, 'warp', i])
        out.push({
          ...position,
          revision: row.revision,
          marker: row.marker,
          path: [lane.id, p.originId ?? p.id, ...row.path],
          branch: p.branch ? [p.branch, ...row.branch] : row.branch,
          iterations: [n, ...row.iterations],
          direction: (direction < 0 ? -1 : 1) * row.direction,
          visit: [i - 1, ...row.visit],
          order: [p.order, ...row.order],
          entry: entry || row.entry,
        })
      }
    }
  }
}

type Indexed = { p: Placement; read: Reader }
function indexedLane(lane: Lane, sources: Indexed[], path: Path): Reader {
  // Binary-search the last possible start and skip all closed prefixes. Ordinary
  // sequential edits then visit a single placement regardless of timeline length.
  const starts = sources.sort((a, b) => span(a.p)[0] - span(b.p)[0])
  let latest = -Infinity
  const endMax = starts.map(({ p }) => (latest = Math.max(latest, span(p)[1])))
  const ends = starts
    .filter(({ p }) => lane.mix === 'exclusive' || p.weight > 0)
    .map(({ p }) => span(p)[1])
    .sort((a, b) => a - b)
  const gap = (at: number, grid?: GridPoint): Result<Value> => {
    const fallback = lane.gap
    if (typeof fallback === 'object' && !Array.isArray(fallback)) {
      if ('error' in fallback) return fail('gap', path, { at })
      if ('hold' in fallback) {
        let low = 0,
          high = ends.length
        while (low < high) {
          const i = (low + high) >> 1
          if (relative(at, grid, ends[i]) >= 0) low = i + 1
          else high = i
        }
        return low === 0 ? ok(fallback.hold) : read(ends[low - 1], true)
      }
    }
    return ok(fallback as Value)
  }
  const read: Reader = (at, endpoint = false, grid) => {
    let low = 0,
      high = starts.length
    while (low < high) {
      const i = (low + high) >> 1
      const start = span(starts[i].p)[0]
      const side = relative(at, grid, start)
      if (endpoint ? side > 0 : side >= 0) low = i + 1
      else high = i
    }
    const active: Indexed[] = []
    for (let i = low - 1; i >= 0 && relative(at, grid, endMax[i]) <= 0; i--) {
      const item = starts[i],
        end = span(item.p)[1]
      const side = relative(at, grid, end)
      if (endpoint ? side <= 0 : side < 0) active.push(item)
    }
    if (!active.length) return gap(at, grid)
    active.sort((a, b) => b.p.order - a.p.order || (a.p.id < b.p.id ? -1 : 1))
    if (lane.mix === 'exclusive') return active[0].read(at, endpoint, grid)
    let sum = 0,
      weight = 0
    for (const item of active) {
      if (item.p.weight === 0) continue
      const sample = item.read(at, endpoint, grid)
      if (!sample.ok) return sample
      sum += item.p.weight * (sample.value as number)
      weight += item.p.weight
    }
    if (weight === 0) return gap(at, grid)
    if (!Number.isFinite(sum) || !Number.isFinite(weight)) return fail('range', path)
    const value = lane.mix === 'weighted' ? sum / weight : sum + (lane.gap as number)
    return Number.isFinite(value) ? ok(value) : fail('range', path)
  }
  return read
}

function build(source: Sequence, path: Path): Result<SequencePlan> {
  if (
    source.kind !== 'sequence' ||
    !name(source.id) ||
    !natural(source.revision) ||
    !natural(source.length) ||
    source.length === 0 ||
    !validRate(source.rate) ||
    !Array.isArray(source.lanes)
  )
    return fail('schema', path)
  const events: EventRow[] = []
  const lanes: Readonly<{ lane: Lane; read: Reader }>[] = []
  const ids = new Set<string>(),
    ports = new Set<string>()
  for (let li = 0; li < source.lanes.length; li++) {
    const lane: Lane = source.lanes[li]
    const lp = [...path, 'lanes', li]
    if (
      !name(lane.id) ||
      !name(lane.port) ||
      !name(lane.unit) ||
      !['scalar', 'rotation', 'caption', 'boolean', 'audio', 'integer', 'event'].includes(lane.type) ||
      !['weighted', 'add', 'exclusive'].includes(lane.mix) ||
      !Array.isArray(lane.placements)
    )
      return fail('schema', lp)
    if (ids.has(lane.id) || ports.has(lane.port)) return fail('duplicate', lp)
    if (lane.mix !== 'exclusive' && !['scalar', 'audio'].includes(lane.type)) return fail('type', lp)
    if (lane.mix === 'add' && !Number.isFinite(lane.gap)) return fail('type', lp)
    const gap = lane.gap
    if (
      gap === undefined ||
      gap === null ||
      (!(typeof gap === 'object' && 'error' in gap && gap.error) &&
        !valueType(typeof gap === 'object' && 'hold' in gap ? gap.hold : (gap as Value), lane.type))
    )
      return fail('type', [...lp, 'gap'])
    ids.add(lane.id)
    ports.add(lane.port)
    const indexed: Indexed[] = []
    const used = new Set<string>()
    for (let pi = 0; pi < lane.placements.length; pi++) {
      const p: Placement = lane.placements[pi],
        pp = [...lp, 'placements', pi]
      if (used.has(p.id)) return fail('duplicate', [...pp, 'id'])
      if (
        !name(p.id) ||
        (p.branch !== undefined && !name(p.branch)) ||
        (p.originId !== undefined && !name(p.originId)) ||
        !Number.isSafeInteger(p.order) ||
        !Number.isFinite(p.weight) ||
        p.weight < 0 ||
        !natural(p.repeat) ||
        p.repeat === 0 ||
        !name(p.source.id) ||
        !natural(p.source.revision) ||
        !(p.source.length > 0 && Number.isFinite(p.source.length)) ||
        !Number.isFinite(p.sourceIn)
      )
        return fail('schema', pp)
      used.add(p.id)
      const [a, b] = span(p)
      if (
        !Array.isArray(p.parent) ||
        p.parent.length !== 2 ||
        (p.window !== undefined && (!Array.isArray(p.window) || p.window.length !== 2)) ||
        ![a, b, ...p.parent].every(Number.isFinite) ||
        a < 0 ||
        a >= b ||
        a < p.parent[0] ||
        b > p.parent[1] ||
        b > source.length
      )
        return fail('range', [...pp, 'parent'])
      if (
        lane.mix === 'exclusive' &&
        lane.type !== 'event' &&
        indexed.some(({ p: q }) => q.order === p.order && span(q)[1] > a && span(q)[0] < b)
      )
        return fail('writer', pp)
      const warp = traversal(p)
      if (
        !Array.isArray(warp) ||
        warp.length < 2 ||
        warp[0][0] !== 0 ||
        Math.abs(warp[warp.length - 1][0] * p.repeat - (p.parent[1] - p.parent[0])) > 1e-9 ||
        warp.some(
          ([x, y], i) =>
            !Number.isFinite(x) ||
            !Number.isFinite(y) ||
            (i > 0 && x <= warp[i - 1][0]) ||
            p.sourceIn + y < 0 ||
            p.sourceIn + y > p.source.length,
        )
      )
        return fail('warp', [...pp, 'warp'])
      let reader: Reader, rows: readonly EventRow[]
      if (p.source.kind === 'clip') {
        const key = compileKeys(p.source, lane, source.rate, [...pp, 'source'])
        if (!key.ok) return key
        reader = key.value
        rows = p.source.markers.map((marker) => ({
          marker,
          revision: p.source.revision,
          at: marker.at,
          path: [],
          branch: [],
          iterations: [],
          visit: [],
          order: [],
          direction: 1,
          entry: false,
        }))
      } else {
        const nested = build(p.source, [...pp, 'source'])
        if (!nested.ok) return nested
        const port = p.binding ?? lane.port
        const child = p.source.lanes.find((l) => l.port === port)
        if (!child || child.type !== lane.type || child.unit !== lane.unit)
          return fail('unit', [...pp, 'binding'])
        if (
          !p.warp &&
          BigInt(source.rate[0]) * BigInt(p.source.rate[1]) !==
            BigInt(source.rate[1]) * BigInt(p.source.rate[0])
        )
          return fail('clock', [...pp, 'warp'])
        rows = nested.value.events.filter((r) => r.path[0] === child.id)
        reader = (t, _endpoint, grid) => {
          const output = nested.value.read(
            t,
            relative(t, grid, nested.value.source.length) === 0,
            port,
            grid,
          )
          return output.ok ? ok(output.value[port]) : output
        }
      }
      const failure = placeEvents(events, lane, p, warp, rows, source.rate, pp)
      if (failure) return failure
      indexed.push({
        p,
        read: (t, endpoint, grid) => {
          const local = localTime(p, warp, source.rate, t, endpoint, grid)
          return local ? reader(local.at, endpoint, local.grid) : fail('warp', pp)
        },
      })
    }
    lanes.push({ lane, read: indexedLane(lane, indexed, lp) })
  }
  const read: Readout = (t, endpoint = false, port, grid) => {
    if (!Number.isFinite(t) || t < 0 || t > source.length) return fail('range', ['at'])
    const result: Record<string, Value> = Object.create(null)
    for (const { lane, read } of lanes) {
      if (lane.type === 'event' || (port !== undefined && port !== lane.port)) continue
      const r = read(t, endpoint, grid)
      if (!r.ok) return r
      result[lane.port] = r.value
    }
    return ok(Object.freeze({ ...result }))
  }
  events.sort((a, b) => {
    if (a.at !== b.at) return a.at - b.at
    if (a.grid || b.grid) {
      const exact = compare(tick(a.at, a.grid), tick(b.at, b.grid))
      if (exact !== 0) return exact
    }
    if (a.entry !== b.entry) return Number(a.entry) - Number(b.entry)
    for (let i = 0; i < Math.max(a.order.length, b.order.length); i++) {
      const d = (a.order[i] ?? 0) - (b.order[i] ?? 0)
      if (d !== 0) return d
    }
    const left = JSON.stringify([a.path, a.marker.id]),
      right = JSON.stringify([b.path, b.marker.id])
    return left < right ? -1 : left > right ? 1 : 0
  })
  return ok(Object.freeze({ source, events: snapshot(events), read }))
}

/** Compile a sequence without opening a session or acquiring any effect capability. */
export function compile(source: Sequence): Result<SequencePlan> {
  try {
    return build(snapshot(source), [])
  } catch (e) {
    if (e instanceof TypeError && e.message === 'data') {
      const path = cyclePath(source)
      if (path) return fail('cycle', path)
    }
    return fail('schema', [])
  }
}
/** Validate a scene's independent track programs and enforce disjoint output ownership. */
export function compileTracks(input: readonly unknown[]): Result<readonly SequencePlan[]> {
  const plans: SequencePlan[] = [],
    owners = new Map<string, number>()
  for (let i = 0; i < input.length; i++) {
    const plan = compile(input[i] as Sequence)
    if (!plan.ok)
      return fail(plan.error.code, ['tracks', i, ...plan.error.path], plan.error.context, 'compile')
    for (const track of plan.value.source.lanes) {
      const previous = owners.get(track.port)
      if (previous !== undefined)
        return fail('writer', ['tracks', i, 'lanes'], { port: track.port, previous }, 'compile')
      owners.set(track.port, i)
    }
    plans.push(plan.value)
  }
  return ok(Object.freeze(plans))
}
/** Query values only. Marker collection is a separate operation. */
export function sample(plan: SequencePlan, tick: number): Result<Output> {
  return plan.read(tick)
}
/** Read the final pose without activating a following clip or delivering boundary markers. */
export function endPose(plan: SequencePlan): Result<Output> {
  return plan.read(plan.source.length, true)
}
