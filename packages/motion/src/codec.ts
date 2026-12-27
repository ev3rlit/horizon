import { curve, type Curve } from 'everlight-engine/curves'
import type { MotionClip } from './index.js'

export type ClipCodec = 'linear-f64' | 'linear-f32' | 'tracks-f64' | 'tracks-f32'
export type ClipLoss = Readonly<{
  channels: Readonly<Record<string, { unit: string; maximum: number; at: number; contact: number }>>
  maximum: number
  contact: number
}>
function valid(x: unknown): asserts x {
  if (!x) throw RangeError('motion.codec')
}
/** A portable tuple stream. Timing stays binary64 even when values are rounded to binary32. */
export function encode(c: MotionClip, codec: ClipCodec) {
  const mixed = codec === 'tracks-f64' || codec === 'tracks-f32'
  valid(mixed || codec === 'linear-f64' || codec === 'linear-f32')
  const rows = Object.entries(c.channels).map(([name, k]) => {
    valid(mixed || k.mode === 'linear')
    const values = k.keys.map(({ x, y, locked, inSlope, outSlope }) => {
      const quantize = (n: number) => {
        const q = codec.endsWith('f32') ? Math.fround(n) : n
        valid(Number.isFinite(q))
        if (locked && q !== n) throw RangeError('motion.locked')
        return q
      }
      const key = [x, quantize(y), !!locked]
      return mixed
        ? [
            ...key,
            inSlope === undefined ? null : quantize(inSlope),
            outSlope === undefined ? null : quantize(outSlope),
          ]
        : key
    })
    return mixed ? [name, k.unit, values, k.mode] : [name, k.unit, values]
  })
  return new TextEncoder().encode(
    JSON.stringify([
      mixed ? 'motion.clip/2' : 'motion.clip/1',
      codec,
      c.duration,
      rows,
      c.markers.map((m) => [m.id, m.at]),
    ]),
  )
}
/** Restore validated versioned tracks without accepting unknown codecs or duplicate channels. */
export function decode(blob: Uint8Array) {
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(blob))
  } catch {
    throw RangeError('motion.codec')
  }
  valid(Array.isArray(data) && data.length === 5)
  const [id, codec, duration, tracks, marks] = data
  const mixed = id === 'motion.clip/2'
  valid(
    (mixed
      ? codec === 'tracks-f32' || codec === 'tracks-f64'
      : id === 'motion.clip/1' && (codec === 'linear-f32' || codec === 'linear-f64')) &&
      typeof duration === 'number' &&
      Array.isArray(tracks) &&
      Array.isArray(marks),
  )
  const channels = new Map<string, Curve>()
  for (const row of tracks) {
    valid(Array.isArray(row) && row.length === (mixed ? 4 : 3))
    const [name, unit, keys, mode = 'linear'] = row
    valid(['linear', 'step', 'hermite'].includes(mode))
    valid(
      typeof name === 'string' && typeof unit === 'string' && !channels.has(name) && Array.isArray(keys),
    )
    channels.set(
      name,
      curve.keyframes(
        keys.map((key) => {
          valid(Array.isArray(key) && key.length === (mixed ? 5 : 3) && typeof key[2] === 'boolean')
          const [x, y, locked, inSlope = null, outSlope = null] = key
          for (const n of [y, inSlope, outSlope])
            valid(n === null || (Number.isFinite(n) && (!codec.endsWith('f32') || Math.fround(n) === n)))
          return {
            x,
            y,
            ...(locked ? { locked: true } : {}),
            ...(inSlope === null ? {} : { inSlope }),
            ...(outSlope === null ? {} : { outSlope }),
          }
        }),
        's',
        unit,
        mode,
      ),
    )
  }
  const markers = marks.map((m) => {
    valid(Array.isArray(m) && m.length === 2 && typeof m[0] === 'string')
    return { id: m[0], at: m[1] }
  })
  return { duration, channels: Object.fromEntries(channels), markers }
}
// Two cubic tracks have a quadratic error derivative on every
// joint interval. Include both limits of steps and every interior extremum.
function compare(a: Curve, b: Curve, c: MotionClip) {
  const cuts = [...new Set([0, c.duration, ...a.keys.map((k) => k.x), ...b.keys.map((k) => k.x)])].sort(
    (x, y) => x - y,
  )
  let maximum = 0,
    at = 0,
    contact = 0
  const error = (x: number) => Math.abs(curve.sample(a, x) - curve.sample(b, x))
  function observe(x: number, e = error(x)) {
    valid(Number.isFinite(e))
    if (e > maximum) {
      maximum = e
      at = x
    }
  }
  for (const m of c.markers) contact = Math.max(contact, error(m.at))
  for (const [i, l] of cuts.entries()) {
    observe(l)
    if (i === cuts.length - 1) break
    const r = cuts[i + 1],
      w = r - l
    if (a.mode === 'step' || b.mode === 'step')
      observe(
        r,
        Math.abs(
          curve.sample(a, a.mode === 'step' ? l : r) - curve.sample(b, b.mode === 'step' ? l : r),
        ),
      )
    if (a.mode !== 'hermite' && b.mode !== 'hermite') continue
    const derivative = (t: number) => curve.derivative(a, l + w * t) - curve.derivative(b, l + w * t)
    const left = derivative(0.25),
      mid = derivative(0.5),
      right = derivative(0.75)
    const A = 8 * (left + right - 2 * mid),
      B = 2 * (right - left),
      D = B * B - 4 * A * mid
    valid([A, B, D].every(Number.isFinite))
    if (D < 0) continue
    const q = -0.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(D))
    const roots = A === 0 ? (B === 0 ? [] : [-mid / B]) : q === 0 ? [0] : [q / A, mid / q]
    for (const u of roots) if (Math.abs(u) < 0.5) observe(l + w * (u + 0.5))
  }
  valid(Number.isFinite(contact))
  return Object.freeze({ unit: a.unit, maximum, at, contact })
}
/** Bound scalar error at discontinuities, markers and interior critical points. */
export function measureLoss(source: MotionClip, out: MotionClip): ClipLoss {
  let maximum = 0,
    contact = 0
  const channels = Object.fromEntries(
    Object.entries(source.channels).map(([name, input]) => {
      const loss = compare(input, out.channels[name], source)
      maximum = Math.max(maximum, loss.maximum)
      contact = Math.max(contact, loss.contact)
      return [name, loss]
    }),
  )
  return Object.freeze({ maximum, contact, channels: Object.freeze(channels) })
}
