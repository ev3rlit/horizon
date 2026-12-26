import { op, type Operand, type Operation } from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'
import { field, fields } from '../operation/index.js'
import * as collection from '../operation/collection.js'
import * as compare from '../operation/compare.js'
import * as logic from '../operation/logic.js'
import * as math from '../operation/math.js'

/** A rectangle on the ground. It contains its lower edges but not its upper ones, so neighbors
 * share no point. */
export type Area = Readonly<{ minX: number; minZ: number; maxX: number; maxZ: number }>
/** A candidate position with a key that does not depend on the area it was asked for. */
export type Site = { id: string; i: number; j: number; x: number; z: number }

/** Scatter one point in each cell of a world grid and keep those inside an area. The same spacing
 * and seed give the same points for any division into areas. Use i and j with keyedRandom to
 * vary other properties of a site. */
export function jitteredGrid(
  area: Operation<Area>,
  { spacing, seed }: { spacing: Operand<number>; seed: number },
): Operation<Site[]> {
  const edge = (name: keyof Area) => op<number>('lookup', area, name)
  const cells = (min: keyof Area, max: keyof Area) =>
    collection.range(
      math.floor(math.divide(edge(min), spacing)),
      math.add(math.floor(math.divide(edge(max), spacing)), 1),
    )
  const at = (cell: Operation<number>, offset: Operation<number>) =>
    math.multiply(math.add(cell, offset), spacing)
  const points = collection.flatMap(cells('minX', 'maxX'), (i: Operation<number>) =>
    collection.map(cells('minZ', 'maxZ'), (j: Operation<number>) =>
      fields({
        id: op<string>('concat', op('concat', lower(i), ':'), lower(j)),
        i,
        j,
        x: at(i, math.keyedRandom(i, j, seed)),
        z: at(j, math.keyedRandom(j, i, seed + 1)),
      }),
    ),
  )
  const inside = (value: Operation<number>, min: keyof Area, max: keyof Area) =>
    logic.and(compare.atLeast(value, edge(min)), compare.below(value, edge(max)))
  return collection.filter(
    points as Operation<Site[]>,
    logic.and(inside(field('x'), 'minX', 'maxX'), inside(field('z'), 'minZ', 'maxZ')),
  )
}
