import { fail } from '../../ir/fault'
import type { Id } from '../../ir/types'
import {
  lowerField,
  operatorOf,
  type FieldEnvironment,
  type FieldLike,
  type FieldPlace,
  type FieldProgram,
  type FieldValue,
  toField,
} from './node'
import './operators'
import { createRaster, type Grid, type Raster } from './raster'

/** What a field reads besides the place, when it is evaluated without a running view. */
export type FieldSources = Readonly<{
  inputs?: Readonly<Record<Id, FieldValue>>
  rasters?: Readonly<Record<Id, Raster>>
  /** Fields that stand for slots. */
  slots?: Readonly<Record<Id, FieldLike>>
}>

/** Prepares a program for the CPU. The returned function must not be called from within itself. */
export function runProgram(
  program: FieldProgram,
  environment: FieldEnvironment,
): (place: FieldPlace) => FieldValue {
  const { steps, result } = program
  const values = new Array<FieldValue>(steps.length).fill(0)
  const places = new Array<FieldPlace>(steps.length)
  let start: FieldPlace = { x: 0, y: 0, z: 0, width: 0 }
  const placeOf = (at: number) => (at < 0 ? start : places[at])
  const work = steps.map((step, i): (() => void) => {
    const { op, args, at } = step
    if (op === 'place.shift')
      return () => {
        const from = placeOf(at)
        const by = values[args[0]] as readonly number[]
        places[i] = { x: from.x + by[0], y: from.y + by[1], z: from.z + by[2], width: from.width }
      }
    if (op === 'place.drape')
      return () => {
        places[i] = { ...placeOf(at), y: values[args[0]] as number }
      }
    const run = operatorOf(op).run({
      widths: args.map((arg) => steps[arg].width),
      width: step.width,
      values: step.values ?? null,
      environment,
    })
    const given = new Array<FieldValue>(args.length)
    return () => {
      for (let k = 0; k < args.length; k++) given[k] = values[args[k]]
      values[i] = run(given, placeOf(at))
    }
  })
  return (place) => {
    start = place
    for (const step of work) step()
    return values[result]
  }
}

const missing = (kind: string, id: Id): never =>
  fail('fieldSource', ['sources', kind, id], `The field needs the ${kind} ${id}`, { id }, 'validation')

/** Returns a function that evaluates a field at a place in the world, m, exactly as a shader does.
 * Details finer than `width` metres fade out. */
export function evaluateField(
  field: FieldLike,
  sources: FieldSources = {},
): (x: number, y: number, z: number, width?: number) => FieldValue {
  const environment: FieldEnvironment = {
    input: (id) => sources.inputs?.[id] ?? missing('input', id),
    raster: (id) => sources.rasters?.[id] ?? missing('raster', id),
    slot: (id) => {
      const { [id]: found, ...others } = sources.slots ?? {}
      if (found === undefined) return missing('slot', id)
      return runProgram(lowerField(toField(found)), {
        ...environment,
        // A slot that asks for itself would never end.
        slot: (other) =>
          other in others
            ? runProgram(lowerField(toField(others[other])), environment)
            : missing('slot', other),
      })
    },
  }
  const run = runProgram(lowerField(toField(field)), environment)
  return (x, y, z, width = 0) => run({ x, y, z, width })
}

/** Evaluates a field at every sample of a grid. Details finer than the grid fade out, so that they
 * do not alias. `height` places the samples of fields that depend on it, m. */
export function rasterizeField(
  field: FieldLike,
  grid: Grid,
  options: Readonly<{ sources?: FieldSources; height?: number }> = {},
): Raster {
  const { sources, height = 0 } = options
  const made = toField(field)
  const at = evaluateField(made, sources)
  const { columns, rows, spacing, origin } = grid
  const data = new Float32Array(columns * rows * made.width)
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const value = at(origin[0] + i * spacing, height, origin[1] + j * spacing, spacing)
      if (typeof value === 'number') data[k++] = value
      else for (const item of value) data[k++] = item
    }
  return createRaster(grid, data, made.width)
}
