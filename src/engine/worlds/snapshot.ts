import { z } from 'zod'
import { lastSimulationTick, ticks } from '../chrono/ticks.js'
import { eventValueSchema } from '../composition/schema.js'
import type { GamePlan } from '../composition/simulation.js'
import { snapshotSchema, type Snapshot } from '../composition/snapshot.js'
import { scopeSchema } from '../context/index.js'
import { sameData, walkData } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'
import { atRate } from './clock.js'
import { externalProcessor } from './processors.js'
import { clockSchema, executionSchema, type LinkedProject, type LinkedWorld } from './definition.js'

const natural = z.int().nonnegative()
const tick = natural.max(lastSimulationTick)
interface SavedSimulation extends Snapshot {}
const simulation: z.ZodType<SavedSimulation> = snapshotSchema
export const savedClockSchema = z.strictObject({
  steps: tick,
  elapsed: tick,
  discarded: natural,
  visible: z.boolean(),
  deferred: natural,
  fraction: natural.max(999999),
  submicro: z.number().min(-0.5).lt(0.5),
  epoch: z.strictObject({ step: tick.positive(), tick: tick.positive() }).optional(),
})
const inputSchema = z.strictObject({
  scene: id.optional(),
  event: id,
  value: eventValueSchema,
  target: z.strictObject({ id, generation: z.uint32().positive() }).optional(),
})
export const worldSnapshotSchema = z.strictObject({
  kind: z.literal('everlight.world'),
  version: z.literal(1),
  profile: z.literal('composition-v1'),
  mode: z.enum(['live', 'prediction']),
  definition: id,
  policy: z.strictObject({
    clock: clockSchema,
    execution: executionSchema,
    capacity: z.int().positive().max(65536),
  }),
  simulation,
  scenes: z.array(z.strictObject({ id, scene: id, origin: tick, simulation })),
  clock: savedClockSchema,
  context: scopeSchema.shape.values.unwrap(),
  inbox: z.array(inputSchema).max(65536),
  status: z.enum(['ready', 'running', 'paused', 'stopped']),
})
export interface WorldSnapshot extends z.output<typeof worldSnapshotSchema> {}
export type WorldInput = z.output<typeof inputSchema>

export function policyOf({ spec: { clock, execution, capacity } }: LinkedWorld) {
  return { clock, execution, capacity }
}

/** Native extensions may own external state even if their save hook returns
 * JSON. A worker or prediction must never inherit such a callback implicitly. */
export function requirePortable(project: LinkedProject, plan: GamePlan, path: SourcePath) {
  const system = externalProcessor(plan.ir)
  if (system || project.customAlgebra)
    throw new EngineFault(
      issue('world.unsupported', {
        phase: 'validation',
        path: [...path, system ? 'processors' : 'algebra'],
        context: { system: system?.id ?? 'algebra', missing: 'composition-v1', committed: false },
      }),
    )
}

function invalid(path: SourcePath): never {
  throw new EngineFault(
    issue('world.snapshot', {
      phase: 'validation',
      kind: 'rejection',
      path,
      context: { committed: false },
    }),
  )
}
export function atSaveField<T>(path: SourcePath, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    const reason = asIssue(error, 'validation', 'world.snapshot')
    throw new EngineFault({
      ...reason,
      phase: 'validation',
      path: [...path, ...reason.path],
      context: { ...reason.context, committed: false },
    })
  }
}

export function readWorldSnapshot(source: unknown): WorldSnapshot {
  return atSaveField([], () => {
    walkData(source, {
      nodes: 4000000,
      depth: 85,
      independent: (p) => p.at(-1) === 'simulation' && (p.length === 1 || p.length === 3),
      table: (p) => p.at(-2) === 'game' && p.at(-1) === 'entities',
    })
    const saved = worldSnapshotSchema.parse(source)
    const { simulation, clock, status, policy, scenes, inbox } = saved
    if (saved.mode === 'prediction' && status !== 'paused' && status !== 'stopped') invalid(['status'])
    const { steps, elapsed, fraction, submicro } = clock
    if (inbox.length > policy.capacity) invalid(['inbox'])
    if (
      status === 'ready' &&
      (steps || elapsed || fraction || submicro || clock.discarded || clock.deferred)
    )
      invalid(['clock'])
    if (elapsed < simulation.tick || steps > simulation.tick || (!steps && simulation.tick))
      invalid(['clock', 'elapsed'])
    const manual = policy.clock.source === 'manual'
    const { epoch } = clock
    if (
      epoch &&
      (epoch.step > steps ||
        epoch.tick < epoch.step ||
        epoch.tick > simulation.tick ||
        (!manual && policy.clock.mode !== 'fixed'))
    )
      invalid(['clock', 'epoch'])
    if (
      (manual || policy.clock.mode === 'fixed') &&
      atRate(steps, policy.clock.hz, epoch) !== simulation.tick
    )
      invalid(['clock', 'steps'])
    if (manual) {
      if (elapsed !== simulation.tick) invalid(['clock', 'elapsed'])
      if (submicro) invalid(['clock', 'submicro'])
      if (clock.deferred) invalid(['clock', 'deferred'])
    }
    if ((manual || policy.execution.catchUp === 'carry') && clock.discarded)
      invalid(['clock', 'discarded'])
    if ((manual || Number.isInteger(policy.clock.scale)) && fraction) invalid(['clock', 'fraction'])
    const seen = new Set<string>()
    for (const [i, place] of scenes.entries()) {
      if (seen.has(place.id)) invalid(['scenes', i, 'id'])
      seen.add(place.id)
      if (place.origin + place.simulation.tick !== simulation.tick) invalid(['scenes', i, 'origin'])
      if (place.simulation.seed !== simulation.seed) invalid(['scenes', i, 'simulation', 'seed'])
    }
    for (const [i, input] of inbox.entries()) {
      if (input.scene && (!seen.has(input.scene) || input.target)) invalid(['inbox', i, 'scene'])
    }
    return saved
  })
}

// Composition also supports snapshots of interrupted simulations. A world
// checkpoint, however, is only published after a complete operation. Check
// the scheduler against its linked triggers without replaying initializers.
function validateTimers(plan: GamePlan, state: Snapshot, ready: boolean, path: SourcePath) {
  if (!ready) {
    if (state.timers.some((timer) => timer.due <= state.tick)) invalid([...path, 'timers'])
    return
  }
  const initial = new Set(state.timers.filter((timer) => timer.due === 0).map((timer) => timer.rule))
  for (const { id, trigger } of plan.graph.rules)
    if (trigger.kind === 'at' && ticks(trigger.time) === 0 && !initial.has(id))
      invalid([...path, 'timers'])
}

export function validateRestore(project: LinkedProject, def: LinkedWorld, saved: WorldSnapshot) {
  if (!sameData(policyOf(def), saved.policy)) invalid(['policy'])
  requirePortable(project, def.plan, ['simulation'])
  const ready = saved.status === 'ready'
  validateTimers(def.plan, saved.simulation, ready, ['simulation'])
  for (const [i, placement] of saved.scenes.entries()) {
    const plan = atSaveField(['scenes', i, 'scene'], () => project.scene(placement.scene))
    requirePortable(project, plan, ['scenes', i, 'simulation'])
    validateTimers(plan, placement.simulation, ready, ['scenes', i, 'simulation'])
  }
}
