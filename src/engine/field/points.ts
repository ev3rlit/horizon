import { z } from 'zod'
import { walkData } from '../declarations.js'
import { invalid, sampleCount, type Samples } from './buffer.js'
import { checkSpace, spaceSchema, pointSchema, type Point, type Space } from './scalar.js'

const frameSchema = z.strictObject({ space: spaceSchema })

export function readPoint(expected: Space, input: Point) {
  walkData(input, { numbers: 'schema' })
  const at = pointSchema.parse(input)
  checkSpace(at.space, expected, ['space'], 'runtime')
  return at
}

export function rowCount(expected: Space, input: Space, x: Samples, z: Samples) {
  const request = { space: input }
  walkData(request)
  const { space } = frameSchema.parse(request)
  checkSpace(space, expected, ['space'], 'runtime')
  const count = sampleCount(x, ['x']),
    rows = sampleCount(z, ['z'])
  if (count !== rows) invalid('field.length', ['z'], { expected: count, actual: rows })
  return count
}

export function checkPair(x: number, z: number, i: number) {
  if (!Number.isFinite(x)) invalid('math.nonFinite', ['x', i])
  if (!Number.isFinite(z)) invalid('math.nonFinite', ['z', i])
}
