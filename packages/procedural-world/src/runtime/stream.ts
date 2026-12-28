import { asset, chunk, compileStreaming, grid, meters, streaming } from 'everlight-engine/streaming'
import { EngineFault, issue, type Result } from 'everlight-engine/result'

export function checked<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function reject(
  code: string,
  path: string,
  context: Record<string, number | string> = {},
): never {
  throw new EngineFault(issue('pw.' + code, { kind: 'rejection', path: [path], context }))
}
const size = 128
const cell = (v: number) => Math.floor(v / size)
const tile = (x: number, z: number) => 'cell_' + x + '_' + z
let gridPlan: ReturnType<typeof compileStreaming> | undefined
function tiles() {
  // The assets have no per-tile gameplay state. Only the drive session owns a vehicle.
  return (gridPlan ??= compileStreaming(
    streaming(
      'support',
      grid(meters(size), 2),
      Array.from({ length: 64 * 64 }, (_, i) => {
        const x = (i % 64) - 32,
          z = Math.floor(i / 64) - 32,
          id = tile(x, z)
        return chunk(id, x, z, asset(id))
      }),
    ),
  ))
}
/** Minimum resident distance including the assumed reaction and braking interval. */
export function brakingDistance(v: number, deceleration = 3) {
  if (!Number.isFinite(v) || !Number.isFinite(deceleration) || deceleration <= 0)
    reject('contact', 'deceleration')
  return 0.5 * Math.abs(v) + (v * v) / (2 * deceleration) + 12
}
export type Residency = {
  ready?: (id: string) => boolean
  activate?: (add: readonly string[], drop: readonly string[]) => Result<void>
}
export function trackSupport(ports: Residency) {
  let active: string[] = [],
    last = ''
  function select(x: number, z: number) {
    const a = cell(x),
      b = cell(z),
      key = tile(a, b)
    if (key === last) return
    const next = checked(tiles().select(x, z))
    if (!next.includes(key)) reject('incomplete', 'cell', { cell: key })
    const add = next.filter((id) => !active.includes(id)),
      drop = active.filter((id) => !next.includes(id))
    if (ports.activate) checked(ports.activate(add, drop))
    active = next
    last = key
  }
  function missing(x: number, z: number, distance = 0) {
    const result: string[] = []
    for (let i = cell(x - distance); i <= cell(x + distance); i++)
      for (let j = cell(z - distance); j <= cell(z + distance); j++) {
        const id = tile(i, j)
        if (!active.includes(id) || (ports.ready && !ports.ready(id))) result.push(id)
      }
    return result
  }
  return {
    select,
    missing,
    read: () => active.slice(),
    dispose: () => {
      if (ports.activate && active.length) checked(ports.activate([], active))
      active = []
      last = ''
    },
  }
}
