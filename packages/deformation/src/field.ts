import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as animation from 'everlight-engine/animation'
import { EngineFault, issue, type Result, type SourcePath } from 'everlight-engine/result'
import type { Vector } from 'everlight-engine/geometry'

export function take<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export function fail(
  code: string,
  path: SourcePath = [],
  phase: 'runtime' | 'compile' = 'runtime',
): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase, path }))
}

export type Fragment = ReturnType<typeof animation.animationCall>
export type SurfaceRef = animation.AnimationRef | Fragment
export const ref = (s: SurfaceRef) => ('ref' in s ? s.ref : s)
export const parents = (...items: SurfaceRef[]): Fragment[] =>
  items.filter((s): s is Fragment => 'ref' in s)
const port = animation.animationRefSchema
export const vec = z.tuple([z.number(), z.number(), z.number()])
const ratio = z.number().min(0).max(1)
export const rowSchema = z.strictObject({
  carry: ratio,
  wall: ratio,
  radial: vec,
  position: vec,
  rest: vec,
})
export type Row = z.infer<typeof rowSchema>
type Terms<T> = { readonly [K in keyof T]: operation.Operation<T[K]> }
export type Field = (
  point: Terms<Row>,
  inputs: Terms<Record<string, any>>,
) => operation.Operation<Vector>
export type Directions =
  | { kind: 'surface'; groups?: readonly string[] }
  | { kind: 'difference'; step: number }
  | { kind: 'columns'; field: operation.Document }
export interface OffsetOptions {
  id: string
  sites: SurfaceRef
  params: Record<string, SurfaceRef>
  directions: Directions
  /** Bind pure authoring queries. Supply the same ports when reopening the saved recipe. */
  ports?: FieldPorts
}
const name = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/)
  .refine((k) => !['points', 'seed', 'tick', 'constructor', 'prototype'].includes(k))
export const optionsSchema = z.strictObject({
  id: z.string().min(1),
  surface: port,
  sites: port,
  params: z.record(name, port),
  field: z.json(),
  directions: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('surface'), groups: z.array(z.string()).optional() }),
    z.strictObject({ kind: z.literal('difference'), step: z.number().positive() }),
    z.strictObject({ kind: z.literal('columns'), field: z.json() }),
  ]),
})
export type Invocation = z.infer<typeof optionsSchema>
export const paramsSchema = (keys: string[]) =>
  Object.fromEntries(
    keys.map((k) => [
      k,
      k === 'width' ? z.number().positive() : k === 'travel' ? vec : z.union([z.number(), vec]),
    ]),
  )
/**
 * Declare one displacement per selected point and return a composable surface.
 * @param options - Unique call id, bound sites, named parameters, direction policy and optional pure query ports.
 * @param field - Build an Operation returning an XYZ delta per point. The site mask scales this delta once.
 * @param surface - A surface input or the fragment produced by an earlier step.
 * @returns An ordered fragment for another offset, a bridge or animation.animationRecipe.
 */
export function offset(options: OffsetOptions, field: Field, surface: SurfaceRef): Fragment {
  const { sites, params, id, directions } = options
  const slots = { ...paramsSchema(Object.keys(params)), points: z.array(rowSchema) }
  const inputs = operation.inputs(slots)
  const expr = operation.collection.map(inputs.points, (r) => {
    const terms = Object.fromEntries(
      Object.keys(rowSchema.shape).map((k) => [k, operation.lookup(r, k as keyof Row)]),
    ) as Terms<Row>
    const u = Object.fromEntries(Object.keys(params).map((k) => [k, inputs[k as keyof typeof inputs]]))
    return field(terms, u)
  })
  const document = take(operation.compile(expr, { inputs: slots, ports: options.ports })).document
  const json = optionsSchema.parse({
    id,
    surface: ref(surface),
    sites: ref(sites),
    params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, ref(v)])),
    directions,
    field: document,
  })
  return animation.animationCall(
    'morph.offset@1',
    json,
    'surface',
    ...parents(surface, sites, ...Object.values(params)),
  )
}

export type FieldPorts = NonNullable<operation.CompileOptions['ports']>
/** A field must keep one output for each original point, in the same order. */
export function linkField(doc: unknown, keys: string[], ports: FieldPorts = {}, columns = false) {
  const inputs = { ...paramsSchema(keys), points: z.array(rowSchema) }
  for (const [k, p] of Object.entries(ports))
    if (p.kind !== 'query' || p.dependencies.reads?.length) fail('morph.field', ['ports', k], 'compile')
  const plan = take(operation.compile(doc as operation.Document, { inputs, ports }))
  const value = plan.document.value
  if (
    !value ||
    typeof value !== 'object' ||
    !('select' in value) ||
    value.select !== 'map' ||
    !value.from ||
    typeof value.from !== 'object' ||
    !('read' in value.from) ||
    value.from.read !== 'input.points'
  )
    fail('morph.field', ['value'], 'compile')
  const walk = (node: unknown, path: SourcePath) => {
    if (!node || typeof node !== 'object') return
    if (
      'select' in node ||
      ('read' in node && ['tick', 'seed', 'input.points'].includes(String(node.read)))
    )
      fail('morph.field', path, 'compile')
    if (
      'op' in node &&
      node.op === 'lookup' &&
      'args' in node &&
      Array.isArray(node.args) &&
      node.args[0]?.read === value.as &&
      !Object.hasOwn(rowSchema.shape, node.args[1])
    )
      fail('morph.field', [...path, 'args', 1], 'compile')
    for (const [k, v] of Object.entries(node)) walk(v, [...path, Array.isArray(node) ? Number(k) : k])
  }
  walk(value.by, ['value', 'by'])
  if (Object.keys(plan.document.views).length) fail('morph.field', ['views'], 'compile')
  const result = z.array(columns ? z.tuple([vec, vec, vec]) : vec)
  return {
    explain: plan.explain,
    run(points: Row[], params: Record<string, unknown>) {
      const rows = result.safeParse(take(operation.execute(plan, { inputs: { ...params, points } })))
      if (!rows.success || rows.data.length !== points.length) fail('morph.field', ['value', 'by'])
      return rows.data
    },
  }
}
