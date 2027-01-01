import { z } from 'zod'
import { id } from '../identifier.js'
import { freeze, sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { conversion, isTemperature, unitSchema, type Unit } from '../units/catalog.js'
import { op, type Operation, type Operand } from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'

const name = z.string().trim().min(1).max(128)
export const domainSchema = z.strictObject({
  space: id,
  axes: z.enum(['xz', 'xyz']),
  unit: z.enum(['m', 'mm', 'cm', 'km', 'in']),
  clock: id,
  boundary: z.enum(['reject', 'clamp', 'wrap']),
})
export const meaningSchema = z.strictObject({
  shape: z.enum(['scalar', 'vector']),
  quantity: name,
  unit: unitSchema,
  support: z.enum(['point', 'cellMean', 'cellTotal', 'faceFlux', 'segment']),
  band: name.optional(),
  basis: name.optional(),
  component: name.optional(),
})
export type Domain = z.infer<typeof domainSchema>
export type Meaning = z.infer<typeof meaningSchema>
export type Triple = readonly [number, number, number]
export type SampleValue = number | Triple
export type Descriptor = Readonly<{ domain: Domain; value: Meaning }>
const sourceSchema = z.strictObject({ id, owner: id, domain: domainSchema, value: meaningSchema })
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]*@[1-9][0-9]*$/)
const derivedSchema = z.strictObject({
  id,
  rule: key,
  inputs: z.array(id).min(1),
  parameters: z.record(z.string(), z.json()),
})
export const declarationSchema = z.union([sourceSchema, derivedSchema])
export type FieldDeclaration = z.infer<typeof declarationSchema>
export type Source<T extends SampleValue = SampleValue> = Readonly<z.infer<typeof sourceSchema>> & {
  readonly sampleType?: T
}
export type Derived<T extends SampleValue = number> = Readonly<z.infer<typeof derivedSchema>> & {
  readonly sampleType?: T
}
export type Ref<T extends SampleValue = SampleValue> = Source<T> | Derived<T>
export type Parameters = Readonly<Record<string, z.infer<ReturnType<typeof z.json>>>>
/** Register a host-side pure rule by version. Only the data signature is stored. */
export type PureRule = Readonly<{
  inputs: readonly Meaning[]
  output: Meaning
  evaluate: (values: readonly SampleValue[], parameters: Parameters) => SampleValue
}>
export type Rules = Readonly<Record<string, PureRule>>

/** Declare an owner-provided field, without binding a world or a representation. */
export function define<const S extends Omit<Source, 'id'>>(
  id: string,
  spec: S,
): Source<S['value']['shape'] extends 'vector' ? Triple : number> {
  return { id, owner: spec.owner, domain: spec.domain, value: spec.value }
}
/** Compose named read-only fields with a versioned rule. */
export function derive<T extends SampleValue>(
  id: string,
  rule: 'slice@1' | 'add@1',
  inputs: readonly [Ref<T>, ...Ref<T>[]],
  parameters?: Parameters,
): Derived<T>
export function derive<T extends SampleValue = number>(
  id: string,
  rule: string,
  inputs: readonly Ref[],
  parameters?: Parameters,
): Derived<T>
export function derive<T extends SampleValue = number>(
  id: string,
  rule: string,
  inputs: readonly Ref[],
  parameters: Parameters = {},
): Derived<T> {
  return { id, rule, inputs: inputs.map((input) => input.id), parameters: { ...parameters } }
}
type Numeric = Operand<number>
/** Read a point in the source coordinate system at the pinned producer tick. */
export function at<T extends SampleValue>(
  ref: Ref<T>,
  point: { x: Numeric; y?: Numeric; z: Numeric },
): Operation<T> {
  return point.y === undefined
    ? op('vfAtXZ', ref.id, lower(point.x), lower(point.z))
    : op('vfAtXYZ', ref.id, lower(point.x), lower(point.y), lower(point.z))
}
export function reject(
  code: string,
  path: SourcePath,
  context: Record<string, string | number> = {},
): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection', phase: 'compile', path, context }))
}
const quantityUnits: Record<string, Unit> = {
  mass: 'kg',
  massDensity: 'kg/m^3',
  density: 'kg/m^3',
  volume: 'm^3',
  temperature: 'K',
  extinction: '1/m',
  transmittance: 'ratio',
  energy: 'J',
  irradiance: 'W/m^2',
  radiance: 'W/(m^2*sr)',
  velocity: 'm/s',
  impulse: 'N*s',
  force: 'N',
  torque: 'N*m',
  massExtinction: 'm^2/kg',
}
export function convert(from: Unit, to: Unit, path: SourcePath) {
  try {
    return conversion(from, to, path).apply
  } catch {
    return reject('unit', path, { expected: to, actual: from })
  }
}
export function checkMeaning(value: Meaning, path: SourcePath) {
  if (Object.hasOwn(quantityUnits, value.quantity))
    convert(value.unit, quantityUnits[value.quantity], [...path, 'unit'])
  if (
    ['extinction', 'transmittance', 'radiance', 'irradiance'].includes(value.quantity) &&
    (!value.band || !value.basis)
  )
    reject('unit', path)
}
const params = {
  'add@1': z.strictObject({}),
  'slice@1': z.strictObject({ y: z.number(), unit: domainSchema.shape.unit }),
  'density@1': z.strictObject({}),
  'extinction@1': z.strictObject({
    coefficient: z.number().nonnegative(),
    component: name,
    band: name,
    reconstruction: z.literal('uniform'),
  }),
  'transmittance@1': z.strictObject({
    displacement: z.tuple([z.number(), z.number(), z.number()]),
    unit: domainSchema.shape.unit,
    path: name,
    band: name,
    steps: z.int().min(1).max(4096),
  }),
}
export function registry(input: Rules = {}) {
  const rules = new Map<string, PureRule>()
  for (const [id, r] of Object.entries(input)) {
    if (Object.hasOwn(params, id) || !key.safeParse(id).success || typeof r.evaluate !== 'function')
      reject('rule', ['rules', id])
    const signature = z
      .strictObject({ inputs: z.array(meaningSchema).min(1), output: meaningSchema })
      .parse({ inputs: r.inputs, output: r.output })
    for (const v of [...signature.inputs, signature.output]) checkMeaning(v, ['rules', id])
    rules.set(id, freeze({ ...signature, evaluate: r.evaluate }))
  }
  return rules
}
export type Bound = Descriptor & { declaration: FieldDeclaration; sources: readonly string[] }
function infer(
  rule: string,
  p: Parameters,
  args: Bound[],
  path: SourcePath,
  rules: Map<string, PureRule>,
): Descriptor {
  const { domain, value: v } = args[0]
  for (const [i, b] of args.entries())
    if (!sameData(domain, b.domain)) reject('axes', [...path, 'inputs', i])
  const b = args[1]?.value
  const invalid = (kind: string) => reject(kind, [...path, 'inputs'])
  if (Object.hasOwn(params, rule)) {
    const schema = params[rule as keyof typeof params]
    const check = schema.safeParse(p)
    if (!check.success)
      reject('rule', [...path, 'parameters', ...check.error.issues[0].path.map(String)])
    if (args.length !== (['add@1', 'density@1'].includes(rule) ? 2 : 1)) invalid('rule')
  }
  switch (rule) {
    case 'add@1':
      if (b.support !== v.support) invalid('support')
      if (isTemperature(v.unit) || !sameData({ ...b, unit: v.unit }, v)) invalid('unit')
      convert(b.unit, v.unit, path)
      return { domain, value: v }
    case 'slice@1':
      if (domain.axes !== 'xyz') invalid('axes')
      if (v.support !== 'point') invalid('support')
      return { domain: { ...domain, axes: 'xz' }, value: v }
    case 'density@1':
      if (v.support !== 'cellTotal' || b.support !== 'cellTotal') invalid('support')
      if (
        v.quantity !== 'mass' ||
        b.quantity !== 'volume' ||
        v.shape !== 'scalar' ||
        b.shape !== 'scalar'
      )
        invalid('unit')
      return { domain, value: { ...v, unit: 'kg/m^3', quantity: 'density', support: 'cellMean' } }
    case 'extinction@1':
      if (
        !['density', 'massDensity'].includes(v.quantity) ||
        v.shape !== 'scalar' ||
        v.component !== p.component
      )
        invalid('unit')
      if (v.support !== 'cellMean') invalid('support')
      return {
        domain,
        value: {
          ...v,
          unit: '1/m',
          quantity: 'extinction',
          band: p.band as string,
          basis: 'linear',
          support: 'point',
        },
      }
    case 'transmittance@1':
      if (domain.axes !== 'xyz') invalid('axes')
      if (v.quantity !== 'extinction' || v.band !== p.band || v.shape !== 'scalar') invalid('unit')
      if (v.support !== 'point') invalid('support')
      return { domain, value: { ...v, quantity: 'transmittance', unit: 'ratio', support: 'segment' } }
    default: {
      const r = rules.get(rule)
      if (
        !r ||
        !sameData(
          r.inputs,
          args.map((a) => a.value),
        )
      )
        return invalid('rule')
      return { domain, value: r.output }
    }
  }
}
export function resolveFields(fields: FieldDeclaration[], rules: Map<string, PureRule>) {
  const rows = new Map<string, number>()
  const bound = new Map<string, Bound>(),
    active = new Set<string>()
  fields.forEach(({ id }, i) => {
    if (rows.has(id)) reject('schema', ['fields', i, 'id'])
    rows.set(id, i)
  })
  function visit(id: string, at: SourcePath): Bound {
    const known = bound.get(id)
    if (known) return known
    const i = rows.get(id)
    if (i === undefined) return reject('missing', at, { id })
    if (active.has(id)) return reject('cycle', at, { id })
    if (active.size >= 128) return reject('schema', at)
    active.add(id)
    const d = fields[i],
      path = ['fields', i]
    let out: Bound
    if ('owner' in d) {
      checkMeaning(d.value, [...path, 'value'])
      out = { domain: d.domain, value: d.value, declaration: d, sources: [d.id] }
    } else {
      const args = d.inputs.map((key, j) => visit(key, [...path, 'inputs', j]))
      const sources = args.flatMap((a) => a.sources)
      if (d.rule === 'add@1' && new Set(sources).size !== sources.length) reject('overlap', path)
      out = {
        ...infer(d.rule, d.parameters, args, path, rules),
        declaration: d,
        sources: [...new Set(sources)],
      }
    }
    active.delete(id)
    bound.set(id, freeze(out))
    return out
  }
  for (const id of rows.keys()) visit(id, [])
  return bound
}
