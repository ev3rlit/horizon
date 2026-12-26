import { define } from '../../ir/compose'
import { fail } from '../../ir/fault'
import type { Document } from '../../ir/types'
import { bakeField, declareField, fields, type FieldLike, type Grid } from '../field'
import { nowhere } from './slots'

/** A lake, a river, a puddle or the sea: water with a level of its own. Everything is a field over
 * the ground, so terrain, curves, rasters and numbers all serve. */
export type WaterBody = Readonly<{
  /** Height of the still water in the world, m. */
  level: FieldLike
  /** Where the body is: more than half counts. Everywhere by default. Where several are, the one
   * with the greatest share wins. */
  inside?: FieldLike
  /** Velocity along x and z, m/s. */
  flow?: FieldLike
  /** Height of its waves as a share of what the source of waves makes. */
  agitation?: FieldLike
  /** Share of its surface that is white by other causes than waves. */
  aeration?: FieldLike
}>
export type BodiesOptions = Readonly<{
  /** Lowest and highest level, m. Patches of the surface are chosen by it. */
  range: readonly [low: number, high: number]
  /** Fastest flow, m/s. */
  fastest?: number
  /** Evaluates the fields once on this grid instead of for every pixel. */
  bake?: Grid
}>

const parts = [
  ['water.level', 'level', nowhere, 'm'],
  ['water.coverage', 'inside', 1, ''],
  ['water.flow', 'flow', [0, 0], 'm/s'],
  ['water.agitation', 'agitation', 1, ''],
  ['water.aeration', 'aeration', 0, ''],
] as const

/** Declares where there is water. Fills `water.level`, `water.coverage`, `water.flow`,
 * `water.agitation` and `water.aeration`. Needs `waterSlots`. */
export function waterBodies(options: BodiesOptions, ...bodies: readonly WaterBody[]): Document {
  const { range, fastest = 20, bake } = options
  if (!bodies.length || !(range[0] <= range[1]))
    fail(
      'water',
      ['bodies'],
      'Water needs at least one body and a range of levels that rises',
      { bodies: bodies.length, range },
      'validation',
    )
  const ranges: Readonly<Record<keyof WaterBody, readonly [number, number]>> = {
    // Fields need a range with a width.
    level: range[0] < range[1] ? range : [range[0] - 1, range[1] + 1],
    inside: [0, 1],
    flow: [-fastest, fastest],
    agitation: [0, 100],
    aeration: [0, 1],
  }
  const inside = bodies.map((body) => fields.constant(body.inside ?? 1))
  /** The value of the body that covers a place best. */
  const choose = (values: readonly FieldLike[]) => {
    let best: FieldLike = values[0]
    let most: FieldLike = inside[0]
    for (let i = 1; i < values.length; i++) {
      best = fields.mix(best, values[i], fields.step(fields.subtract(inside[i], most), 1e-6))
      most = fields.maximum(most, inside[i])
    }
    return fields.constant(best)
  }
  const made = parts.flatMap(([slot, key, plain, unit]) => {
    // What no body says is what the slot answers by itself.
    if (bodies.every((body) => body[key] === undefined)) return []
    const field =
      key === 'inside'
        ? inside.reduce((sum, item) => fields.maximum(sum, item))
        : choose(bodies.map((body) => body[key] ?? plain))
    const contract = { range: ranges[key], ...(unit && { unit }) }
    return [
      bake
        ? bakeField(slot, field, {
            ...{ ...contract, area: bake },
            ...(key === 'level' && { precision: 'full' as const }),
          })
        : declareField(slot, field, contract),
    ]
  })
  return define('water.bodies', ...made)
}
