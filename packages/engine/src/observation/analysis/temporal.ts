import { interpolate, valid, type Observation } from '../index.js'
import { spectrum } from '../math/index.js'
import { reject } from './source.js'

/** One explicit, constant-rate segment of the map from producer ticks to seconds. */
export type Clock = Readonly<{
  scope: string
  generation: number
  producerClock: string
  frameOfReference: string
  originRevision: number
  hz: number
  first: number
  end: number
  startSeconds: number
  committedThrough: number
}>
export type Track = Readonly<{
  clock: Clock
  field: string
  unit: string
  samples: readonly Observation[]
  continuous: boolean
}>
function seconds(c: Clock, tick: number) {
  if (
    ![c.first, c.end, c.committedThrough, tick].every(Number.isSafeInteger) ||
    c.hz <= 0 ||
    !Number.isFinite(c.hz) ||
    !Number.isFinite(c.startSeconds) ||
    tick < c.first ||
    tick >= c.end
  )
    reject('clock')
  return c.startSeconds + (tick - c.first) / c.hz
}
function read(t: Track) {
  const c = t.clock
  let previous = -1
  return t.samples
    .map((o) => {
      if (!valid(o) || !o.permittedFields.includes(t.field)) reject('authority')
      if (
        o.scope !== c.scope ||
        o.generation !== c.generation ||
        o.producerClock !== c.producerClock ||
        o.frameOfReference !== c.frameOfReference ||
        o.originRevision !== c.originRevision
      )
        reject('clock')
      if (o.at <= previous || o.quality !== 'exact') reject('timeOrder')
      previous = o.at
      const value = o.values[t.field]
      if (typeof value !== 'number' || !Number.isFinite(value)) reject('timeValue')
      return { at: seconds(c, o.at), value, o }
    })
    .filter((s) => s.o.at <= c.committedThrough)
}
/** Do not extrapolate, sample pending ticks or interpolate across a discontinuity. */
export function at(t: Track, time: number) {
  if (!Number.isFinite(time)) reject('clock')
  const c = t.clock
  const samples = read(t)
  const index = samples.findIndex((s) => s.at >= time)
  const right = samples[index],
    left = samples[index - 1]
  if (right?.at === time)
    return {
      state: 'ok' as const,
      tick: right.o.at,
      time,
      value: right.value,
      unit: t.unit,
      quality: 'exact' as const,
    }
  if (!left || !right) return { state: 'unavailable' as const, time }
  const tick = left.o.at + (time - left.at) * c.hz
  const result = interpolate(left.o, right.o, t.field, tick, t.continuous)
  if (!result.ok) return { state: 'unavailable' as const, time }
  return {
    state: 'ok' as const,
    tick,
    time,
    value: result.value,
    unit: t.unit,
    quality: 'interpolated' as const,
  }
}
export function change(t: Track, from: number, to: number) {
  if (!(from < to)) reject('clock')
  const a = at(t, from),
    b = at(t, to)
  if (a.state !== 'ok' || b.state !== 'ok') return { state: 'unavailable' as const }
  return { state: 'ok' as const, value: (b.value - a.value) / (to - from), unit: t.unit + '/s' }
}
export function power(t: Track) {
  const rows = read(t)
  const stride = rows.length > 1 ? rows[1].o.at - rows[0].o.at : 0
  if (!stride || rows.some((s, i) => s.o.at !== rows[0].o.at + i * stride)) reject('irregularSampling')
  return spectrum({
    width: rows.length,
    height: 1,
    spacing: [stride / t.clock.hz, 1],
    values: rows.map((s) => s.value),
  })
}
/** Times on both sides of the interface use the mapped clock, in seconds. */
export function events(
  c: Clock,
  items: readonly { id: string; tick: number }[],
  window: readonly [number, number],
) {
  const [from, to] = window
  if (!(from < to) || ![from, to].every(Number.isFinite)) reject('clock')
  const ids = new Map<string, number>()
  for (const e of items) {
    seconds(c, e.tick)
    if (e.tick > c.committedThrough) continue
    if (!e.id || (ids.has(e.id) && ids.get(e.id) !== e.tick)) reject('eventIdentity')
    ids.set(e.id, e.tick)
  }
  const count = Array.from(ids.values()).filter((t) => {
    const x = seconds(c, t)
    return from <= x && x < to
  }).length
  const end = c.startSeconds + (Math.min(c.committedThrough + 1, c.end) - c.first) / c.hz
  const exposure = Math.max(0, Math.min(to, end) - Math.max(from, c.startSeconds))
  return { count, exposure, missing: Math.max(0, to - from - exposure) }
}
export function trajectories<T extends { id: string; generation: number; time: number }>(
  points: readonly T[],
) {
  const paths = new Map<string, T[]>()
  for (const p of points) {
    if (!p.id || !Number.isSafeInteger(p.generation) || p.generation < 0 || !Number.isFinite(p.time))
      reject('trajectory')
    const key = JSON.stringify([p.id, p.generation])
    const path = paths.get(key) ?? []
    if (path.length && p.time <= path[path.length - 1].time) reject('timeOrder')
    path.push(p)
    paths.set(key, path)
  }
  return Array.from(paths.values())
}
