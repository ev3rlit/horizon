import { z } from 'zod'
import { canonical, freeze } from '../../ir/data'
import { hashText } from '../../shader/hash'
import {
  materialName as name,
  materialRef,
  type MaterialDefinition,
  type MaterialFunction,
} from './source'
import { materialSignature } from './variants'

const use = z.string().regex(/^[\w.-]+@[1-9]\d*$/)
const input = name.refine((id) => id !== 'as')
const call = z.strictObject({ use, options: z.object({ as: name }).catchall(z.json()) })
const body = z.strictObject({ version: z.literal(1), compose: z.array(call).max(1024) })
const range = { unit: z.string().min(1), min: z.number(), max: z.number() }
const definition = z.strictObject({
  use,
  inputs: z.record(
    input,
    z.union([
      z.strictObject({ kind: z.literal('number'), ...range, default: z.number().optional() }),
      z.strictObject({
        kind: z.enum([
          'field',
          'color',
          'slope',
          'point',
          'mapping',
          'cells',
          'tiles',
          'stripes',
          'surface',
        ]),
        unit: z.string().optional(),
      }),
    ]),
  ),
  body: body.extend({ compose: body.shape.compose.min(1) }),
  outputs: z.record(name, materialRef).refine((o) => Object.keys(o).length > 0),
})

export const graphDefinitions = z.array(definition).max(1024)
/** The draft alone allows an empty body or a temporarily missing final surface. */
export const graphFinish = z.strictObject({ id: name, body, out: materialRef.optional() })

/** A common plain-data protocol for interactive tools, saved proposals and CLI clients. */
export const materialGraphCommandSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('add'),
    use,
    as: name.optional(),
    options: z.record(input, z.unknown()).optional(),
  }),
  z.strictObject({ op: z.literal('set'), as: name, input, value: z.unknown() }),
  z.strictObject({ op: z.literal('connect'), as: name, input, from: materialRef }),
  z.strictObject({ op: z.literal('disconnect'), as: name, input }),
  z.strictObject({ op: z.literal('remove'), as: name }),
  z.strictObject({ op: z.literal('duplicate'), as: name, name: name.optional() }),
  z.strictObject({ op: z.literal('output'), as: name, port: name.optional() }),
  z.strictObject({ op: z.literal('move'), as: name, index: z.int().min(0) }),
  z.strictObject({
    op: z.literal('replace'),
    as: name,
    use,
    options: z.record(input, z.unknown()).optional(),
  }),
  z.strictObject({ op: z.literal('rename'), as: name, name }),
  z.strictObject({
    op: z.literal('extract'),
    as: name,
    use,
    calls: z.array(name).min(1).max(1024).readonly(),
    inputs: z.record(input, z.strictObject({ call: name, input, ...range })).optional(),
  }),
  z.strictObject({ op: z.literal('inline'), as: name }),
  z.strictObject({ op: z.literal('define'), definition }),
  z.strictObject({
    op: z.literal('load'),
    source: z.unknown(),
    finish: name.optional(),
    definitions: graphDefinitions.optional(),
  }),
])

type Command = z.output<typeof materialGraphCommandSchema>
export type MaterialGraphCommand =
  | Exclude<Command, { op: 'load' | 'define' }>
  | { op: 'load'; source: unknown; finish?: string; definitions?: readonly MaterialDefinition[] }
  | { op: 'define'; definition: MaterialDefinition }

export type MaterialGraphPalette = Readonly<
  Record<
    string,
    Readonly<{
      category: string
      label: string
      description: string
      defaults: Readonly<Record<string, unknown>>
      inputs: Readonly<Record<string, { kind: string; unit?: string }>>
    }>
  >
>
export type GraphFunctions = Readonly<Record<string, MaterialFunction>>
export type MaterialGraphPort = Readonly<{ id: string; kind: string; unit?: string }>
export type MaterialGraphInput = MaterialGraphPort &
  Readonly<{
    schema: Record<string, unknown>
    required: boolean
    default?: unknown
    connectable: boolean
  }>
export type MaterialGraphEntry = Readonly<{
  use: string
  revision: string
  expandable: boolean
  definition?: MaterialDefinition
  category: string
  label: string
  description: string
  defaults: Readonly<Record<string, unknown>>
  inputs: readonly MaterialGraphInput[]
  outputs: readonly MaterialGraphPort[]
}>

const ports = (values: MaterialFunction['outputs']) =>
  Object.entries(values).map(([id, port]) => ({ id, ...port }))

export function placeholder(value: unknown) {
  return !!value && typeof value === 'object' && 'ref' in value && value.ref === ''
}
function reference(schema: Record<string, unknown>): boolean {
  const fields = schema.properties as Record<string, unknown> | undefined
  return !!fields?.ref || (Array.isArray(schema.anyOf) && schema.anyOf.some(reference))
}

export function projectCatalog(
  functions: GraphFunctions,
  palette: MaterialGraphPalette = {},
): MaterialGraphEntry[] {
  return Object.entries(functions).map(([use, fn]) => {
    const schema = z.toJSONSchema(fn.schema, { io: 'input' })
    const required = schema.required ?? []
    const item = palette[use]
    const defaults = structuredClone({ ...item?.defaults })
    const inputs: MaterialGraphInput[] = Object.entries(schema.properties ?? {})
      .filter(([id]) => id !== 'as')
      .map(([id, property]) => {
        const schema = property as Record<string, unknown>
        const socket = item?.inputs[id]
        const connectable = !!socket || reference(schema)
        if (!Object.hasOwn(defaults, id) && schema.default !== undefined) defaults[id] = schema.default
        const scalarType = schema.type === 'integer' ? 'number' : schema.type
        return {
          id,
          kind: socket?.kind ?? (connectable ? 'reference' : String(scalarType ?? 'json')),
          unit: socket?.unit,
          schema,
          required: required.includes(id),
          connectable,
          default: placeholder(defaults[id]) ? undefined : defaults[id],
        }
      })
    // A vector can have a different field wired to each component.
    for (const [id, port] of Object.entries(item?.inputs ?? {})) {
      const component = tupleInput(id, defaults)
      if (!component || inputs.some((i) => i.id === id)) continue
      const value = component.values[component.index]
      inputs.push({
        ...port,
        id,
        connectable: true,
        required: true,
        default: value,
        schema: { type: 'number' },
      })
    }
    return freeze({
      use,
      revision: fn.revision,
      expandable: !!fn.definition,
      ...(fn.definition && { definition: structuredClone(fn.definition) }),
      category: item?.category ?? 'Project',
      label: item?.label ?? use,
      description: item?.description ?? fn.schema.description ?? '',
      defaults,
      inputs,
      outputs: ports(fn.outputs),
    })
  })
}
export function definitionCatalog(
  functions: GraphFunctions,
  definitions: readonly MaterialDefinition[],
): MaterialGraphEntry[] {
  return definitions.map((def) => {
    const defaults: Record<string, unknown> = {}
    const inputs = Object.entries(def.inputs).map(([id, port]) => {
      if (port.kind === 'number') {
        if (port.default !== undefined) defaults[id] = port.default
        return {
          id,
          kind: port.kind,
          unit: port.unit,
          required: port.default === undefined,
          default: port.default,
          schema: { type: 'number', minimum: port.min, maximum: port.max },
          connectable: false,
        }
      }
      return { id, ...port, schema: z.toJSONSchema(materialRef), required: true, connectable: true }
    })
    return freeze({
      use: def.use,
      revision: hashText(canonical(def)),
      expandable: true,
      definition: structuredClone(def),
      category: 'Library',
      label: def.use,
      description: Object.keys(def.outputs).join(', '),
      defaults,
      inputs,
      outputs: ports(materialSignature({ functions, definitions }, def.use)),
    })
  })
}

export function tupleInput(id: string, options: Readonly<Record<string, unknown>>) {
  const match = /^(.+)\.(\d+)$/.exec(id)
  if (!match || Object.hasOwn(options, id)) return
  const values = options[match[1]]
  const index = Number(match[2])
  if (Array.isArray(values) && index < values.length) return { values, index }
}
/** Dotted definition argument names take precedence over vector component syntax. */
export function graphValue(options: Readonly<Record<string, unknown>>, id: string): unknown {
  const component = tupleInput(id, options)
  return component ? component.values[component.index] : options[id]
}
