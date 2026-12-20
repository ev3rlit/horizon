import { z } from 'zod'
import type { Result } from './core.js'
import { pointSchema, spaceSchema, type Point, type Space } from './core-field.js'
import { readOperand } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'

export const pointInput = inputFile('Point in the grid coordinate system (- for stdin)').optional()
export const spatialInputs = {
  point: pointInput,
  columns: inputFile('Coordinate system and equal-length x and z arrays (- for stdin)').optional(),
}

export async function readPoint<T>(env: Environment, file: string, read: (at: Point) => Result<T>) {
  const location = await readOperand(env, file, 'point')
  return location.interpret((raw) => {
    const at = pointSchema.parse(raw)
    return { at, value: unwrap(read(at)) }
  })
}

export function columnReader(limit: number) {
  const column = z.array(z.number()).max(limit)
  const columns = z.strictObject({ space: spaceSchema, x: column, z: column })
  async function sample<T>(
    env: Environment,
    file: string,
    read: (space: Space, x: Float64Array, z: Float64Array) => Result<T>,
  ) {
    const document = await readOperand(env, file, 'columns')
    return document.interpret((raw) => {
      const { space, x, z } = columns.parse(raw)
      return unwrap(read(space, Float64Array.from(x), Float64Array.from(z)))
    })
  }
  return { column, columns, sample }
}
