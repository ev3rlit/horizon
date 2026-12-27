import { time } from '../chrono/index.js'
import { snapshot, digest } from '../cinematic/data.js'
import { fail, ok, type Result } from '../cinematic/result.js'

export type Rate = readonly [number, number]
export const validRate = (r: Rate) =>
  Array.isArray(r) && r.length === 2 && r.every((v) => Number.isSafeInteger(v) && v > 0)

/** Convert an absolute integer boundary. Half ticks round toward positive infinity, never by accumulating frame widths. */
export function rescale(
  tick: number,
  from: Rate,
  to: Rate,
  rounding: 'nearest' | 'floor' = 'nearest',
): number {
  if (!Number.isSafeInteger(tick) || !validRate(from) || !validRate(to)) throw RangeError('cine.clock')
  const numerator = from[1] * to[0],
    denominator = from[0] * to[1]
  if (rounding === 'nearest' && Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator))
    return time.scale({ numerator, denominator }, 0, tick)
  const d = BigInt(from[0]) * BigInt(to[1])
  const x = BigInt(tick) * BigInt(from[1]) * BigInt(to[0]) + (rounding === 'nearest' ? d / 2n : 0n)
  const answer = Number(x / d - (x % d < 0n ? 1n : 0n))
  if (!Number.isSafeInteger(answer)) throw RangeError('cine.range')
  return answer
}

/** Read only closed producer ticks in live mode. A recorded right neighbour may interpolate pose but cannot advance events. */
export function observationAt(
  frame: number,
  from: Rate,
  to: Rate,
  committed: number,
  mode: 'live' | 'recorded' = 'live',
  origin: Rate = [0, 1],
): Result<{ through: number; left: number; right: number; fraction: number }> {
  if (
    !Number.isSafeInteger(origin[0]) ||
    !Number.isSafeInteger(origin[1]) ||
    origin[1] <= 0 ||
    !Number.isSafeInteger(committed) ||
    !Number.isSafeInteger(frame) ||
    !validRate(from) ||
    !validRate(to)
  )
    return fail('clock')
  try {
    const den = BigInt(from[0]) * BigInt(to[1]) * BigInt(origin[1])
    const numerator =
      (BigInt(frame) * BigInt(from[1]) * BigInt(origin[1]) + BigInt(origin[0]) * BigInt(from[0])) *
      BigInt(to[0])
    const tick = Number(numerator / den - (numerator % den < 0n ? 1n : 0n))
    if (!Number.isSafeInteger(tick)) return fail('range')
    const rem = numerator - BigInt(tick) * den
    const left = Math.min(committed, tick)
    if ((BigInt(tick) - BigInt(left)) * den + rem > den) return fail('stale', ['committed'])
    const right = mode === 'recorded' && rem > 0 && committed > tick ? tick + 1 : left
    if (mode === 'recorded' && tick !== left) return fail('future', ['committed'])
    return ok({ through: left, left, right, fraction: right === left ? 0 : Number(rem) / Number(den) })
  } catch {
    return fail('range')
  }
}

/** Read an ordered half-open section without firing a marker. */
export function sectionAt<S extends { span: readonly [number, number] }>(
  sections: readonly S[],
  frame: number,
): S | undefined {
  let low = 0,
    high = sections.length
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2)
    if (sections[mid].span[0] <= frame) low = mid + 1
    else high = mid
  }
  const part = sections[low - 1]
  return part && frame < part.span[1] ? part : undefined
}

export type ReplayStamp = Readonly<{
  planDigest: string
  take: string
  branch: string
  generation: number
  origin: number
  assets: string
  collision: string
  rigStateVersion: number
}>
export type Checkpoint<S> = Readonly<{ stamp: ReplayStamp; tick: number; state: S; hash: string }>
/** Seal a fixed-step state, including the caller's held inputs, cursor, receipts and deterministic seed. */
export function checkpoint<S>(stamp: ReplayStamp, tick: number, state: S): Checkpoint<S> {
  if (!Number.isSafeInteger(tick) || tick < 0) throw RangeError('cine.clock')
  const record = { stamp, tick, state }
  return snapshot({ ...record, hash: digest(record) })
}
/** Rebuild state through a fixed tick from the latest compatible closed checkpoint; cancellation leaves all inputs unchanged. */
export function seek<S>(
  target: number,
  config: {
    stamp: ReplayStamp
    initial: S
    points: readonly Checkpoint<S>[]
    step: (state: S, tick: number) => Result<S>
    signal?: AbortSignal
  },
): Result<{ state: S; from: number; tick: number }> {
  if (!Number.isSafeInteger(target) || target < 0) return fail('range')
  const { stamp, points, signal, step } = config
  let from = 0,
    state: S
  try {
    const key = digest(stamp)
    const cp = points
      .filter((p) => p.tick <= target && digest(p.stamp) === key)
      .sort((a, b) => b.tick - a.tick)[0]
    if (cp) {
      const { tick, stamp, state: stored, hash } = cp
      if (!Number.isSafeInteger(tick) || tick < 0 || digest({ stamp, tick, state: stored }) !== hash)
        return fail('checkpoint', ['tick'])
      state = snapshot(stored)
      from = tick
    } else state = snapshot(config.initial)
  } catch {
    return fail('checkpoint')
  }
  for (let tick = from + 1; tick <= target; tick++) {
    if (signal?.aborted) return fail('cancelled')
    const next = step(state, tick)
    if (!next.ok) return next
    state = next.value
  }
  return signal?.aborted ? fail('cancelled') : ok({ state, from, tick: target })
}
