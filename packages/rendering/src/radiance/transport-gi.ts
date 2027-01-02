import { z } from 'zod'
import { dot, normalize, observation, subtract, type Vec3 } from '../engine'
import { freeze, same } from '../ir/data'
import { receive, type ReceiverHit } from '../lighting/receivers'
import { version, type Version } from '../representation'
import type { RenderWorld } from '../scene/types'

const nonnegative = z.number().nonnegative()
const input = z.strictObject({
  band: z.string().min(1),
  unit: z.literal('W/m^2'),
  path: z.literal('indirect.diffuse'),
  cells: z.record(z.string(), nonnegative),
  sky: nonnegative.optional(),
  screen: z.strictObject({ value: nonnegative, weight: nonnegative.max(1) }).optional(),
})
export type IndirectInput = z.input<typeof input> & { version: Version }
export type IndirectEstimate = Readonly<{
  position: Vec3
  normal: Vec3
  band: string
  version: Version
  unit: 'W/m^2'
  path: 'indirect.diffuse'
  local: number | null
  support: number
  value: number
  missing: number
}>
const provenance = new WeakMap<IndirectEstimate, observation.Observation>()
const owners = new WeakMap<IndirectEstimate, () => void>()

/** Captured cells also depend on the originating Field providers and their lifetime. */
export function retainProducer(estimate: IndirectEstimate, guard: () => void) {
  guard()
  owners.set(estimate, guard)
  return estimate
}

/** The renderer supplies only GI v1 addresses and geometric support. A published
 * radiometric column is required. Existing lux and mixed GPU layers are not one. */
export function indirectReceiver(
  read: observation.Observation,
  world: RenderWorld,
  hit: ReceiverHit,
  spacing: number,
  levels = 3,
) {
  const stamp = version(read)
  const cells = receive(world, [hit], {
    read,
    version: stamp,
    spacing,
    levels,
    placement: 'surface',
    priority: 'uncovered',
    maxErrorM: 0.005,
  })
  if (!cells.length) throw RangeError('Missing or unauthorized GI surface')
  const { origin, u, v, patch } = cells[0]
  const position: Vec3 = [...hit.position],
    normal: Vec3 = [...hit.normal]
  const relative = subtract(position, origin)
  const a = dot(relative, u) / spacing,
    b = dot(relative, v) / spacing
  const iu = Math.floor(a),
    iv = Math.floor(b),
    x = a - iu,
    y = b - iv
  const ordered = cells
    .filter(
      (c) =>
        c.patch === patch &&
        c.instance === hit.instance &&
        dot(c.normal, normalize(normal)) >= Math.cos(Math.PI / 36),
    )
    .sort((a, b) => a.level - b.level)
  if (!ordered.length) throw RangeError('Wrong GI patch')
  // The receiver shader chooses the finest supported row per corner. One
  // parent can own several corners, each with its own original screen weight.
  const shares = Array.from({ length: 4 }, (_, i) => {
    const col = i % 2,
      row = i >> 1
    const available = ordered.filter((c) => {
      const ratio = 2 ** c.level,
        shift = Math.floor((ratio - 1) / 2)
      const j = iu + col - c.iu * ratio + shift,
        k = iv + row - c.iv * ratio + shift
      return j >= 0 && j < ratio && k >= 0 && k < ratio && !!(c.mask & (1 << (j + k * ratio)))
    })
    return { weight: (col ? x : 1 - x) * (row ? y : 1 - y), available }
  })
  // Keep GI's offset sampling position separate from the surface on which
  // an analytic receiver evaluates irradiance. The v1 placement is unchanged.
  const addresses = ordered.map(({ key, normal, position, anchor, level }) => ({
    key,
    normal,
    position,
    anchor,
    level,
  }))
  function publish({ version: at, ...data }: IndirectInput): IndirectEstimate {
    if (!observation.valid(read) || !same(stamp, at)) throw RangeError('Stale GI publication')
    const { cells: values, sky, screen, band, unit, path } = input.parse(data)
    if (Object.keys(values).some((k) => !ordered.some((c) => c.key === k)))
      throw RangeError('Foreign receiver')
    let support = 0,
      energy = 0
    for (const share of shares) {
      const chosen = share.available.find((c) => Object.hasOwn(values, c.key))
      if (!chosen) continue
      support += share.weight
      energy += share.weight * values[chosen.key]
    }
    support = Math.min(1, support)
    const h = screen?.weight ?? 0
    const value = h * (screen?.value ?? 0) + (1 - h) * (energy + (1 - support) * (sky ?? 0))
    const missing = (1 - h) * (1 - support)
    const estimate = freeze({
      version: stamp,
      unit,
      path,
      band,
      normal,
      position,
      support,
      local: support ? energy / support : null,
      value: nonnegative.parse(value),
      missing,
    })
    provenance.set(estimate, read)
    return estimate
  }
  return { addresses: freeze(addresses), publish }
}

export function checkIndirect(
  read: observation.Observation,
  band: string,
  position: Vec3,
  normal: Vec3,
  gi: IndirectEstimate,
) {
  owners.get(gi)?.()
  if (
    provenance.get(gi) !== read ||
    !observation.valid(read) ||
    gi.band !== band ||
    !same(gi.position, position) ||
    !same(gi.normal, normal)
  )
    throw RangeError('Incompatible GI observation')
}
