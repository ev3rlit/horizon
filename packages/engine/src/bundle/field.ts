/** Versioned field primitives for statically linked declarations. @module */
import { primitive } from '../composition/algebra-core.js'
import { standardIds } from '../composition/algebra-ids.js'
import * as z from 'zod'
import { checkSpace, fieldSchema, prepare, spaceSchema } from '../field/scalar.js'
import { attempt, asIssue, err, type SourcePath } from '../result.js'

export const sample = primitive({
  id: standardIds.field.sample,
  version: 1,
  parameters: ['x', 'z'],
  options: z.strictObject({ field: fieldSchema, space: spaceSchema }),
  failures: [{ code: 'field.outside', kind: 'rejection' }],
  bind: ({ field, space }) =>
    attempt(
      () => {
        const grid = prepare(field, ['field'])
        checkSpace(space, field.lattice.space, ['space'], 'compile')
        const path: SourcePath = []
        return (x: number, z: number) => {
          try {
            return grid.read(x, z, path, 'runtime')
          } catch (error) {
            return err(asIssue(error, 'runtime', 'field.invalid'))
          }
        }
      },
      'compile',
      'field.invalid',
    ),
})
