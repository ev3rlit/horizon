import { failAt, type Origin } from './fault'
import type { Checked, Global } from './check'
import type { Type } from './semantics'
import type * as S from './syntax'

/** One value that enters or leaves an entry point. */
export type IoField = Readonly<{
  builtin?: string
  location?: number
  /** `flat`, `perspective,centroid`, or empty for the default. */
  interpolate: string
  invariant: boolean
  type: Type
  /** Index of the parameter, and the field when the value sits in a struct. */
  param: number
  field?: string
  at: S.Span
  origin: Origin
}>
export type Io = Readonly<{ inputs: readonly IoField[]; outputs: readonly IoField[] }>

/** Lists the inputs and outputs of an entry point, with structs taken apart. */
export function ioOf(
  { checked, globals }: Readonly<{ checked: Checked; globals: ReadonlyMap<string, Global> }>,
  name: string,
): Io {
  const { declaration, params, result, global } = checked.functions.get(name)!
  const read = (
    type: Type,
    attributes: readonly S.Attribute[],
    param: number,
    at: S.Span,
    origin: Origin,
    field?: string,
  ): IoField[] => {
    const named = (wanted: string) => attributes.find((item) => item.name === wanted)
    const words = (item: S.Attribute | undefined) =>
      (item?.args ?? []).map((arg) => (arg.kind === 'name' ? arg.name : '')).join(',')
    const location = named('location')
    const builtin = named('builtin')
    if (location || builtin)
      return [
        {
          type,
          param,
          at,
          origin,
          interpolate: words(named('interpolate')),
          invariant: !!named('invariant'),
          ...(location && { location: checked.evaluate(location.args[0]) as number }),
          ...(builtin && { builtin: words(builtin) }),
          ...(field !== undefined && { field }),
        },
      ]
    const struct = type.kind === 'struct' && field === undefined ? globals.get(type.name) : undefined
    if (type.kind !== 'struct' || struct?.declaration.kind !== 'struct')
      return failAt('entryPoint', origin, at, 'Entry points need @location or @builtin on every value')
    return struct.declaration.fields.flatMap((item, i) =>
      read(type.fields[i].type, item.attributes, param, item.at, struct.origin, item.name),
    )
  }
  const inputs = declaration.params.flatMap((param, i) =>
    read(params[i].type, param.attributes, i, param.at, global.origin),
  )
  const outputs =
    result.kind === 'void'
      ? []
      : read(result, declaration.resultAttributes, 0, declaration.at, global.origin)
  return { inputs, outputs }
}
