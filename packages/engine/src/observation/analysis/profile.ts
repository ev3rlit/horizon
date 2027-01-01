import { z } from 'zod'
import { snapshot, digest } from '../../cinematic/data.js'
import { attempt } from '../../result.js'
import type { Document } from '../../operation/index.js'
import { reject, type Region, type XY } from './source.js'
import { tailDocument, linkDocument } from './tails.js'

const id = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,95}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k))
const channel = z.strictObject({ quantity: id, unit: z.string().min(1) })
const regionInput = z.strictObject({ quantity: z.literal('indexBox'), dimensions: z.literal(2) })
const point = z.tuple([z.int(), z.int()])
const bounds = z.tuple([point, point])
export const regionSchema = bounds.refine(([a, b]) => a.every((v, i) => v >= 0 && v <= b[i]))
const area = z.union([regionSchema, z.strictObject({ input: id })])
const unary = { id, from: z.tuple([id]) }
const node = z.discriminatedUnion('use', [
  z.strictObject({
    id,
    use: z.literal('pair@1'),
    from: z.tuple([id, id]),
    offset: point,
    outsideRegion: z.boolean().optional(),
  }),
  z.strictObject({ ...unary, use: z.literal('select@1'), region: area }),
  z.strictObject({
    ...unary,
    use: z.literal('tails@1'),
    fraction: point,
    rank: z.enum(['count', 'mass']),
    ties: z.literal('include'),
  }),
  z.strictObject({
    ...unary,
    use: z.literal('operation@1'),
    document: z.strictObject({
      kind: z.literal('operation'),
      version: z.literal(1),
      value: z.json(),
      views: z.record(z.string(), z.json()),
    }),
  }),
  z.strictObject({ ...unary, use: z.literal('correlation@1') }),
  z.strictObject({ ...unary, use: z.literal('network@1'), threshold: z.number() }),
  z.strictObject({ ...unary, use: z.literal('orientation@1'), outsideRegion: z.boolean().optional() }),
  z.strictObject({
    ...unary,
    use: z.literal('lineSupport@1'),
    axis: z.union([z.literal(0), z.literal(1)]),
  }),
  z.strictObject({ ...unary, use: z.literal('seam@1') }),
  z.strictObject({ ...unary, use: z.literal('gradient@1'), outsideRegion: z.boolean().optional() }),
  z.strictObject({ ...unary, use: z.literal('moments@1') }),
  z.strictObject({ ...unary, use: z.literal('spectrum@1'), output: z.enum(['power', 'bands']) }),
  z.strictObject({ ...unary, use: z.literal('histogram@1'), edges: z.array(z.number()).min(2) }),
  z.strictObject({
    ...unary,
    use: z.literal('components@1'),
    threshold: z.number(),
    connectivity: z.union([z.literal(4), z.literal(8)]),
  }),
])
export const profileSchema = z.strictObject({
  schema: z.literal('spatial-profile'),
  version: z.literal(1),
  inputs: z.record(id, z.union([channel, regionInput])),
  nodes: z.array(node),
  outputs: z.record(id, id),
})
const requestSchema = z.strictObject({ profile: profileSchema, features: z.array(id).nonempty() })
export type Profile = z.infer<typeof profileSchema>
export type Node = Profile['nodes'][number]
type Author =
  { slot: string; spec: z.infer<typeof channel> } | { use: Node['use']; args: Author[]; options: object }
type Area = Region | { input: string }
export const input = (slot: string, spec: z.infer<typeof channel>): Author => ({ slot, spec })
const op = (use: Node['use'], args: Author[], options: object = {}): Author => ({ use, args, options })
type Neighborhood = { outsideRegion?: boolean }
export const pair = (
  a: Author,
  b: Author,
  options: Neighborhood & { offset: XY } = { offset: [0, 0] },
) => op('pair@1', [a, b], options)
export const select = (a: Author, region: Area) => op('select@1', [a], { region })
export const tails = (
  a: Author,
  options: { fraction: XY; rank: 'count' | 'mass'; ties: 'include' } = {
    fraction: [1, 5],
    rank: 'count',
    ties: 'include',
  },
) => op('tails@1', [a], options)
export const compute = (a: Author, document: Document) => op('operation@1', [a], { document })
export const correlation = (a: Author) => op('correlation@1', [a])
export const network = (a: Author, threshold: number) => op('network@1', [a], { threshold })
export const orientation = (a: Author, { outsideRegion = true }: Neighborhood = {}) =>
  op('orientation@1', [a], { outsideRegion })
/** Observe how much change on one axis persists across the perpendicular span of a complete ROI. */
export const lineSupport = (a: Author, axis: 0 | 1) => op('lineSupport@1', [a], { axis })
export const seam = (a: Author) => op('seam@1', [a])
/** The region owns output centers. Set outsideRegion to false to forbid borrowing neighboring inputs. */
export const gradient = (a: Author, region?: Area, { outsideRegion = true }: Neighborhood = {}) =>
  op('gradient@1', [region ? select(a, region) : a], { outsideRegion })
export const moments = (a: Author) => op('moments@1', [a])
export const histogram = (a: Author, edges: readonly number[]) => op('histogram@1', [a], { edges })
export const spectrum = (a: Author, output: 'bands' | 'power' = 'bands') =>
  op('spectrum@1', [a], { output })
export const components = (a: Author, threshold: number, connectivity: 4 | 8 = 4) =>
  op('components@1', [a], { threshold, connectivity })

/** Share equivalent subexpressions and preserve the original terms for further composition. */
/**
 * Share identical terms across named outputs. Spread a profile's outputs to extend it.
 * Persist request(profile, features), never a compiled plan or a bound source.
 * @example
 * const height = input('h', { quantity: 'height', unit: 'm' })
 * const survey = profile({ slope: gradient(height), distribution: moments(height) })
 * const plan = compile(request(survey, ['slope']))
 */
export function profile(outputs: Record<string, Author>) {
  const inputs: Profile['inputs'] = Object.create(null),
    nodes: unknown[] = [],
    ids = new Map<string, string>()
  function bind(slot: string, spec: Profile['inputs'][string]) {
    if (inputs[slot] && digest(inputs[slot]) !== digest(spec)) reject('conflict', slot)
    inputs[slot] = spec
    return slot
  }
  function visit(a: Author): string {
    if ('slot' in a) return bind(a.slot, a.spec)
    const content = { use: a.use, from: a.args.map(visit), ...a.options }
    if (
      'region' in content &&
      content.region &&
      typeof content.region === 'object' &&
      'input' in content.region
    )
      bind(String(content.region.input), { quantity: 'indexBox', dimensions: 2 })
    const key = digest(content)
    if (!ids.has(key)) {
      const name = 'n' + ids.size
      nodes.push({ id: name, ...content })
      ids.set(key, name)
    }
    return ids.get(key)!
  }
  const refs = Object.fromEntries(Object.entries(outputs).map(([name, term]) => [name, visit(term)]))
  return snapshot({
    outputs,
    document: profileSchema.parse({
      schema: 'spatial-profile',
      version: 1,
      inputs,
      nodes,
      outputs: refs,
    }),
  })
}
/** Compose gradient orientation, straight-line support and axial autocorrelations at positive grid lags.
 * The numbered axes follow the input context. Retain the sample spacing when interpreting lags. */
export function structure(a: Author, lags: readonly number[] = [1, 2, 4, 8]) {
  const outputs: Record<string, Author> = {
    direction: orientation(a, { outsideRegion: false }),
    lines0: lineSupport(a, 0),
    lines1: lineSupport(a, 1),
  }
  for (const lag of lags) {
    if (!Number.isSafeInteger(lag) || lag <= 0 || Object.hasOwn(outputs, 'lag0_' + lag)) reject('lag')
    outputs['lag0_' + lag] = correlation(pair(a, a, { offset: [lag, 0] }))
    outputs['lag1_' + lag] = correlation(pair(a, a, { offset: [0, lag] }))
  }
  return profile(outputs)
}

export const contrast = () =>
  profile({
    contrast: tails(
      select(
        pair(
          input('h', { quantity: 'height', unit: 'm' }),
          input('v', { quantity: 'ratio', unit: 'normalized' }),
        ),
        { input: 'roi' },
      ),
    ),
  })
export function request(
  p: Profile | ReturnType<typeof profile>,
  features: readonly string[] = Object.keys(p.outputs),
) {
  return snapshot({ profile: 'document' in p ? p.document : p, features: [...features] })
}
type Formula = ReturnType<typeof linkDocument>
function prepare(data: unknown) {
  const { profile: p, features } = requestSchema.parse(snapshot(data))
  if (new Set(features).size !== features.length) reject('duplicate', 'features')
  const byId = new Map<string, Node>(),
    formulas = new Map<string, Formula>()
  for (const n of p.nodes) {
    if (byId.has(n.id) || Object.hasOwn(p.inputs, n.id)) reject('duplicate', n.id)
    byId.set(n.id, n)
  }
  const active = new Set<string>(),
    kinds = new Map<string, string>()
  function validate(name: string): string {
    if (active.has(name)) reject('cycle', name)
    if (kinds.has(name)) return kinds.get(name)!
    if (Object.hasOwn(p.inputs, name)) return 'dimensions' in p.inputs[name] ? 'box' : 'grid'
    const n = byId.get(name) ?? reject('missing', name)
    active.add(name)
    const children = n.from.map(validate)
    let kind = 'feature'
    if (n.use === 'pair@1') {
      if (children.some((x) => x !== 'grid')) reject('type', name)
      kind = 'pair'
    } else if (n.use === 'select@1') {
      if (
        !['grid', 'pair'].includes(children[0]) ||
        ('input' in n.region && validate(n.region.input) !== 'box')
      )
        reject('type', name)
      kind = children[0]
    } else {
      const wantsPair = ['tails@1', 'operation@1', 'correlation@1'].includes(n.use)
      if (children[0] !== (wantsPair ? 'pair' : 'grid')) reject('type', name)
      if (n.use === 'tails@1') {
        const [a, b] = n.fraction
        if (a <= 0 || 2 * a > b) reject('fraction', name)
        if (n.rank === 'count') formulas.set(name, linkDocument(tailDocument(a, b)))
      }
      if (n.use === 'operation@1') formulas.set(name, linkDocument(n.document as Document))
      if (n.use === 'histogram@1' && n.edges.some((v, i) => i && v <= n.edges[i - 1]))
        reject('edges', name)
    }
    active.delete(name)
    kinds.set(name, kind)
    return kind
  }
  for (const n of p.nodes) validate(n.id)
  for (const name of Object.values(p.outputs)) if (validate(name) !== 'feature') reject('output', name)
  const required = new Set<string>(),
    order: Node[] = [],
    seen = new Set<string>()
  function add(name: string) {
    if (seen.has(name)) return
    seen.add(name)
    const n = byId.get(name)
    if (!n) {
      required.add(name)
      return
    }
    n.from.forEach(add)
    if (n.use === 'select@1' && 'input' in n.region) required.add(n.region.input)
    order.push(n)
  }
  for (const name of features) {
    if (!Object.hasOwn(p.outputs, name)) reject('missing', name)
    add(p.outputs[name])
  }
  const document = snapshot({ profile: p, features })
  const plan = Object.freeze({
    document,
    profileKey: digest(p),
    features: document.features,
    required: Object.freeze([...required].sort()),
    nodes: snapshot(order),
  })
  linked.set(plan, formulas)
  return plan
}
const linked = new WeakMap<object, Map<string, Formula>>()
export type Plan = ReturnType<typeof prepare>
export function compile(data: unknown) {
  return attempt(() => prepare(data), 'compile', 'analysis.invalidProfile')
}
export function formulas(plan: Plan) {
  return linked.get(plan) ?? reject('invalidPlan')
}
export function explain(plan: Plan) {
  return plan.nodes.map((n) => ({
    id: n.id,
    use: n.use,
    from: n.from,
    scope: [
      'tails@1',
      'spectrum@1',
      'components@1',
      'operation@1',
      'network@1',
      'seam@1',
      'lineSupport@1',
    ].includes(n.use)
      ? 'global'
      : 'local',
    halo:
      n.use === 'gradient@1' || n.use === 'orientation@1'
        ? 1
        : n.use === 'pair@1'
          ? n.offset.map(Math.abs)
          : 0,
    ...(n.use === 'gradient@1' || n.use === 'orientation@1' || n.use === 'pair@1'
      ? { outsideRegion: n.outsideRegion ?? false }
      : {}),
  }))
}
