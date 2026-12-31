import * as z from 'zod'
import { lastSimulationTick } from '../chrono/ticks.js'
import { invalidValue } from './fields.js'
import { occurrences } from './frequency.js'
import { checkSnapshotTree, checkGameTree } from './game-tree.js'
import { sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { gameSchema, replaySchema, scalar, storedChangeSchema, id, operationOptions } from './schema.js'
import { flowSchema, restoreFlow, saveFlow } from './continuation.js'
import { modifierSchema, constrain, type Modifier } from './modifiers.js'
import { draws, ticks, instructionsIn, type Layout, type Instruction } from './plan.js'

const integer = z.int().nonnegative()
const generation = z.uint32().positive()
export const snapshotSchema = z.strictObject({
  kind: z.literal('everlight.snapshot'),
  version: z.literal(1),
  game: gameSchema,
  commandSequence: integer.max(Number.MAX_SAFE_INTEGER - 1).optional(),
  commitSequence: integer.max(Number.MAX_SAFE_INTEGER - 1).optional(),
  processors: z
    .array(z.strictObject({ id, version: generation, state: operationOptions }))
    .min(1)
    .max(64)
    .optional(),
  tick: integer.max(lastSimulationTick),
  seed: z.uint32(),
  inputs: replaySchema,
  cursor: integer,
  revision: generation,
  generations: z.array(generation),
  births: z.array(generation),
  base: z.array(scalar),
  data: z.array(storedChangeSchema).min(1).optional(),
  causes: z.array(z.string()),
  modifiers: z
    .array(z.strictObject({ slot: integer, layers: z.array(modifierSchema).min(1).max(16384) }))
    .max(16384),
  streams: z.array(z.strictObject({ rule: z.string(), state: z.int32() })),
  timers: z.array(z.strictObject({ rule: z.string(), due: integer, origin: integer.optional() })),
  flow: flowSchema,
})
export type Snapshot = z.infer<typeof snapshotSchema>
export function readSnapshot(input: unknown) {
  checkSnapshotTree(input)
  const saved = snapshotSchema.parse(input)
  checkGameTree(saved.game)
  return saved
}
function invalid(path: SourcePath, code = 'snapshot.invalid'): never {
  throw new EngineFault(issue(code, { path, phase: 'validation' }))
}

/** Only inspect the linked rules that claim to have consumed randomness
 * or supplied a live modifier. Do not invoke primitive implementations. */
function provenance(layout: Layout) {
  type Boost = Extract<Instruction, { kind: 'boost' }>
  type Source = { random: boolean; layers: Map<string, Boost> }
  const sources = new Map<string, Source>()
  function key(slot: number, id: string | undefined, pulse: boolean, duration: number | string) {
    return [slot, id ?? '', pulse, duration].join(':')
  }
  function source(rule: string) {
    const program = layout.actions.get(rule)
    if (!program) return
    let origin = sources.get(rule)
    if (!origin) {
      origin = { random: false, layers: new Map() }
      for (const op of instructionsIn(program.instructions)) {
        if (draws(op)) origin.random = true
        if (op.kind === 'boost') {
          const duration = op.policy?.mode.kind === 'refresh' ? 'refresh' : op.duration
          origin.layers.set(key(program.links[op.operand], op.policy?.id, op.pulse, duration), op)
        }
      }
      sources.set(rule, origin)
    }
    return origin
  }
  return {
    random: (rule: string) => source(rule)?.random,
    layer(slot: number, m: Modifier) {
      const layers = source(m.rule)?.layers
      // Refresh retains the initial source and curve. A second rule may
      // have renewed it for a different duration and since been removed.
      return (
        layers?.get(key(slot, m.id, m.pulse, m.end - m.start)) ??
        layers?.get(key(slot, m.id, m.pulse, 'refresh'))
      )
    },
  }
}

/** Validate all references against the linked plan before publishing any state.
 * Snapshots are persisted game data, not an authorization mechanism. */
export function unpack(layout: Layout, s: Snapshot) {
  if (!sameData(s.game, layout.ir)) invalid(['game'], 'snapshot.plan')
  const now = s.tick
  if (s.cursor > s.inputs.length) invalid(['cursor'])
  for (const [i, item] of s.inputs.entries()) {
    if (i < s.cursor ? ticks(item.at) > now : ticks(item.at) < now) invalid(['cursor'])
    if (i >= s.cursor) {
      const actions = layout.actionsFor(item.event, item.entity)
      if (!actions) invalid(['inputs', i])
      const bad = invalidValue(actions[0].fields, item.value)
      if (bad !== undefined) invalid(['inputs', i, 'value', ...bad])
    }
  }
  const generations = new Map<string, number>()
  if (s.generations.length !== s.game.entities.length) invalid(['generations'])
  for (const [i, { id }] of s.game.entities.entries()) {
    if (s.generations[i] > s.revision) invalid(['generations', i])
    generations.set(id, s.generations[i])
  }
  for (const key of ['base', 'causes', 'births'] as const)
    if (s[key].length !== layout.canonical.length) invalid([key])
  // A snapshot numbers its columns densely. The live slots can have gaps.
  const slots = layout.canonical
  const derived = new Set(layout.steps.flatMap((step) => (step?.kind === 'derive' ? [step.slot] : [])))
  const fixed = new Set<number>()
  for (const [i, value] of s.base.entries()) {
    const slot = slots[i]
    const field = layout.sources.get(layout.names[slot])!
    if (field.schema.immutable) {
      fixed.add(slot)
      // A creation expression may depend on another field that changed
      // after creation. Never run the initializer during restoration.
      if (field.initial !== undefined && value !== field.initial) invalid(['base', i])
    }
    if (
      constrain(layout, slot, value) !== value ||
      (derived.has(slot) && value !== layout.initial[slot])
    )
      invalid(['base', i])
    const entity = layout.names[slot].split('.')[0]
    if (s.births[i] > s.revision || s.births[i] < generations.get(entity)!) invalid(['births', i])
  }
  const origin = provenance(layout)
  const streams = new Map<string, number>()
  for (const [i, { rule, state }] of s.streams.entries()) {
    if (!origin.random(rule) || streams.has(rule)) invalid(['streams', i, 'rule'])
    streams.set(rule, state)
  }
  const modifiers = new Map<number, Modifier[]>()
  let count = 0
  for (const [i, { slot: column, layers }] of s.modifiers.entries()) {
    const slot = slots[column]
    if (slot === undefined || derived.has(slot) || fixed.has(slot) || modifiers.has(slot))
      invalid(['modifiers', i, 'slot'])
    count += layers.length
    if (count > 16384) invalid(['modifiers'])
    const target = layout.names[slot].split('.')[0]
    const stacked = new Map<string, number>()
    for (const [j, m] of layers.entries()) {
      const path = ['modifiers', i, 'layers', j]
      if (m.start > now || m.end <= now || m.end - m.start > 86400e6 || m.generation > s.revision)
        invalid(path)
      if (m.owner !== (m.targetOwned ? target : m.source) || (m.targetOwned && !m.id))
        invalid([...path, 'owner'])
      if (m.rule.split('#')[0].split('/').at(-1) !== m.source) invalid([...path, 'rule'])
      const op = origin.layer(slot, m)
      const current =
        m.generation === generations.get(m.source) && layout.actions.get(m.rule)?.entity === m.source
      // An older, target-owned layer may survive a despawn or relation edit.
      if (m.targetOwned && m.generation < s.revision && (!current || !op)) continue
      if (!current || !op || (op.policy?.owner === 'target') !== m.targetOwned)
        invalid([...path, 'rule'])
      if (m.id && op.policy) {
        const mode = op.policy.mode
        const size = (stacked.get(m.id) ?? 0) + 1
        if (size > (mode.kind === 'stack' ? mode.limit : 1)) invalid([...path, 'id'])
        stacked.set(m.id, size)
      }
    }
    modifiers.set(slot, layers)
  }
  const due = new Map<string, Snapshot['timers'][number]>()
  for (const [i, timer] of s.timers.entries()) {
    if (timer.due < now || due.has(timer.rule)) invalid(['timers', i])
    due.set(timer.rule, timer)
  }
  const timers = layout.timers.flatMap((timer) => {
    const key = timer.action.id,
      entry = due.get(key)
    if (timer.deadline !== undefined) {
      if (entry?.origin !== undefined) invalid(['timers'])
      due.delete(key)
      return [{ ...timer, first: entry?.due ?? Infinity }]
    }
    if (!entry) {
      if (timer.period || timer.first > now) invalid(['timers'])
      return []
    }
    due.delete(key)
    const { due: first, origin } = entry
    if (timer.frequency) {
      if (origin === undefined || origin > now || (s.revision === 1 && origin !== 0)) invalid(['timers'])
      const at = first - origin
      // When an earlier timer failed, an unconsumed sibling can still
      // be due now. In all other cases this must be the very next beat.
      const before = occurrences(timer.frequency, at - 1)
      if (
        occurrences(timer.frequency, at) !== before + 1 ||
        (first > now && occurrences(timer.frequency, now - origin) !== before)
      )
        invalid(['timers'])
      return [{ ...timer, first, origin }]
    }
    if (origin !== undefined || first < timer.first || first > now + (timer.period || timer.first))
      invalid(['timers'])
    // A newly attached timer uses its own activation time as its origin.
    if (
      s.revision === 1 &&
      (timer.period ? (first - timer.first) % timer.period !== 0 : first !== timer.first)
    )
      invalid(['timers'])
    return [{ ...timer, first }]
  })
  if (due.size) invalid(['timers'])
  const pending = restoreFlow(layout, s.flow, now)
  if (!sameData(saveFlow(pending), s.flow)) invalid(['flow'], 'runtime.continuation')
  // Held modifiers and derived columns are evaluated by the candidate
  // simulation. Never trust the checkpoint's heap as the source of truth.
  function checkDeadlines(values: Float64Array) {
    if (!layout.deadlines.size) return
    for (const { deadline, first } of timers) {
      if (deadline === undefined) continue
      const tick = values[deadline]
      if (!Number.isSafeInteger(tick) || tick < 0) invalid(['timers'])
      // One sibling can already have run at this very instant.
      if (tick === now && now > 0 && first === now) continue
      if (first !== (tick > now ? tick : Infinity)) invalid(['timers'])
    }
  }
  return { generations, streams, modifiers, count, pending, timers, checkDeadlines }
}
