import * as z from 'zod'
import { sameData } from '../declarations.js'
import { invalidValue, matchesChange } from './fields.js'
import { constrain } from './modifiers.js'
import { eventValueSchema, scalar, type EventValue } from './schema.js'
import {
  EngineFault,
  issue,
  errorSchema,
  readIssue,
  type EngineIssue,
  type SourcePath,
} from '../result.js'
import type { Action, Instruction, Layout, LocalValue } from './plan.js'
import { sourceOf, suspensionRoutes } from './suspension.js'

const branchState = z.enum(['completed', 'pending', 'previousFailure'])
export type Group = {
  kind: 'parallel'
  action: Action
  payload: EventValue
  op: Extract<Instruction, { kind: 'parallel' }>
  states: z.infer<typeof branchState>[]
  recovery?: Recovery
  done?: Done
}
/** Branches are both completion targets and error boundaries. Both links
 * must point at the same group after a checkpoint or row relocation. */
export type Branch = { kind: 'branch'; group: Group; index: number; parent?: Recovery; failed?: boolean }
export type Recovery =
  | Branch
  | {
      action: Action
      payload: EventValue
      done?: Done
      parent?: Recovery
      trap?: Extract<Instruction, { kind: 'recover' }>
      cause?: EngineIssue
      binding?: LocalValue & { op: Extract<Instruction, { kind: 'withValue' }> }
      failed?: boolean
    }
/** A binding shares the lifetime of a continuation, without handling errors. */
export function activeBinding(frame?: Recovery): LocalValue | undefined {
  for (; frame; frame = frame.parent) if (!('kind' in frame) && frame.binding) return frame.binding
}
export type Done =
  | Branch
  | { kind: 'join'; remaining: number; next: Done }
  | {
      kind: 'next'
      action: Action
      sequence: Extract<Instruction, { kind: 'sequence' }>
      index: number
      payload: EventValue
      done?: Done
      recovery?: Recovery
    }
export type Resume = { owner: string; done: Done; recovery?: Recovery }

const index = z.int().nonnegative()
const path = z
  .array(z.union([index, z.string()]))
  .min(1)
  .max(64)
const link = { action: z.string(), payload: eventValueSchema, done: index.optional() }
const saved = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('parallel'),
    ...link,
    path,
    states: z.array(branchState).min(2).max(64),
    recovery: index.optional(),
  }),
  z.strictObject({ kind: z.literal('branch'), group: index, index: index.max(63) }),
  z.strictObject({ kind: z.literal('join'), remaining: z.int().positive().max(64), next: index }),
  z.strictObject({
    kind: z.literal('next'),
    ...link,
    path,
    index: z.int().positive(),
    recovery: index.optional(),
  }),
  z.strictObject({
    kind: z.literal('binding'),
    ...link,
    path,
    value: scalar,
    parent: index.optional(),
  }),
  z.strictObject({
    kind: z.literal('catch'),
    ...link,
    path: path.optional(),
    cause: errorSchema.optional(),
    parent: index.optional(),
  }),
])
export const flowSchema = z.strictObject({
  nodes: z.array(saved).max(250000),
  waits: z
    .array(z.strictObject({ due: index, owner: z.string(), done: index, recovery: index.optional() }))
    .max(16384),
})
type Flow = z.infer<typeof flowSchema>
type Frame = Done | Recovery | Group
type Pending = { due: number; resume: Resume }

/** Stable rule ID and the instruction path within that rule survive row
 * relocation. Shared continuation IDs preserve parallel join counters. */
export function saveFlow(pending: Pending[], keep?: (rule: string) => boolean): Flow {
  const indices = new Map<Frame, number>()
  const nodes: Flow['nodes'] = []
  const waits: Flow['waits'] = []
  const held = new Map<Frame, boolean>()
  function retained(frame?: Frame): boolean {
    if (!frame || !keep) return true
    if (held.has(frame)) return held.get(frame)!
    const alive =
      'action' in frame
        ? keep(frame.action.id) &&
          retained(frame.done) &&
          retained('kind' in frame ? frame.recovery : frame.parent)
        : retained(frame.kind === 'branch' ? frame.group : frame.next)
    held.set(frame, alive)
    return alive
  }
  function encode(frame: Frame): number {
    const existing = indices.get(frame)
    if (existing !== undefined) return existing
    let node: Flow['nodes'][number]
    if ('action' in frame) {
      const { action, payload, done } = frame
      const common = { action: action.id, payload, ...(done && { done: encode(done) }) }
      if ('kind' in frame && frame.kind === 'parallel') {
        node = {
          kind: 'parallel',
          ...common,
          path: frame.op.path.slice(action.path.length),
          states: [...frame.states],
          ...(frame.recovery && { recovery: encode(frame.recovery) }),
        }
      } else if ('kind' in frame) {
        node = {
          kind: 'next',
          ...common,
          index: frame.index,
          path: frame.sequence.path.slice(action.path.length),
          ...(frame.recovery && { recovery: encode(frame.recovery) }),
        }
      } else if (frame.binding) {
        node = {
          kind: 'binding',
          ...common,
          path: frame.binding.op.path.slice(action.path.length),
          value: frame.binding.value,
          ...(frame.parent && { parent: encode(frame.parent) }),
        }
      } else {
        node = {
          kind: 'catch',
          ...common,
          ...(frame.parent && { parent: encode(frame.parent) }),
          ...(frame.trap && { path: frame.trap.path.slice(action.path.length) }),
          ...(frame.cause && { cause: frame.cause }),
        }
      }
    } else if (frame.kind === 'branch')
      node = { kind: 'branch', group: encode(frame.group), index: frame.index }
    else node = { kind: 'join', remaining: frame.remaining, next: encode(frame.next) }
    const id = nodes.push(node) - 1
    indices.set(frame, id)
    return id
  }
  for (const { due, resume } of pending) {
    const { owner, done, recovery } = resume
    if (keep && (!keep(owner) || !retained(done) || !retained(recovery))) continue
    waits.push({ due, owner, done: encode(done), ...(recovery && { recovery: encode(recovery) }) })
  }
  return { nodes, waits }
}

function invalid(path: SourcePath = []): never {
  throw new EngineFault(issue('runtime.continuation', { phase: 'validation', path: ['flow', ...path] }))
}

function under(path: SourcePath, ancestor: SourcePath) {
  return ancestor.every((part, i) => part === path[i])
}
export function restoreFlow(layout: Layout, flow: Flow, now: number): Pending[] {
  const positions = new Map<Action, ReturnType<typeof suspensionRoutes>>()
  function routes(action: Action) {
    let cached = positions.get(action)
    if (!cached) {
      cached = suspensionRoutes(action)
      positions.set(action, cached)
    }
    return cached
  }
  const frames: Frame[] = []
  const depths: number[] = []
  let depth = 0
  function previous(n: number) {
    const item = frames[n] ?? invalid()
    depth = Math.max(depth, depths[n] + 1)
    if (depth > 128) invalid()
    return item
  }
  function continuation(n: number): Done {
    const item = previous(n)
    return 'kind' in item && item.kind !== 'parallel' ? item : invalid()
  }
  function scope(n?: number): Recovery | undefined {
    if (n === undefined) return
    const item = previous(n)
    return 'kind' in item && item.kind !== 'branch' ? invalid() : item
  }
  const unresolved = new Map<Group, Set<number>>()
  for (const node of flow.nodes) {
    depth = 0
    if (node.kind === 'join')
      frames.push({ kind: 'join', remaining: node.remaining, next: continuation(node.next) })
    else if (node.kind === 'branch') {
      const group = previous(node.group)
      if (!('kind' in group) || group.kind !== 'parallel' || !unresolved.get(group)?.delete(node.index))
        invalid()
      frames.push({ kind: 'branch', group, index: node.index, parent: group.recovery })
    } else {
      const action = layout.actions.get(node.action) ?? invalid()
      const done = node.done === undefined ? undefined : continuation(node.done)
      const payload = node.payload
      const bad = invalidValue(action.fields, payload)
      if (bad !== undefined) invalid(['nodes', frames.length, 'payload', ...bad])
      if (action.change) {
        const { slot, direction } = action.change
        const { before, after } = payload as Record<string, number>
        if (before !== constrain(layout, slot, before))
          invalid(['nodes', frames.length, 'payload', 'before'])
        if (after !== constrain(layout, slot, after))
          invalid(['nodes', frames.length, 'payload', 'after'])
        if (!matchesChange(direction, before, after)) invalid(['nodes', frames.length, 'payload'])
      }
      const recovery = scope(
        node.kind === 'catch' || node.kind === 'binding' ? node.parent : node.recovery,
      )
      const at = (path: SourcePath) =>
        routes(action).at(path, done, recovery) ?? invalid(['nodes', frames.length, 'path'])
      if (node.kind === 'parallel') {
        const op = at(node.path)
        if (op.kind !== 'parallel' || !op.staged || op.body.length !== node.states.length) invalid()
        const group: Group = {
          kind: 'parallel',
          op,
          action,
          payload,
          done,
          states: node.states.slice(),
          recovery,
        }
        unresolved.set(group, new Set(node.states.flatMap((s, i) => (s === 'pending' ? [i] : []))))
        frames.push(group)
      } else if (node.kind === 'next') {
        const sequence = at(node.path)
        if (sequence.kind !== 'sequence' || node.index >= sequence.stages.length) invalid()
        frames.push({
          kind: 'next',
          action,
          sequence,
          index: node.index,
          payload,
          done,
          recovery,
        })
      } else if (node.kind === 'binding') {
        const op = at(node.path)
        if (op.kind !== 'withValue') invalid(['nodes', frames.length, 'path'])
        frames.push({
          action,
          payload,
          done,
          parent: recovery,
          binding: { op, value: node.value, outer: activeBinding(recovery) },
        })
      } else {
        const trap = node.path ? at(node.path) : undefined
        if ((trap && trap.kind !== 'recover') || Boolean(node.cause) === Boolean(trap)) invalid()
        frames.push({
          action,
          payload,
          trap,
          done,
          parent: recovery,
          cause: node.cause && readIssue(node.cause),
        })
      }
    }
    depths.push(depth)
  }
  for (const missing of unresolved.values()) if (missing.size) invalid()
  const claims = new Map<Done, number>()
  function claim(done: Done, field: SourcePath) {
    const n = (claims.get(done) ?? 0) + 1
    if (n > (done.kind === 'join' ? done.remaining : 1)) invalid(field)
    claims.set(done, n)
  }

  for (const [i, frame] of frames.entries()) {
    const field = ['nodes', i]
    if (!('action' in frame)) {
      if (frame.kind === 'join') claim(frame.next, [...field, 'next'])
      continue
    }
    const op =
      'kind' in frame
        ? frame.kind === 'parallel'
          ? frame.op
          : frame.sequence
        : (frame.trap ?? frame.binding?.op)
    if (frame.done) {
      const parent = sourceOf(frame.done)
      if (
        parent.action !== frame.action ||
        !sameData(parent.payload, frame.payload) ||
        (op && !under(op.path, parent.op.path))
      )
        invalid([...field, 'done'])
      // Catch and binding frames reuse an existing continuation.
      if ('kind' in frame) claim(frame.done, [...field, 'done'])
    }
    const outer = 'kind' in frame ? frame.recovery : frame.parent
    if (outer) {
      const parent =
        'kind' in outer ? sourceOf(outer) : { ...outer, op: outer.trap ?? outer.binding?.op }
      if (
        parent.action !== frame.action ||
        !sameData(parent.payload, frame.payload) ||
        (parent.op && op && !under(op.path, parent.op.path))
      )
        invalid([...field, 'kind' in frame ? 'recovery' : 'parent'])
    }
  }
  return flow.waits.map((row, i) => {
    const field = ['waits', i]
    const done = continuation(row.done),
      recovery = scope(row.recovery)
    const parent = sourceOf(done)
    if (row.owner !== parent.action.id) invalid([...field, 'owner'])
    claim(done, [...field, 'done'])
    let scopeRef = recovery
    while (scopeRef && scopeRef !== parent.scope) scopeRef = scopeRef.parent
    if (scopeRef !== parent.scope) invalid([...field, 'recovery'])
    if (!routes(parent.action).allows(parent.op, recovery, row.due, now)) invalid([...field, 'due'])
    return { due: row.due, resume: { owner: row.owner, done, recovery } }
  })
}
