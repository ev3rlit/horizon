import { z } from 'zod'
import { id } from '../identifier.js'
import { policySchema } from '../cpu/policy.js'
import { eventValueSchema } from '../composition/schema.js'
import { clockSchema, definitionSchema, projectSchema } from '../worlds/definition.js'
import { worldSnapshotSchema, type WorldSnapshot } from '../worlds/snapshot.js'
import { routeSchema } from '../worlds/routes.js'

export const worldRefSchema = z.strictObject({
  kind: z.literal('ref'),
  target: z.literal('world'),
  id,
  generation: z.int().positive().optional(),
})
export const snapshotRefSchema = z.strictObject({
  kind: z.literal('ref'),
  target: z.literal('snapshot'),
  id,
})
export type WorldRef = z.infer<typeof worldRefSchema>
export type SnapshotRef = z.infer<typeof snapshotRefSchema>

// Partial Zod objects retain inner defaults. Strip those when authoring
// overrides so scale(0.5) never changes an inherited frequency or source.
export const clockEditSchema = z.strictObject({
  hz: clockSchema.shape.hz.removeDefault().optional(),
  source: clockSchema.shape.source.removeDefault().optional(),
  mode: clockSchema.shape.mode.removeDefault().optional(),
  scale: clockSchema.shape.scale.removeDefault().optional(),
})
export const stateSchema = z.enum(['running', 'paused'])
export const instanceSchema = z.strictObject({
  kind: z.literal('world.instance'),
  id,
  definition: id,
  state: stateSchema.optional(),
  clock: clockEditSchema.optional(),
  seed: z.uint32().optional(),
})
export type Instance = z.input<typeof instanceSchema>
export const configureSchema = z.strictObject({
  kind: z.literal('world.configure'),
  target: worldRefSchema,
  state: stateSchema.optional(),
  clock: clockEditSchema.optional(),
})
export type Configure = z.input<typeof configureSchema>
export const patchSchema = z.strictObject({
  baseRevision: z.int().nonnegative(),
  patch: z
    .array(
      z.strictObject({
        op: z.enum(['test', 'replace']),
        path: z
          .string()
          .regex(/^\/instances\/[A-Za-z][A-Za-z0-9_-]{0,63}\/(state|clock(\/(hz|scale|mode|source))?)$/),
        value: z.union([z.number(), z.string(), clockEditSchema]),
      }),
    )
    .min(1)
    .max(4096),
})
export const changeSchema = z.union([configureSchema, patchSchema])
export type Change = z.input<typeof changeSchema>

export const fromSchema = z.strictObject({
  kind: z.literal('event.from'),
  world: worldRefSchema,
  output: id,
})
export const toSchema = z.strictObject({
  kind: z.literal('event.to'),
  world: worldRefSchema,
  event: id,
  target: id.optional(),
  field: id.optional(),
})
export const bindingSchema = routeSchema
  .omit({ output: true, event: true, target: true, field: true })
  .extend({
    kind: z.literal('event.route'),
    from: fromSchema,
    to: toSchema,
  })
export type Binding = z.input<typeof bindingSchema>
export const worldSchema = definitionSchema.extend({ kind: z.literal('world') })
export const sceneSchema = projectSchema.shape.scenes
  .unwrap()
  .element.extend({ kind: z.literal('scene') })
export type World = z.input<typeof worldSchema>
export type Scene = z.input<typeof sceneSchema>

// Short-form numeric and xyz placements are a JSON authoring convenience.
// The linker and execution plan only see the existing Game grammar.
export const compact = z.strictObject({
  kind: z.literal('world'),
  id,
  entities: z.array(
    z.strictObject({
      kind: z.literal('entity'),
      id,
      components: z.record(
        id,
        z.union([
          z.number(),
          z.strictObject({
            x: z.number(),
            y: z.number(),
            z: z.number(),
          }),
        ]),
      ),
    }),
  ),
})
export const declarationSchema = z.strictObject({
  kind: z.literal('runtime'),
  version: z.literal(1),
  executionPolicy: policySchema.optional(),
  contexts: projectSchema.shape.contexts,
  definitions: z.array(z.union([worldSchema, compact])).min(1),
  scenes: z.array(sceneSchema).default([]),
  instances: z.union([z.array(instanceSchema), z.record(id, instanceSchema)]),
  routes: z.array(bindingSchema).default([]),
})
export type Declaration = z.input<typeof declarationSchema>

export const placementSchema = z.strictObject({ kind: z.literal('scene.place'), id, scene: id })
const placed = { placement: id, generation: z.int().positive().optional() }
const target = { kind: z.literal('operation'), target: worldRefSchema }
const checkpoint: z.ZodType<WorldSnapshot> = worldSnapshotSchema
export const advanceSchema = z.strictObject({
  kind: z.literal('operation'),
  op: z.literal('runtime.advance'),
  seconds: z.number().nonnegative(),
  source: z.enum(['virtual', 'realtime']),
})
const actionSchema = z.discriminatedUnion('op', [
  z.strictObject({
    ...target,
    op: z.enum(['world.start', 'world.pause', 'world.resume', 'world.stop', 'world.dispose']),
  }),
  z.strictObject({ ...target, op: z.literal('world.step'), count: z.int().positive().max(1_000_000) }),
  z.strictObject({
    ...target,
    op: z.literal('event.post'),
    event: id,
    value: eventValueSchema,
    entity: id.optional(),
  }),
  z.strictObject({ ...target, op: z.literal('scene.load'), placement: placementSchema }),
  z.strictObject({ ...target, op: z.literal('scene.unload'), ...placed }),
  z.strictObject({
    ...target,
    op: z.literal('scene.post'),
    ...placed,
    event: id,
    value: eventValueSchema,
  }),
  z.strictObject({ ...target, op: z.literal('snapshot.capture'), slot: id.optional() }),
  z.strictObject({
    kind: z.literal('operation'),
    op: z.literal('snapshot.restore'),
    source: z.union([snapshotRefSchema, checkpoint]),
    instance: instanceSchema,
  }),
  z.strictObject({
    kind: z.literal('operation'),
    op: z.literal('snapshot.forget'),
    source: snapshotRefSchema,
  }),
  advanceSchema,
])
export type Action = z.infer<typeof actionSchema>
export type Operation =
  | Action
  | Readonly<{
      kind: 'operation'
      op: 'sequence' | 'parallel'
      operations: readonly Operation[]
    }>
export const operationSchema: z.ZodType<Operation> = z.lazy(() =>
  z.discriminatedUnion('op', [
    actionSchema,
    z.strictObject({
      kind: z.literal('operation'),
      op: z.enum(['sequence', 'parallel']),
      operations: z.array(operationSchema).max(4096),
    }),
  ]),
)
export const querySchema = z.discriminatedUnion('op', [
  z.strictObject({
    kind: z.literal('query'),
    op: z.enum(['world.inspect', 'world.profile', 'world.trace', 'world.graph']),
    target: worldRefSchema,
  }),
  z.strictObject({
    kind: z.literal('query'),
    op: z.literal('world.metrics'),
    target: worldRefSchema,
    processor: id.optional(),
  }),
  z.strictObject({
    kind: z.literal('query'),
    op: z.literal('snapshot.read'),
    source: snapshotRefSchema,
  }),
  z.strictObject({
    kind: z.literal('query'),
    op: z.enum(['runtime.observe', 'runtime.declaration', 'runtime.stats']),
  }),
])
export type Query = z.infer<typeof querySchema>

export const requestSchema = z.discriminatedUnion('verb', [
  z.strictObject({ verb: z.literal('apply'), change: changeSchema }),
  z.strictObject({ verb: z.literal('execute'), operation: operationSchema }),
  z.strictObject({ verb: z.literal('query'), query: querySchema }),
  z.strictObject({ verb: z.literal('observe') }),
])
export type Request = z.output<typeof requestSchema>
