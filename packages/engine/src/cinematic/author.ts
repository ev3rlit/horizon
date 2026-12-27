/** Read, derive and compose portable cinematic declarations. @module */
import { z } from 'zod'
import { parseDocument, stringify } from 'yaml'
import { snapshot } from './data.js'
import { fail, ok, type Result } from './result.js'

import { definitionSchema, type Definition } from '../camera/definition.js'
export { definitionSchema, defineRig as rig, library, type Definition } from '../camera/definition.js'

const id = definitionSchema.shape.call
const nat = z.int().nonnegative()
const rate = z.tuple([nat.positive(), nat.positive()])
const role = z.strictObject({ contract: id, version: nat.positive(), access: z.literal('read') })
const rigRef = z.strictObject({ id, call: id, v: nat.positive(), target: id, anchor: id })
const section = z.strictObject({
  id,
  rig: id,
  span: z.tuple([nat, nat]),
  entry: z.enum(['start', 'cameraCut', 'continuous']),
})
const use = z.strictObject({
  read: id,
  borrow: z.array(id),
  late: z.enum(['safeView', 'markedProxy', 'failFrame']),
  exit: z.enum(['handoff', 'stop']),
})
const endpoint = z.strictObject({
  owner: id,
  port: id,
  unit: id,
  generation: nat,
  space: id.optional(),
  clock: id.optional(),
})
const link = z.strictObject({
  from: endpoint,
  to: endpoint,
  via: z.enum(['degreesToRadians', 'millimetresToMetres']).optional(),
  priority: z.int().default(0),
  previous: z.number().optional(),
})
const asset = z.strictObject({
  logicalId: z.string().min(1),
  ownerPath: z.array(z.union([z.string(), nat])),
  kind: z.enum(['required', 'conditional', 'fallback', 'edit', 'input']),
  output: z.string().min(1),
  expectedType: z.string().min(1),
  revision: nat,
  role: id,
  span: z.tuple([nat, nat]),
  condition: z.record(z.string(), z.string()).optional(),
  time: z.strictObject({ rate: z.number(), offset: z.number() }).optional(),
  shutter: z.tuple([nat, nat]).optional(),
  feedback: z.strictObject({ reset: nat.optional() }).optional(),
})
const dialogue = z.strictObject({
  id,
  span: z.tuple([nat, nat]),
  text: z.string(),
  speaker: id,
  lookAt: id,
  prop: id,
  mouth: z.array(z.tuple([nat, z.number().min(0).max(1)])),
})
const decision = z.strictObject({
  id,
  at: nat,
  timeout: nat.positive(),
  branches: z
    .array(z.strictObject({ id, required: z.array(id), optional: z.array(id).optional() }))
    .nonempty(),
})
export const sceneSchema = z.strictObject({
  schema: z.literal('cinematic.scene.1'),
  id,
  revision: nat,
  seed: nat.max(4294967295),
  clock: z.strictObject({ id, rate, origin: z.tuple([z.int(), nat.positive()]) }),
  space: z.strictObject({
    id,
    length: z.literal('m'),
    up: z.literal('+Y'),
    forward: z.literal('-Z'),
    handed: z.literal('right'),
  }),
  roles: z.record(id, role),
  rigs: z.array(rigRef),
  sections: z.array(section).nonempty(),
  end: z.strictObject({ at: nat.positive(), pose: id, entry: z.literal('handoff') }),
  uses: z.partialRecord(z.enum(['play', 'watch', 'preview', 'master', 'set']), use),
  connections: z.array(link).default([]),
  definitions: z.array(definitionSchema).default([]),
  tracks: z.array(z.json()).default([]),
  layers: z.array(dialogue).default([]),
  dependencies: z.array(asset).default([]),
  decisions: z.array(decision).default([]),
})
export type Scene = z.output<typeof sceneSchema>
export type Connection = Scene['connections'][number]
export type Format = 'json' | 'yaml' | 'data'
export type Source = {
  scene: Scene
  format: Format
  original?: string
  locations: Record<string, readonly number[]>
}
const ratio = ([a, b]: [number, number]): [number, number] => {
  let x = Math.abs(a),
    y = b
  while (y) {
    const t = x % y
    x = y
    y = t
  }
  return [a / x, b / x]
}

/** Parse data without evaluating source code, rejecting duplicate keys and lossy migrations. */
export function read(
  input: unknown,
  format: Format = typeof input === 'string' ? 'json' : 'data',
): Result<Source> {
  try {
    let raw: unknown = input
    const locations: Source['locations'] = {}
    if (format !== 'data') {
      if (typeof input !== 'string') return fail('schema')
      if (format === 'json') JSON.parse(input)
      const parsed = parseDocument(input, {
        strict: true,
        uniqueKeys: true,
        schema: format === 'json' ? 'json' : 'core',
      })
      if (parsed.errors.length || parsed.warnings.length)
        return fail('schema', [], { offset: parsed.errors[0]?.pos?.[0] ?? 0 }, 'validation')
      raw = parsed.toJS({ maxAliasCount: 0 })
      if (format === 'json') raw = JSON.parse(input)
      if (raw && typeof raw === 'object')
        for (const field of ['rigs', 'sections', 'connections', 'definitions']) {
          const rows = (raw as Record<string, unknown>)[field]
          if (Array.isArray(rows))
            rows.forEach((_, i) => {
              const loc = parsed.getIn([field, i], true) as { range?: readonly number[] } | null
              if (loc?.range) locations[field + '/' + i] = loc.range
            })
        }
    }
    const clean = snapshot(raw)
    if (clean && typeof clean === 'object' && 'schema' in clean && clean.schema !== 'cinematic.scene.1')
      return fail(clean.schema === 'cinematic.draft.1' ? 'migration' : 'version', ['schema'])
    const parsed = sceneSchema.safeParse(clean)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return fail(
        'schema',
        issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key)),
        { reason: issue.code },
        'validation',
      )
    }
    const scene = parsed.data
    scene.clock.rate = ratio(scene.clock.rate)
    scene.clock.origin = ratio(scene.clock.origin)
    return ok(
      snapshot({ scene, format, locations, ...(typeof input === 'string' ? { original: input } : {}) }),
    )
  } catch {
    return fail('schema', [], {}, 'validation')
  }
}
/** Emit canonical scene data and preserve comments on an unmodified same-format round trip. */
export function write(source: Source, format: 'json' | 'yaml' = 'json'): string {
  if (source.format === format && source.original !== undefined) {
    const before = read(source.original, format)
    if (before.ok && JSON.stringify(before.value.scene) === JSON.stringify(source.scene))
      return source.original
  }
  return format === 'json' ? JSON.stringify(source.scene, null, 2) + '\n' : stringify(source.scene)
}
/** Bind a definition just to one placement, preserving the template for other callers. */
export function derive(scene: Scene, rigId: string, definition: Definition): Result<Scene> {
  const index = scene.rigs.findIndex((r) => r.id === rigId)
  if (index < 0) return fail('missing', ['rigs'])
  const rigs = scene.rigs.map((r, i) =>
    i === index ? { ...r, call: definition.call, v: definition.v } : r,
  )
  const definitions = scene.definitions.filter((d) => d.call !== definition.call || d.v !== definition.v)
  if (scene.rigs.some((r, i) => i !== index && r.call === definition.call && r.v === definition.v))
    return fail('conflict', ['rigs', index])
  const next = read({
    ...scene,
    rigs,
    definitions: [...definitions, definition],
    revision: scene.revision + 1,
  })
  return next.ok ? ok(next.value.scene) : next
}
/** Add portable typed port connections. The resulting scene accepts further composition. */
export function compose(scene: Scene, ...connections: Connection[]): Scene {
  return snapshot({ ...scene, connections: [...scene.connections, ...connections] })
}

const conversions = {
  degreesToRadians: ['deg', 'rad', Math.PI / 180],
  millimetresToMetres: ['mm', 'm', 0.001],
} as const
const name = (e: Connection['from']) => e.owner + '.' + e.port
/** Link units and writer priority before topologically ordering same-tick reads. */
export function linkPorts(connections: readonly Connection[]) {
  const writers = new Map<string, number>()
  const endpoints = new Map<string, { spec: Connection['from']; path: (string | number)[] }>()
  for (const [i, c] of connections.entries()) {
    const path = ['connections', i, 'to'],
      ctx = { from: ['connections', i, 'from'] }
    const conversion = c.via && conversions[c.via]
    if (
      conversion
        ? c.from.unit !== conversion[0] || c.to.unit !== conversion[1]
        : c.from.unit !== c.to.unit
    )
      return fail('unit', path, { ...ctx, expected: c.to.unit, actual: c.from.unit }, 'compile')
    for (const key of ['generation', 'space', 'clock'] as const)
      if (c.from[key] !== c.to[key]) return fail(key, path, ctx, 'compile')
    for (const side of ['from', 'to'] as const) {
      const spec = c[side],
        key = name(spec),
        prior = endpoints.get(key)
      const here = ['connections', i, side]
      if (prior) {
        for (const field of ['unit', 'generation', 'space', 'clock'] as const)
          if (prior.spec[field] !== spec[field])
            return fail(field, here, { other: prior.path, port: key }, 'compile')
      } else endpoints.set(key, { spec, path: here })
    }
    const key = name(c.to),
      other = writers.get(key)
    if (other === undefined || connections[other].priority < c.priority) writers.set(key, i)
  }
  const order: number[] = [],
    seen = new Set<string>(),
    stack: string[] = []
  function resolve(key: string): number[] | undefined {
    const index = writers.get(key)
    if (index === undefined || seen.has(key)) return
    if (stack.includes(key)) return [...stack.slice(stack.indexOf(key)), key].map((k) => writers.get(k)!)
    stack.push(key)
    const c = connections[index]
    const cycle = c.previous === undefined ? resolve(name(c.from)) : undefined
    stack.pop()
    if (cycle) return cycle
    order.push(index)
    seen.add(key)
  }
  for (const [key, i] of writers) {
    const twin = connections.findIndex(
      (c, j) => j !== i && name(c.to) === key && c.priority === connections[i].priority,
    )
    if (twin !== -1)
      return fail('writer', ['connections', i, 'to'], { other: ['connections', twin, 'to'] }, 'compile')
    const cycle = resolve(key)
    if (cycle) return fail('cycle', ['connections', i], { cycle }, 'compile')
  }
  return ok(
    snapshot(
      order.map((i) => ({
        index: i,
        from: name(connections[i].from),
        to: name(connections[i].to),
        factor: connections[i].via ? conversions[connections[i].via!][2] : 1,
        ...(connections[i].previous !== undefined ? { initial: connections[i].previous } : {}),
      })),
    ),
  )
}
