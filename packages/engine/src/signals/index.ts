/**
 * Connect continuous values between systems, with units, rates, blending and range conversion,
 * such as music loudness to gravity.
 * @module
 */
import { checkGameTree } from '../composition/game-tree.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { between, ensure, entity, rule, set, when } from '../composition/dsl.js'
import { compileGame } from '../composition/game-compiler.js'
import { fieldAt, isNumeric, keyOf, placementOf, templatesOf } from '../composition/model.js'
import type { CompileOptions } from '../composition/algebra.js'
import type { Component, Effect, PortContract, PortUse } from '../composition/schema.js'
import { allowsPort, fits, invalid, matchPort, portClocks } from '../composition/ports.js'
import { EngineFault, asIssue, attempt, schemaIssue, issue, type SourcePath } from '../result.js'
import { checkUnit, type Range } from '../units/range.js'
import {
  signalsSchema,
  signalEditSchema,
  type SignalEdit,
  type Signals,
  type Address,
  type Binding,
  type Cadence,
} from './schema.js'
import { lower } from './transform.js'
import { usingPorts } from './ports.js'
export * from './schema.js'
export * from './waveform.js'
export { expose, exposeResult, requiresPorts, requiresPortsResult } from './ports.js'

type Group = {
  clock: Cadence
  first: number
  effects: Effect[]
  origins: (SourcePath | ((path: SourcePath) => SourcePath))[]
  ports: PortUse[]
}
export type SignalLink = Readonly<{
  index: number
  rule: string
  source: string
  sources?: readonly string[]
  target: string
  output: Range
}>

/** Every cadence is one simultaneous ECS rule. A controller with no
 * components runs before the original timers and matches no ECS query. */
export function compileSignals(input: unknown, options: CompileOptions = {}) {
  checkGameTree(input)
  const ir = freeze(signalsSchema.parse(input))
  const columns = new Map<string, Component>()
  const templates = templatesOf(ir.game)
  const register = portClocks()
  for (const [i, row] of ir.game.entities.entries()) {
    if (row.id === ir.id) invalid('signal.duplicate', ['id'], { entity: row.id })
    for (const [j, part] of placementOf(templates, row, ['entities', i]).components.entries()) {
      if (part.port) register(part.port.clock, ['game', 'entities', i, 'components', j, 'port', 'clock'])
      columns.set(row.id + '.' + part.id, part)
    }
  }
  const references = new Map<string, Binding['signal']['source']>()
  const writers = new Set<string>()
  const groups = new Map<string, Group>()
  const links: SignalLink[] = []
  function resolve(
    endpoint: Binding['signal']['source'],
    direction: Exclude<PortContract['direction'], 'both'>,
    path: SourcePath,
  ) {
    const ref: Address = endpoint.ref
    const name = keyOf(ref)
    const part = columns.get(ref.entity + '.' + ref.component)
    if (!part || (part.kind !== 'data' && ref.path))
      invalid('signal.reference', [...path, 'ref'], { ref })
    if (part.kind === 'data') {
      const { type } = fieldAt(part.schema ?? ir.game.types?.[part.id], ref.path)
      if (!type || !isNumeric(type)) invalid('signal.reference', [...path, 'ref'], { ref })
      if (type.unit) checkUnit(endpoint.range.unit, type.unit, [...path, 'range', 'unit'])
      if (type.space && type.space !== endpoint.space)
        invalid('signal.space', [...path, 'space'], { actual: endpoint.space, expected: type.space })
      if (direction === 'input') {
        if (type.immutable || type.computed !== undefined)
          invalid('signal.readOnly', [...path, 'ref'], { component: name })
        if (
          endpoint.range.min < (type.min ?? -Infinity) ||
          endpoint.range.min <= (type.exclusiveMin ?? -Infinity) ||
          endpoint.range.max > (type.max ?? Infinity)
        )
          invalid('signal.bounds', [...path, 'range'], { component: name })
      }
    }
    if (part.port) {
      const published = part.port.direction
      if (!allowsPort(part.port, direction))
        invalid('signal.direction', [...path, 'ref'], {
          component: name,
          published,
          requested: direction,
        })
      matchPort(part.port, endpoint, path)
    }
    return { name, part }
  }
  function declare(name: string, port: Binding['signal']['source'], path: SourcePath) {
    register(port.clock, [...path, 'clock'])
    const previous = references.get(name)
    if (previous) {
      for (const field of ['range', 'space', 'clock'] as const)
        if (!sameData(previous[field], port[field]))
          invalid('signal.contract', [...path, field], { component: name })
    } else references.set(name, port)
  }

  for (const [index, binding] of ir.bindings.entries()) {
    const { target } = binding
    const destination = ['bindings', index, 'target']
    const primary = resolve(binding.signal.source, 'output', ['bindings', index, 'signal', 'source'])
    const to = resolve(target, 'input', destination)
    if (writers.has(to.name)) invalid('signal.writer', [...destination, 'ref'], { component: to.name })
    if (to.part.kind === 'derive')
      invalid('signal.readOnly', [...destination, 'ref'], { component: to.name })
    const { value, output, reads, sourceOf } = lower(binding, index)
    if (to.part.kind === 'component' && to.part.bounds)
      fits(target.range, to.part.bounds, [...destination, 'range'], 'signal.bounds')
    writers.add(to.name)
    const { clock } = target
    let group = groups.get(clock.id)
    if (!group) {
      group = { clock, first: index, effects: [], origins: [], ports: [] }
      groups.set(clock.id, group)
    }
    // Every coordinate contributes a check, followed by one simultaneous
    // write per binding. Keep the path of each effect, including nested reads.
    if (group.effects.length + reads.length + 1 > 64 || groups.size > 128)
      invalid('signal.capacity', destination, { clock: clock.id })
    const sources: string[] = []
    for (const { source, path } of reads) {
      const from = source === binding.signal.source ? primary : resolve(source, 'output', path)
      declare(from.name, source, path)
      sources.push(from.name)
      if (from.part.port) group.ports.push({ ...from.part.port, ref: source.ref, direction: 'output' })
      group.effects.push(
        ensure(between(source.ref, source.range.min, source.range.max), 'signal.outOfRange'),
      )
      group.origins.push(path)
    }
    declare(to.name, target, destination)
    if (to.part.port) group.ports.push({ ...to.part.port, ref: target.ref, direction: 'input' })
    group.effects.push(set(target.ref, value))
    group.origins.push(sourceOf)
    links.push({
      index,
      rule: ir.id + '#' + clock.id,
      source: sources[0],
      ...(sources.length > 1 && { sources }),
      target: to.name,
      output,
    })
  }
  const ordered = [...groups.values()]
  const origins = ordered.map(({ first, origins }) => ({ first, paths: origins }))
  const controller = entity(
    ir.id,
    ordered.map(({ clock, effects, ports }) =>
      rule(clock.id, usingPorts(when(clock.trigger, effects), ports)),
    ),
  )
  function sourcePath(path: SourcePath): SourcePath {
    if (path[0] !== 'entities' || typeof path[1] !== 'number') return ['game', ...path]
    if (path[1] > 0) return ['game', 'entities', path[1] - 1, ...path.slice(2)]
    const group = path[2] === 'rules' && typeof path[3] === 'number' ? origins[path[3]] : undefined
    if (!group) return ['id']
    const effect = path[4] === 'effects' && typeof path[5] === 'number' ? path[5] : undefined
    if (effect === undefined) return ['bindings', group.first, 'target', 'clock']
    const origin = group.paths[effect]
    return typeof origin === 'function' ? origin(path.slice(6)) : (origin?.slice() ?? ['bindings'])
  }
  try {
    const game = compileGame({ ...ir.game, entities: [controller, ...ir.game.entities] }, options)
    return Object.freeze({ ir, game, links: freeze(links) as readonly SignalLink[], sourcePath })
  } catch (error) {
    const cause = asIssue(error, 'compile', 'signal.game')
    throw new EngineFault({ ...cause, path: sourcePath(cause.path) })
  }
}
export const compileSignalsResult = (input: unknown, options?: CompileOptions) =>
  attempt(() => compileSignals(input, options), 'compile', 'signal.invalid')
export type SignalPlan = ReturnType<typeof compileSignals>

export { observeSignal, type SignalObservation } from './observe.js'

// Check the original shape first, but link only the candidate. This lets a
// semantic edit repair a broken unit conversion without ever running it.
export function editSignals(
  input: unknown,
  edit: SignalEdit,
  options: CompileOptions = {},
  record?: (index: number) => void,
): Signals {
  checkGameTree(input)
  const candidate = signalsSchema.parse(input)
  checkTree(edit)
  const parsed = signalEditSchema.safeParse(edit)
  if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['edit']))
  const change = parsed.data
  const rows = candidate.bindings
  if (change.kind === 'add') {
    record?.(rows.length)
    rows.push(change.binding)
  } else {
    const name = keyOf(change.target)
    const matches = (row: Binding) => keyOf(row.target.ref) === name
    const index = rows.findIndex(matches)
    if (index < 0 || rows.findLastIndex(matches) !== index)
      throw new EngineFault(
        issue(index < 0 ? 'signal.missingTarget' : 'signal.ambiguousTarget', {
          kind: 'rejection',
          phase: 'validation',
          path: ['edit', 'target'],
          context: { target: name },
        }),
      )
    record?.(index)
    if (change.kind === 'remove') {
      if (rows.length === 1)
        throw new EngineFault(
          issue('signal.empty', { kind: 'rejection', phase: 'validation', path: ['edit', 'target'] }),
        )
      rows.splice(index, 1)
    } else if (change.kind === 'replace') rows[index] = change.binding
    else if (change.kind === 'source') rows[index].signal.source = change.source
    else rows[index].signal.steps = change.steps
  }
  return compileSignals(candidate, options).ir
}
export const editSignalsResult = (input: unknown, edit: unknown, options?: CompileOptions) =>
  attempt(() => editSignals(input, edit as SignalEdit, options), 'compile', 'signal.edit')
