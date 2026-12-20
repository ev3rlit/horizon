import { z } from 'zod'
import type { ElevationGrid } from '../elevation.js'
import { elevationOrigin, elevationSpan, maxElevationSide } from '../elevation-frame.js'
import { id } from '../identifier.js'
import { attempt, type Result } from '../result.js'
import { freeze, walkData } from '../declarations.js'
import { invalid, sampleCount } from './buffer.js'
import {
  axis,
  capacity,
  checkWindow,
  lattice,
  scalarField,
  space,
  windowSchema,
  type Field,
  type FieldWindow,
  type Space,
} from './scalar.js'

export type ElevationWindow = FieldWindow
const header = z.strictObject({ id, side: z.int().min(2).max(maxElevationSide) })

// Read only the original relief. The optional channels property may start
// a costly drainage computation. It has no bearing on elevation.
function member<K extends 'id' | 'side' | 'heights'>(grid: ElevationGrid, key: K): ElevationGrid[K] {
  const descriptor = Object.getOwnPropertyDescriptor(grid, key)
  if (!descriptor || !('value' in descriptor)) invalid('declaration.value', [key])
  return descriptor.value
}

/** Extract a self-contained scalar field. Retain a single ring for the
 * four-point cubic stencil, repeating the outermost global edges. */
export function elevationPatch<const Id extends string>(
  grid: ElevationGrid & { id: Id },
  selection: ElevationWindow,
): Result<Field<Space<Id, 'm'>, 'm'>> {
  return attempt(
    () => {
      walkData(selection, { numbers: 'schema' })
      const window = windowSchema.parse(selection)
      const { column, row, columns, rows } = window
      const name = member(grid, 'id') as Id
      const { side } = header.parse({ id: name, side: member(grid, 'side') })
      const heights = member(grid, 'heights')
      if (!(heights instanceof Float32Array)) invalid('field.buffer', ['heights'])
      const actual = sampleCount(heights, ['heights'])
      if (actual !== side * side) invalid('field.shape', ['heights'], { actual, expected: side * side })
      checkWindow(window, side, side, [])
      const count = (columns + 2) * (rows + 2)
      if (count > capacity) invalid('field.capacity', ['values'], { count, capacity })
      const edge = (index: number) => Math.max(0, Math.min(side - 1, index))
      const sites = lattice(
        space(name, 'm'),
        axis(elevationOrigin, elevationOrigin + elevationSpan, side),
        axis(elevationOrigin, elevationOrigin + elevationSpan, side),
      )
      const values: number[] = []
      for (let j = row - 1; j <= row + rows; j++) {
        const start = edge(j) * side
        for (let i = column - 1; i <= column + columns; i++) {
          const k = start + edge(i)
          const height = heights[k]
          if (!Number.isFinite(height)) invalid('math.nonFinite', ['heights', k])
          values.push(height)
        }
      }
      return freeze(scalarField(sites, 'm', values, { filter: 'monotone', padding: 1, window }))
    },
    'compile',
    'field.elevation',
  )
}
