import type { Rate } from './clock.js'

/** Fractional edit-grid ticks. Only the serialized form crosses the plan boundary. */
export type Tick = readonly [bigint, bigint]
export type GridPoint = readonly [string, string]

function reduced(n: bigint, d: bigint): Tick {
  if (d === 0n) throw RangeError('warp')
  if (d < 0n) {
    n = -n
    d = -d
  }
  let a = n < 0n ? -n : n,
    b = d
  while (b) {
    const r = a % b
    a = b
    b = r
  }
  return [n / a, d / a]
}

/** An authored decimal denotes its JSON decimal value, including exponent notation. */
export function tick(value: number, point?: GridPoint): Tick {
  if (point) return [BigInt(point[0]), BigInt(point[1])]
  if (Number.isSafeInteger(value)) return [BigInt(value), 1n]
  const [mantissa, exponent] = value.toString().split('e')
  const [integer, decimal = ''] = mantissa.split('.')
  const power = Number(exponent ?? 0) - decimal.length
  const n = BigInt(integer + decimal)
  return power < 0 ? reduced(n, 10n ** BigInt(-power)) : [n * 10n ** BigInt(power), 1n]
}
export const add = ([a, b]: Tick, [x, y]: Tick): Tick => reduced(a * y + x * b, b * y)
export const sub = ([a, b]: Tick, [x, y]: Tick): Tick => reduced(a * y - x * b, b * y)
export const mul = ([a, b]: Tick, [x, y]: Tick): Tick => reduced(a * x, b * y)
export const divide = ([a, b]: Tick, [x, y]: Tick): Tick => reduced(a * y, b * x)
export const compare = ([a, b]: Tick, [x, y]: Tick) => (a * y < x * b ? -1 : a * y === x * b ? 0 : 1)

/** A marker may round for display. Preserve its exact inverse image for the next placement. */
export function publish(point: Tick, rate: Rate): { at: number; grid?: GridPoint } | undefined {
  const [n, d] = reduced(...point)
  const at = Number(n) / Number(d)
  if (!Number.isFinite(at) || Math.abs(at) > Number.MAX_SAFE_INTEGER) return
  const [error, scale] = sub(point, tick(at))
  if (error === 0n) return { at }
  if ((error < 0n ? -error : error) * 2_000_000n * BigInt(rate[1]) > scale * BigInt(rate[0])) return
  return { at, grid: [String(n), String(d)] }
}
