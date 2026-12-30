import { z } from 'zod'
import type { CompileOptions } from '../composition/algebra.js'
import { gameSchema, type Game } from '../composition/schema.js'
import type { GamePlan } from '../composition/simulation.js'
import { compileWorldGame } from './processors.js'
import { freeze, walkData } from '../declarations.js'
import { routeSchema } from './routes.js'
import { compileContexts, contextSchema, scopeSchema, type ContextProgram } from '../context/index.js'
import { openContext } from './contexts.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'

export const clockSchema = z.strictObject({
  source: z.enum(['virtual', 'realtime', 'manual']).default('virtual'),
  mode: z.enum(['fixed', 'variable']).default('fixed'),
  hz: z.int().min(1).max(1_000_000).default(60),
  scale: z.number().min(0).max(1000).multipleOf(0.000001).default(1),
})
export const executionSchema = z.strictObject({
  priority: z.int().default(0),
  visibility: z.enum(['always', 'visible']).default('always'),
  maxSteps: z.int().min(1).max(1_000_000).default(10000),
  backgroundSteps: z.int().nonnegative().optional(),
  budgetMs: z.number().positive().optional(),
  catchUp: z.enum(['carry', 'discard']).default('carry'),
})
export type ClockPolicy = z.infer<typeof clockSchema>
// Naming these structural types keeps the game grammar in a single declaration
// instead of inlining it at every nested game or scene in the published SDK.
export interface GameData extends Game {}
export interface GameSource extends z.input<typeof gameSchema> {}
const game: z.ZodType<GameData, GameSource> = gameSchema
export const definitionSchema = z.strictObject({
  id,
  game,
  context: scopeSchema.shape.values.default({}),
  scenes: z.array(z.strictObject({ id, scene: id })).default([]),
  assets: z.array(id).default([]),
  clock: clockSchema.prefault({}),
  execution: executionSchema.prefault({}),
  origin: z.strictObject({ base: id, replaced: z.array(z.enum(['clock', 'execution'])) }).optional(),
  capacity: z.int().min(1).max(65536).default(256),
})
const contexts: z.ZodType<ContextProgram> = contextSchema
export const projectSchema = z.strictObject({
  version: z.literal(1),
  contexts: contexts.prefault({ version: 1, inputs: [] }),
  routes: z.array(routeSchema).default([]),
  scenes: z.array(z.strictObject({ id, game })).default([]),
  definitions: z.array(definitionSchema).min(1),
})
export type WorldDefinition = z.input<typeof definitionSchema>
export type WorldProject = Omit<z.input<typeof projectSchema>, 'contexts'> & {
  contexts?: ContextProgram
}
export type LinkedWorld = {
  readonly spec: z.output<typeof definitionSchema>
  readonly plan: GamePlan
  readonly source: SourcePath
}

export function compileError(code: string, path: SourcePath): never {
  throw new EngineFault(issue('world.' + code, { phase: 'compile', path }))
}

export function atPath<T>(path: SourcePath, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    const problem = asIssue(error, 'compile', 'world.invalid')
    throw new EngineFault({ ...problem, path: [...path, ...problem.path] })
  }
}

export function linkWorlds(input: unknown, options?: CompileOptions) {
  walkData(input, {
    independent: (path) => path.length === 3 && path[2] === 'game',
    table: (path) => path.length === 4 && path[2] === 'game' && path[3] === 'entities',
  })
  return linkValidated(freeze(atPath([], () => projectSchema.parse(input))), options)
}

/** Internal entry for the two parsers. Callers must supply detached, frozen
 * schema output. Linking still checks every semantic and domain invariant. */
export function linkValidated(ir: z.output<typeof projectSchema>, options?: CompileOptions) {
  const scenes = new Map<string, GamePlan>()
  for (const [i, scene] of ir.scenes.entries()) {
    if (scenes.has(scene.id)) compileError('duplicate', ['scenes', i, 'id'])
    scenes.set(
      scene.id,
      atPath(['scenes', i, 'game'], () => compileWorldGame(scene.game, options)),
    )
  }
  function scene(key: string) {
    return scenes.get(key) ?? compileError('scene', ['scenes', key])
  }
  const contextPlan = atPath(['contexts'], () => compileContexts(ir.contexts))
  const check = contextPlan.create({ scopes: [{ id: 'runtime', kind: 'runtime' }] })
  const worlds = new Map<string, LinkedWorld>()
  try {
    for (const [i, spec] of ir.definitions.entries()) {
      const source = freeze(['definitions', i])
      if (worlds.has(spec.id)) compileError('duplicate', [...source, 'id'])
      atPath([...source, 'context'], () => openContext(check, i, spec.context, [])).dispose()
      const placements = new Set<string>()
      for (const [index, item] of spec.scenes.entries()) {
        if (!scenes.has(item.scene)) compileError('scene', [...source, 'scenes', index, 'scene'])
        if (placements.has(item.id)) compileError('duplicate', [...source, 'scenes', index, 'id'])
        placements.add(item.id)
      }
      const plan = atPath([...source, 'game'], () => compileWorldGame(spec.game, options))
      worlds.set(spec.id, Object.freeze({ spec, plan, source }))
    }
  } finally {
    check.dispose()
  }
  function definition(name: string) {
    const entry = worlds.get(name)
    if (!entry) compileError('definition', ['definitions', name])
    return entry
  }
  const routes = new Map<string, z.output<typeof routeSchema>>()
  for (const [i, rule] of ir.routes.entries()) {
    const invalid = (field: string) => compileError('route', ['routes', i, field])
    if (routes.has(rule.id)) invalid('id')
    const sender = worlds.get(rule.from) ?? invalid('from')
    const target = worlds.get(rule.to) ?? invalid('to')
    if (!sender.plan.graph.rules.some((row) => row.emits.includes(rule.output))) invalid('output')
    if (rule.target && !target.plan.ir.entities.some((entity) => entity.id === rule.target))
      invalid('target')
    if (!target.plan.accepts(rule.event, rule.target)) invalid('event')
    const fields = target.plan.fieldsFor(rule.event)
    if (fields ? fields.length !== 1 || fields[0].id !== rule.field : rule.field !== undefined)
      invalid('field')
    if ((rule.min ?? -Infinity) > (rule.max ?? Infinity)) invalid('max')
    routes.set(rule.id, rule)
  }
  return Object.freeze({
    ir,
    definition,
    scene,
    contextPlan,
    customAlgebra: Boolean(options?.algebra),
    // Physical options stay out of the portable declaration and semantic hash.
    executionOptions: freeze(
      structuredClone({
        ...(options?.optimizations && { optimizations: options.optimizations }),
        ...(options?.telemetry && { telemetry: options.telemetry }),
      }),
    ),
    route: (name: string) => routes.get(name),
  })
}
export type LinkedProject = ReturnType<typeof linkWorlds> & {
  /** The session-specific temporary allowance never enters the project IR. */
  readonly broadcastBytes?: number
}

/** Derive a serializable definition. The source need not travel with its
 * variant, but tools can still point to the sections that were changed. */
export function deriveWorld(
  base: WorldDefinition,
  name: string,
  changes: Pick<WorldDefinition, 'clock' | 'execution'>,
): WorldDefinition {
  walkData([base, changes])
  const replaced = Object.keys(changes)
  return freeze(
    definitionSchema.parse({
      ...base,
      id: name,
      clock: { ...base.clock, ...changes.clock },
      execution: { ...base.execution, ...changes.execution },
      origin: { base: base.id, replaced },
    }),
  )
}
