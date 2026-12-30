import { canonical, freeze } from '../../ir/data'
import { fail } from '../../ir/fault'
import type { Id, Uniform } from '../../ir/types'

/** How many numbers a field gives at each place. */
export type FieldWidth = 1 | 2 | 3 | 4
/** `ground` fields depend on x and z only, `volume` fields on the height as well. */
export type FieldSpace = 'ground' | 'volume'
/** A value at every place of the world, as plain data: an operator, the fields it works on and its
 * numbers. The same data is printed as WGSL and evaluated on the CPU. */
export type SpatialField<W extends FieldWidth = FieldWidth> = Readonly<{
  kind: 'spatialField'
  op: string
  width: W
  space: FieldSpace
  args: readonly SpatialField[]
  values?: Data
}>
/** What JSON can hold. */
export type Data = null | boolean | number | string | readonly Data[] | { readonly [key: string]: Data }
/** A number, or a list of numbers, is a field that is the same everywhere. */
export type FieldLike = SpatialField | number | readonly number[]

/** A value while a field is evaluated: a plain number for a width of 1. */
export type FieldValue = number | readonly number[]
/** Where a field is evaluated, in world coordinates, m. Details finer than `width` fade out. */
export type FieldPlace = Readonly<{ x: number; y: number; z: number; width: number }>

/** What an operator may ask for while it runs on the CPU. */
export type FieldEnvironment = Readonly<{
  /** A host input. */
  input(id: Id): FieldValue
  raster(id: Id): import('./raster').Raster
  slot(id: Id): (place: FieldPlace) => FieldValue
}>
export type Printing = Readonly<{
  /** Names of the arguments in the shader, and how many components each has. */
  args: readonly string[]
  widths: readonly number[]
  width: number
  /** Name of the `SpatialPoint`. */
  at: string
  values: Data
  /** Adds a function to the module and returns its name. The code calls itself `$name`. */
  helper(code: string): string
}>
export type Running = Readonly<{
  widths: readonly number[]
  width: number
  values: Data
  environment: FieldEnvironment
}>
/** The meaning of an operator, once for shaders and once for the CPU. Both must agree. */
export type Operator = Readonly<{
  id: string
  /** Prints a WGSL expression. */
  print: (step: Printing) => string
  /** Prepares a function of the arguments and the place. */
  run: (step: Running) => (args: readonly FieldValue[], at: FieldPlace) => FieldValue
  /** Modules and slots that the expression calls. */
  uses?: readonly Id[] | ((values: Data) => readonly Id[])
  uniforms?: (values: Data) => Readonly<Record<string, Uniform>>
}>

const operators = new Map<string, Operator>()
/** Makes an operator known. Fields name it, so it has to be there before one is printed or run. */
export function registerOperator(operator: Operator): Operator {
  if (operators.has(operator.id))
    fail(
      'duplicate',
      ['operators', operator.id],
      `There is already an operator ${operator.id}`,
      { id: operator.id },
      'validation',
    )
  operators.set(operator.id, operator)
  return operator
}
export const operatorOf = (id: string): Operator =>
  operators.get(id) ??
  fail(
    'unknownOperator',
    ['operators', id],
    `Nobody has defined the field operator ${id} here. Import the module that defines it`,
    { id, known: [...operators.keys()] },
    'validation',
  )

/** Makes a field from an operator of `defineFieldOperator`, the fields it takes and its numbers. */
export const fieldNode = <W extends FieldWidth>(
  op: string,
  width: W,
  args: readonly SpatialField[],
  values?: Data,
  space: FieldSpace = args.some((item) => item.space === 'volume') ? 'volume' : 'ground',
): SpatialField<W> =>
  freeze(
    values === undefined
      ? { kind: 'spatialField' as const, op, width, space, args }
      : { kind: 'spatialField' as const, op, width, space, args, values },
  )

/** A number as a field, or the field itself. */
export function toField(value: FieldLike): SpatialField {
  if (typeof value === 'object' && 'kind' in value) return value
  const list = typeof value === 'number' ? [value] : value
  if (list.length < 1 || list.length > 4 || !list.every(Number.isFinite))
    fail(
      'field',
      ['constant'],
      'A constant field needs one to four finite numbers',
      { value: list.map(String) },
      'validation',
    )
  return fieldNode('constant', list.length as FieldWidth, [], [...list])
}

// ---------------------------------------------------------------- programs

/** One operation on the results of earlier ones. `at` is the step that made the place, or -1 for
 * the place that was asked for. */
export type FieldStep = Readonly<{
  op: string
  width: number
  args: readonly number[]
  at: number
  values?: Data
}>
/** A field as a list of steps, each once, which is short however often parts are shared. */
export type FieldProgram = Readonly<{ steps: readonly FieldStep[]; result: number }>

/** The operators that make a place instead of a value. */
export const placeOperators = ['place.shift', 'place.drape'] as const

/** Orders the operations of a field, and turns `shift` and `drape` into new places at which the
 * fields below them are evaluated. */
export function lowerField(field: SpatialField): FieldProgram {
  const steps: FieldStep[] = []
  const known = new Map<string, number>()
  const done = new Map<SpatialField, Map<number, number>>()
  const emit = (step: FieldStep): number => {
    // The step has a fixed shape. Only operator data has unordered keys.
    // Absent data uses null, whereas a present null becomes the string "null".
    const key = JSON.stringify([
      step.op,
      step.width,
      step.args,
      step.at,
      step.values === undefined ? null : canonical(step.values),
    ])
    const found = known.get(key)
    if (found !== undefined) return found
    steps.push(step)
    known.set(key, steps.length - 1)
    return steps.length - 1
  }
  const visit = (item: SpatialField, at: number): number => {
    // What does not depend on the place is the same at all of them.
    const place = isConstant(item) ? -1 : at
    const before = done.get(item)?.get(place)
    if (before !== undefined) return before
    let made: number
    if (item.op === 'shift' || item.op === 'drape') {
      const [body, by] = item.args
      const moved = emit({ op: `place.${item.op}`, width: 0, args: [visit(by, place)], at: place })
      made = visit(body, moved)
    } else {
      const args = item.args.map((arg) => visit(arg, place))
      const { op, width, values } = item
      made = emit(
        values === undefined ? { op, width, args, at: place } : { op, width, args, at: place, values },
      )
    }
    if (!done.has(item)) done.set(item, new Map())
    done.get(item)!.set(place, made)
    return made
  }
  const result = visit(field, -1)
  return freeze({ steps, result })
}
const constants = new WeakMap<SpatialField, boolean>()
function isConstant(item: SpatialField): boolean {
  const known = constants.get(item)
  if (known !== undefined) return known
  const made = item.args.length
    ? item.args.every(isConstant)
    : item.op === 'constant' || item.op === 'input'
  constants.set(item, made)
  return made
}
