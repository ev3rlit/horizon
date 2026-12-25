import { freeze } from '../declarations.js'
import { clock } from './calculation.js'
import { checkedData } from './data.js'
import { functionsOf } from './function-link.js'
import { gameWorkBudget } from './game-tree.js'
import {
  bindPorts,
  fitsOrder,
  indexLimit,
  instructionsIn,
  linkGame,
  linker,
  namesEntity,
  orderOf,
  planOf,
  pulsedSlots,
  rowLimit,
  sealer,
  type Action,
  type Initializer,
  type Layout,
  type NamedQuery,
  type Propagation,
  type Reaction,
  type Row,
  type RuleInfo,
  type Store,
} from './plan.js'
import { forkRelations, type Edge } from './relations.js'
import { EngineFault } from '../result.js'
import type { Entity } from './schema.js'
import {
  assign,
  cut,
  discard,
  exclude,
  include,
  insert,
  Journal,
  lowerBound,
  Overlay,
  OverlaySet,
} from './tables.js'

/** Why an edit has to link the whole game again. The full linker remains the
 * reference: it also produces every compile error of a refused edit. */
export type RelinkReason = 'definitions' | 'processor' | 'size' | 'unsupported' | 'refused' | 'fault'
export class Relink extends Error {
  constructor(
    readonly reason: RelinkReason,
    cause?: unknown,
  ) {
    super(reason, { cause })
  }
}

/** The part of a structural edit that a plan has to know. */
export type Delta = {
  /** Rows that existed before the edit and end with it, in removal order. */
  removed: ReadonlySet<string>
  /** Surviving rows with another set of components or relations. */
  changed: ReadonlyMap<string, Entity>
  added: ReadonlyMap<string, Entity>
  /** Components that start again, as "entity.component". */
  reset: ReadonlySet<string>
}
export type Revision = {
  /** Linked by this edit, in document order. */
  rows: Row[]
  added: Row[]
  /** Slots of columns that did not exist before this edit. */
  fresh: ReadonlySet<number>
  /** Slots whose columns ended. They are reused after the commit. */
  released: ReadonlySet<number>
  /** Rules that ended, or restarted because their operands changed. */
  ended: ReadonlySet<string>
  /** Rules that were compiled again without losing their schedule. */
  rebound: ReadonlySet<string>
  initializers: Initializer[]
  commit(): void
  rollback(): void
}
export type RevisableLayout = Layout & { revise(delta: Delta): Revision }

// Nodes of the reactive graph as integers: a column is its slot, a rule with
// a reactive trigger is a negative number, and the clock is a root of its own.
const clockNode = -1
const nodeOf = (step: number) => -2 - step
const stepOfNode = nodeOf
const spare = 8

/** A private copy of a plan that can be edited in place. Its tables overlay
 * the original, and all compiled code is shared. */
export function revisable(origin: Layout): RevisableLayout {
  const { header, link: source, parts } = origin
  const { game } = source
  const functions = functionsOf(header)
  const survey = (entity: Entity, serial: number) =>
    link.survey(functions?.entity(entity, serial) ?? entity, serial, entity)
  const base = source.store
  const journal = new Journal()
  const over = <K, V>(table: Pick<Map<K, V>, 'get' | 'has'>) => new Overlay(table, journal)
  const store: Store = {
    ...base,
    journal,
    rows: over(base.rows),
    list: base.list.slice(),
    members: new OverlaySet(base.members, journal),
    columns: new Map(Array.from(base.columns, ([id, rows]) => [id, rows.slice()])),
    sources: over(base.sources),
    stored: over(base.stored),
    references: new Set(base.references),
    types: over(base.types),
    cells: over(base.cells),
    paths: over(base.paths),
    writable: new OverlaySet(base.writable, journal),
    constraints: over(base.constraints),
    published: new Map(base.published),
    slots: over(base.slots),
    names: base.names.slice(),
    bounds: base.bounds.slice(),
    initial: base.initial.slice(),
    actions: over(base.actions),
    policies: over(base.policies),
    namedRules: new OverlaySet(base.namedRules, journal),
    links: over(base.links),
    events: new Map(
      Array.from(base.events, ([name, { broadcast, targets, ...routes }]) => [
        name,
        { ...routes, broadcast: broadcast?.slice(), targets: over(targets) },
      ]),
    ),
    deadlines: new Map(Array.from(base.deadlines, ([slot, alarms]) => [slot, alarms.slice()])),
    observedChanges: new Map(base.observedChanges),
    ranges: base.ranges.slice(),
    limits: base.limits.slice(),
    queries: base.queries.map((query) => ({ ...query, candidates: new Map(query.candidates) })),
  }
  const { rows, list, columns, slots, names, events, queries } = store
  const link = linker(game, store, {
    registry: source.registry,
    settings: source.settings,
    capture: source.capture,
  })
  const { graph, reactions } = link
  const relationships = forkRelations(
    parts.relationships,
    link.dataScope,
    store.links,
    store.stored,
    journal,
  )
  link.relate(relationships)
  const steps: (Reaction | undefined)[] = parts.steps.slice()
  const dependents = parts.dependents.slice()
  const flow = {
    sequence: parts.sequence,
    positions: parts.positions,
    temporal: parts.temporal.slice(),
    /** Live steps in the sequence. */
    count: parts.sequence.length,
  }
  const policyUsers = new Map<string, number>()
  const freeSlots: number[] = [],
    freeSteps: number[] = []

  // Document order of a column, and the last input that decides when it runs.
  const labels: number[] = new Array(names.length).fill(0)
  const depths: number[] = new Array(names.length).fill(0)
  const lasts: number[] = new Array(names.length).fill(clockNode)
  /** The derived step of a column, or -1 for stored state. */
  const derivedBy: number[] = new Array(names.length).fill(-1)
  const stepLabels: number[] = []
  const stepDepths: number[] = []
  const stepLasts: number[] = []
  const inputs: number[][] = []
  const outputs: number[][] = []
  const writers = new Map<number, number[]>()
  const pulses = new Map<number, number>()
  /** Rules that read a column without waking on it. */
  const samplers = new Map<number, number[]>()
  const storage = new Map<string, number[]>()
  /** Rows compiled against another row's columns, or against its links. */
  const referrers = new Map<string, Set<string>>()
  const counters = new Map<string, Set<string>>()
  const matched = game.systems.map(() => 0)
  const columnName = (name: string) => name.slice(name.indexOf('.') + 1)
  const labelOf = (slot: number) => labels[slot]

  function put(table: Map<number, number[]>, key: number, step: number) {
    assign(table, key, [...(table.get(key) ?? []), step], journal)
  }
  function take(table: Map<number, number[]>, key: number, step: number) {
    const rest = table.get(key)?.filter((item) => item !== step)
    if (rest?.length) assign(table, key, rest, journal)
    else discard(table, key, journal)
  }
  function relate(index: Map<string, Set<string>>, key: string, row: string) {
    const group = index.get(key)
    if (group) include(group, row, journal)
    else assign(index, key, new Set([row]), journal)
  }

  const depth = (node: number) =>
    node === clockNode ? 0 : node < 0 ? stepDepths[stepOfNode(node)] : depths[node]
  const last = (node: number) => (node < 0 ? stepLasts[stepOfNode(node)] : lasts[node])
  const label = (node: number) =>
    node === clockNode ? -1 : node < 0 ? stepLabels[stepOfNode(node)] : labels[node]
  /** The order of a stable topological walk: longest path first, then the
   * place of the last input, then the declaration. */
  function compare(a: number, b: number) {
    if (a === b) return 0
    const difference = depth(a) - depth(b)
    if (difference) return difference
    let result = 0
    for (let left = a, right = b; left !== right; left = last(left), right = last(right)) {
      // An earlier input outranks everything below it.
      result = label(left) - label(right) || result
      if (depth(left) === 0) break
    }
    return result
  }
  const inputsOf = (node: number): number[] => {
    if (node < 0) return node === clockNode ? [] : inputs[stepOfNode(node)]
    const step = derivedBy[node]
    if (step >= 0) return inputs[step]
    const nodes = (writers.get(node) ?? []).map(nodeOf)
    if (pulses.get(node)) nodes.push(clockNode)
    return nodes
  }
  const stepNode = (step: number) => {
    const reaction = steps[step]!
    return reaction.kind === 'derive' ? reaction.slot : nodeOf(step)
  }
  function usersOf(node: number) {
    if (node < 0) return outputs[stepOfNode(node)]
    const users = dependents[node].map(stepNode)
    for (const step of samplers.get(node) ?? []) users.push(nodeOf(step))
    return users
  }
  function lastInput(node: number) {
    const [first, ...rest] = inputsOf(node)
    let result = first
    for (const input of rest) if (compare(input, result) > 0) result = input
    return result
  }

  open()
  function open() {
    const { graph, reactions } = source
    for (const row of list) {
      for (const key of row.policies ?? []) policyUsers.set(key, (policyUsers.get(key) ?? 0) + 1)
      for (const [i, slot] of row.slots.entries()) {
        labels[slot] = orderOf(0, row.serial, i)
        const column = columnName(names[slot])
        const owners = storage.get(column)
        if (owners) owners.push(slot)
        else storage.set(column, [slot])
      }
      for (const system of row.systems) matched[system]++
      if (row.foreign) for (const id of row.foreign) relate(referrers, id, row.entity.id)
      if (row.counted) for (const id of row.counted) relate(counters, id, row.entity.id)
    }
    const ids = new Map<string, number>()
    for (const [step, reaction] of parts.steps.entries()) {
      inputs.push([])
      outputs.push([])
      if (reaction.kind === 'derive') {
        derivedBy[reaction.slot] = step
        stepLabels.push(labels[reaction.slot])
      } else {
        ids.set(reaction.action.id, step)
        stepLabels.push(reaction.action.order)
      }
    }
    const position = new Map<number, number>([[clockNode, -1]])
    // Every input precedes its readers here, so one pass settles all keys.
    for (const [index, id] of origin.graph.order.entries()) {
      const slot = id === clock ? clockNode : slots.get(id)
      const node = slot ?? nodeOf(ids.get(id)!)
      position.set(node, index)
      if (node === clockNode) continue
      const nodes: number[] = []
      for (const name of new Set(graph.get(id))) {
        const input = name === clock ? clockNode : (slots.get(name) ?? nodeOf(ids.get(name)!))
        nodes.push(input)
        if (slot === undefined || derivedBy[slot] >= 0 || input === clockNode) continue
        const writer = stepOfNode(input)
        const group = writers.get(slot)
        if (group) group.push(writer)
        else writers.set(slot, [writer])
        outputs[writer].push(slot)
      }
      if (slot !== undefined && derivedBy[slot] < 0)
        for (const name of graph.get(id)!)
          if (name === clock) pulses.set(slot, (pulses.get(slot) ?? 0) + 1)
      let result = clockNode,
        rank = -Infinity
      for (const input of nodes) {
        const at = position.get(input)!
        if (at > rank) [result, rank] = [input, at]
      }
      const level = nodes.length ? depth(result) + 1 : 0
      if (slot === undefined) {
        const step = ids.get(id)!
        inputs[step] = nodes
        stepDepths[step] = level
        stepLasts[step] = result
        const { watches } = reactions.get(id) as Exclude<Reaction, { kind: 'derive' }>
        const awake = new Set(watches.map((name) => slots.get(name)))
        for (const input of nodes)
          if (!awake.has(input)) {
            const group = samplers.get(input)
            if (group) group.push(step)
            else samplers.set(input, [step])
          }
      } else {
        depths[slot] = level
        lasts[slot] = result
        if (derivedBy[slot] >= 0) inputs[derivedBy[slot]] = nodes
      }
    }
    spread(Array.from(parts.sequence))
    journal.commit()
  }

  const {
    slots: sealed,
    visited,
    seal,
  } = sealer(
    (slot) => dependents[slot],
    (step) => steps[step]!,
    link.charge,
  )
  function sealBlocks({ instructions, links }: Action) {
    for (const op of instructionsIn(instructions))
      if (op.kind === 'atomic') seal(op.path, op.body, links)
  }
  const budget = store.work
  store.work = Infinity
  for (const row of list) for (const { id } of row.rules) sealBlocks(store.actions.get(id)!)
  store.work = budget

  /** Place the live steps with unused ranks between them. */
  function spread(ordered: number[]) {
    const before = { ...flow }
    journal.add(() => Object.assign(flow, before))
    const size = ordered.length + Math.floor(ordered.length / spare) + 64
    const sequence = new Int32Array(size).fill(-1)
    const positions = new Int32Array(Math.max(steps.length * 2, 64)).fill(-1)
    for (const [i, step] of ordered.entries()) {
      const at = Math.floor((i * size) / ordered.length)
      sequence[at] = step
      positions[step] = at
    }
    Object.assign(flow, { sequence, positions, count: ordered.length })
  }
  function occupy(at: number, step: number) {
    const { sequence, positions } = flow
    const before = sequence[at]
    const change = Number(step >= 0) - Number(before >= 0)
    sequence[at] = step
    flow.count += change
    if (step >= 0) positions[step] = at
    journal.add(() => {
      flow.count -= change
      sequence[at] = before
      if (before >= 0) positions[before] = at
    })
  }
  function neighbour(at: number, direction: 1 | -1) {
    const { sequence } = flow
    for (let i = at + direction; i >= 0 && i < sequence.length; i += direction)
      if (sequence[i] >= 0) return sequence[i]
    return -1
  }
  function insertStep(step: number) {
    const { sequence } = flow
    const node = stepNode(step)
    let low = 0,
      high = sequence.length
    while (low < high) {
      const middle = (low + high) >> 1
      let probe = middle
      while (probe < high && sequence[probe] < 0) probe++
      if (probe === high) high = middle
      else if (compare(stepNode(sequence[probe]), node) < 0) low = probe + 1
      else high = middle
    }
    // Everything from `low` runs later. Move as few steps as possible.
    let left = low - 1,
      right = low
    while (left >= 0 || right < sequence.length) {
      if (left >= 0 && sequence[left] < 0) {
        for (let i = left; i < low - 1; i++) occupy(i, sequence[i + 1])
        occupy(low - 1, step)
        return
      }
      if (right < sequence.length && sequence[right] < 0) {
        for (let i = right; i > low; i--) occupy(i, sequence[i - 1])
        occupy(low, step)
        return
      }
      left--
      right++
    }
    throw new Error('Execution ranks are exhausted')
  }

  /** Recompute execution keys downstream of changed inputs, then move only
   * the steps whose place really changed. */
  function rank(dirty: ReadonlySet<number>, created: number[]) {
    const region = [...dirty]
    const members = new Set(region)
    for (const node of region)
      for (const user of usersOf(node))
        if (!members.has(user)) {
          members.add(user)
          region.push(user)
        }
    const waiting = new Map<number, number>()
    const ready: number[] = []
    for (const node of region) {
      let count = 0
      for (const input of inputsOf(node)) if (members.has(input)) count++
      waiting.set(node, count)
      if (!count) ready.push(node)
    }
    const changed = new Set<number>()
    for (const node of ready) {
      if (dirty.has(node) || inputsOf(node).some((input) => changed.has(input))) {
        const input = lastInput(node) ?? clockNode
        const level = inputsOf(node).length ? depth(input) + 1 : 0
        const before = [depth(node), last(node)]
        if (level !== before[0] || input !== before[1] || changed.has(input) || dirty.has(node))
          changed.add(node)
        const [index, levels, inputsLast] =
          node < 0 ? [stepOfNode(node), stepDepths, stepLasts] : [node, depths, lasts]
        levels[index] = level
        inputsLast[index] = input
        journal.add(() => {
          levels[index] = before[0]
          inputsLast[index] = before[1]
        })
      }
      for (const user of usersOf(node)) {
        if (!members.has(user)) continue
        const count = waiting.get(user)! - 1
        waiting.set(user, count)
        if (!count) ready.push(user)
      }
    }
    // The full linker names the cycle.
    if (ready.length !== region.length) throw new Relink('refused')
    const fresh = new Set(created)
    let moved: number[] = []
    for (const node of changed) {
      const step = node < 0 ? stepOfNode(node) : derivedBy[node]
      if (step >= 0 && !fresh.has(step)) moved.push(step)
    }
    const settled = moved.every((step) => {
      const at = flow.positions[step]
      const before = neighbour(at, -1),
        after = neighbour(at, 1)
      return (
        (before < 0 || compare(stepNode(before), stepNode(step)) < 0) &&
        (after < 0 || compare(stepNode(step), stepNode(after)) < 0)
      )
    })
    if (settled) moved = []
    for (const step of moved) occupy(flow.positions[step], -1)
    const placed = [...moved, ...created]
    const order = (a: number, b: number) => compare(stepNode(a), stepNode(b))
    const unused = flow.sequence.length - flow.count
    if (placed.length > unused - 16 || placed.length > 64 + flow.count / 4) {
      const ordered = Array.from(flow.sequence).filter((step) => step >= 0)
      for (const step of placed) ordered.push(step)
      return spread(ordered.sort(order))
    }
    reserve()
    for (const step of placed.sort(order)) insertStep(step)
  }
  function reserve() {
    if (steps.length <= flow.positions.length) return
    const positions = new Int32Array(steps.length * 2).fill(-1)
    const before = flow.positions
    positions.set(before)
    flow.positions = positions
    journal.add(() => (flow.positions = before))
  }

  function column(id: string, serial: number) {
    const owners = columns.get(id)
    return { owners, at: owners ? lowerBound(owners, (row) => rows.get(row)!.serial, serial) : 0 }
  }
  function release(slot: number) {
    const name = names[slot]
    const owners = storage.get(columnName(name))!
    const at = lowerBound(owners, labelOf, labels[slot])
    if (owners.length === 1) discard(storage, columnName(name), journal)
    else cut(owners, at, 1, journal)
    discard(writers, slot, journal)
    discard(pulses, slot, journal)
    discard(samplers, slot, journal)
  }
  function allocate(name: string) {
    const slot = freeSlots.pop() ?? names.length
    if (slot === names.length) {
      names.push(name)
      for (const list of [labels, depths]) list.push(0)
      lasts.push(clockNode)
      derivedBy.push(-1)
      dependents.push([])
      if (slot >= store.initial.length) {
        const initial = new Float64Array(Math.max(64, store.initial.length * 2))
        initial.set(store.initial)
        store.initial = initial
      }
    }
    // A failed edit keeps the capacity. Only the slot itself is returned.
    journal.add(() => {
      names[slot] = ''
      sealed.delete(slot)
      freeSlots.push(slot)
    })
    return slot
  }
  function depend(slot: number, list: readonly number[]) {
    const before = dependents[slot]
    dependents[slot] = list
    journal.add(() => (dependents[slot] = before))
  }

  /** Take back everything a row contributed, except its edges. */
  function withdraw(row: Row, gone: boolean) {
    const { id } = row.entity
    for (const step of row.steps) {
      const reaction = steps[step]!
      const rule = reaction.kind !== 'derive'
      for (const input of inputs[step]) {
        if (input === clockNode) continue
        const next = dependents[input].filter((item) => item !== step)
        if (next.length !== dependents[input].length) depend(input, next)
        else if (rule) take(samplers, input, step)
      }
      if (rule) for (const slot of outputs[step]) take(writers, slot, step)
      else {
        derivedBy[reaction.slot] = -1
        journal.add(() => (derivedBy[reaction.slot] = step))
      }
      visited.delete(step)
      occupy(flow.positions[step], -1)
    }
    for (const { id: rule } of row.rules) {
      const action = store.actions.get(rule)!
      const routes = action.event === undefined ? undefined : events.get(action.event)
      if (routes) {
        const { broadcast, targets } = routes
        if (broadcast)
          cut(
            broadcast,
            lowerBound(broadcast, (item) => item.order, action.order),
            1,
            journal,
          )
        if (targets.delete(id)) {
          routes.rows--
          journal.add(() => routes.rows++)
          if (!routes.rows) discard(events, action.event!, journal)
        }
      }
      if (action.change) {
        const { slot } = action.change
        const count = store.observedChanges.get(slot)! - 1
        if (count) assign(store.observedChanges, slot, count, journal)
        else discard(store.observedChanges, slot, journal)
      }
      for (const slot of pulsedSlots(action)) {
        const count = pulses.get(slot)! - 1
        if (count) assign(pulses, slot, count, journal)
        else discard(pulses, slot, journal)
      }
      store.actions.delete(rule)
      store.namedRules.delete(rule)
      store.paths.delete(rule)
    }
    for (const { deadline, action } of row.timers) {
      if (deadline === undefined) continue
      const alarms = store.deadlines.get(deadline)!
      if (alarms.length === 1) discard(store.deadlines, deadline, journal)
      else
        cut(
          alarms,
          lowerBound(alarms, (item) => item.order, action.order),
          1,
          journal,
        )
    }
    for (const checks of [store.ranges, store.limits]) {
      const from = lowerBound(checks, (item) => item.serial, row.serial)
      const to = lowerBound(checks, (item) => item.serial, row.serial + 1)
      if (to > from) cut(checks, from, to - from, journal)
    }
    for (const system of row.systems) count(system, -1)
    if (row.foreign) for (const other of row.foreign) exclude(referrers.get(other)!, id, journal)
    if (row.counted) for (const other of row.counted) exclude(counters.get(other)!, id, journal)
    for (const key of row.policies ?? []) {
      const users = policyUsers.get(key)! - 1
      if (users) assign(policyUsers, key, users, journal)
      else {
        discard(policyUsers, key, journal)
        store.policies.delete(key)
      }
    }
    for (const component of row.components) {
      const { owners, at } = column(component, row.serial)
      if (owners!.length === 1) discard(columns, component, journal)
      else cut(owners!, at, 1, journal)
      store.members.delete(id + '.' + component)
      discard(store.published, id + '.' + component, journal)
    }
    for (const name of [...row.cells, ...row.stored]) {
      for (const table of [store.sources, store.stored, store.types, store.cells]) table.delete(name)
      store.paths.delete(name)
      store.writable.delete(name)
      store.constraints.delete(name)
      slots.delete(name)
      exclude(store.references, name, journal)
    }
    if (gone) for (const query of queries) discard(query.candidates, id, journal)
    store.work += row.cost
  }
  function count(system: number, change: number) {
    matched[system] += change
    journal.add(() => (matched[system] -= change))
  }

  function connectStep(name: string, reaction: Reaction, order: number, info?: RuleInfo) {
    const step = freeSteps.pop() ?? steps.length
    journal.add(() => {
      steps[step] = undefined
      visited.delete(step)
      freeSteps.push(step)
    })
    const nodes = Array.from(new Set(graph.get(name)), (input) =>
      input === clock ? clockNode : slots.get(input)!,
    )
    steps[step] = reaction
    stepLabels[step] = order
    stepDepths[step] = 0
    stepLasts[step] = clockNode
    inputs[step] = nodes
    outputs[step] = info ? info.writes.map((key) => slots.get(key)!) : []
    const awake =
      reaction.kind === 'derive' ? undefined : new Set(reaction.watches.map((key) => slots.get(key)))
    let sampled = false
    for (const input of nodes) {
      if (input === clockNode) sampled = true
      else if (!awake || awake.has(input)) depend(input, [...dependents[input], step])
      else put(samplers, input, step)
    }
    if (reaction.kind === 'derive') {
      const { slot } = reaction
      derivedBy[slot] = step
      journal.add(() => (derivedBy[slot] = -1))
      if (sampled) {
        const before = flow.temporal
        flow.temporal = [...before, step]
        journal.add(() => (flow.temporal = before))
      }
    }
    for (const slot of outputs[step]) put(writers, slot, step)
    return step
  }

  function continuous(slot: number, known: Map<number, boolean>): boolean {
    const cached = known.get(slot)
    if (cached !== undefined) return cached
    // A path of derived columns ends at stored state or at the clock.
    known.set(slot, false)
    const step = derivedBy[slot]
    const result =
      (pulses.get(slot) ?? 0) > 0 ||
      (step >= 0 && inputs[step].some((node) => node === clockNode || continuous(node, known)))
    known.set(slot, result)
    return result
  }
  /** Rules may not observe a column that changes with the clock itself. */
  function checkSignals(created: readonly number[], pulsed: ReadonlySet<number>, linked: Row[]) {
    const known = new Map<number, boolean>()
    for (const step of created) {
      const reaction = steps[step]!
      if (reaction.kind === 'derive') continue
      if (reaction.watches.some((name) => name === clock || continuous(slots.get(name)!, known)))
        throw new Relink('refused')
    }
    for (const row of linked)
      for (const { deadline } of row.timers)
        if (deadline !== undefined && continuous(deadline, known)) throw new Relink('refused')
    const reached = [...pulsed]
    const seen = new Set(reached)
    for (const slot of reached) {
      if (store.deadlines.has(slot)) throw new Relink('refused')
      for (const step of dependents[slot]) {
        const reaction = steps[step]!
        if (reaction.kind !== 'derive') throw new Relink('refused')
        if (seen.has(reaction.slot)) continue
        seen.add(reaction.slot)
        reached.push(reaction.slot)
      }
    }
  }
  /** A longer reach than necessary only costs a relink, never a missed escape. */
  function checkAtomic(created: readonly number[], linked: readonly Row[]) {
    for (const row of linked) for (const { id } of row.rules) sealBlocks(store.actions.get(id)!)
    for (const step of created) {
      const reaction = steps[step]!
      if (visited.has(step) || !inputs[step].some((slot) => sealed.has(slot))) continue
      if (!dependentOnSeal(step)) continue
      visited.add(step)
      if (reaction.kind === 'derive') sealSlot(reaction.slot)
      else seal(reaction.action.path, reaction.action.instructions, reaction.action.links)
    }
  }
  const dependentOnSeal = (step: number) =>
    inputs[step].some((slot) => sealed.has(slot) && dependents[slot].includes(step))
  const sealSlot = (slot: number) =>
    seal([], [{ kind: 'set', operand: 0, value: () => 0, path: [] }], [slot])

  function network(query: NamedQuery) {
    const { traverse } = query.definition
    if (!traverse) return
    if (!rows.has(traverse.start)) throw new Relink('refused')
    const next = new Set(relationships.traverse(traverse.start, traverse.relation))
    const before = query.network!
    query.network = next
    journal.add(() => (query.network = before))
    for (const id of before) if (!next.has(id)) discard(query.candidates, id, journal)
    for (const id of next)
      if (!before.has(id) && rows.has(id) && !query.candidates.has(id) && link.selects(query, id)) {
        const row = rows.get(id)!
        link.candidate(query, row)
        index(row)
      }
  }
  function index(row: Row) {
    if (row.foreign) for (const other of row.foreign) relate(referrers, other, row.entity.id)
    if (row.counted) for (const other of row.counted) relate(counters, other, row.entity.id)
  }

  const typedReference = Object.values(game.types ?? {}).some(namesEntity)
  const linkedReference = (game.relationTypes ?? []).some((type) =>
    Object.values(type.fields ?? {}).some(namesEntity),
  )
  function apply({ removed, changed, added, reset }: Delta): Revision {
    const targets = new Map(changed)
    const touch = (id: string) => {
      const row = rows.get(id)
      if (row && !removed.has(id) && !targets.has(id)) targets.set(id, row.source)
    }
    const altered = new Set(removed)
    for (const key of reset) altered.add(key.slice(0, key.indexOf('.')))
    for (const id of altered) for (const row of referrers.get(id) ?? []) touch(row)
    if (linkedReference && altered.size) throw new Relink('unsupported')
    // A count is compiled into its reader. Relink readers of both endpoints.
    function touchCounters(id: string, before: Entity | undefined, after: Entity | undefined) {
      const old = new Set(before?.relations),
        next = new Set(after?.relations)
      for (const relation of new Set([...old, ...next])) {
        if (old.has(relation) && next.has(relation)) continue
        for (const end of [id, relation.to]) for (const row of counters.get(end) ?? []) touch(row)
      }
    }
    for (const id of removed) touchCounters(id, rows.get(id)!.entity, undefined)
    for (const [id, entity] of changed) touchCounters(id, rows.get(id)!.entity, entity)
    for (const [id, entity] of added) touchCounters(id, undefined, entity)
    const size = removed.size + targets.size + added.size
    if (size > 32 && size > list.length / 2) throw new Relink('size')
    if (store.serial + added.size >= rowLimit) throw new Relink('size')

    const old = new Map<string, Row>()
    for (const id of [...removed, ...targets.keys()]) old.set(id, rows.get(id)!)
    const previousRules = new Map<string, RuleInfo>()
    const kept = new Map<string, number>()
    const released = new Set<number>()
    const removedEdges: Edge[] = []
    const work = store.work
    journal.add(() => (store.work = work))
    store.work += gameWorkBudget(list.length - removed.size + added.size) - gameWorkBudget(list.length)
    for (const [id, row] of old) {
      for (const info of row.rules) previousRules.set(info.id, info)
      for (const [i, name] of row.cells.entries()) {
        const component = id + '.' + columnName(name).split('.')[0]
        const slot = row.slots[i]
        if (removed.has(id) || reset.has(component)) released.add(slot)
        else kept.set(name, slot)
      }
      if (removed.has(id) || changed.has(id)) for (const edge of row.edges) removedEdges.push(edge)
      withdraw(row, removed.has(id))
    }
    const leaving = new Set<number>()
    for (const row of old.values()) for (const step of row.steps) leaving.add(step)
    if (flow.temporal.some((step) => leaving.has(step))) {
      const before = flow.temporal
      flow.temporal = before.filter((step) => !leaving.has(step))
      journal.add(() => (flow.temporal = before))
    }
    for (const [id, row] of old) {
      rows.delete(id)
      const at = lowerBound(list, (item) => item.serial, row.serial)
      cut(list, at, 1, journal)
    }

    const linked: Row[] = []
    const fresh = new Set<number>()
    const survivors = [...targets].sort((a, b) => old.get(a[0])!.serial - old.get(b[0])!.serial)
    for (const [id, entity] of survivors) linked.push(survey(entity, old.get(id)!.serial))
    const created: Row[] = []
    for (const entity of added.values()) {
      const row = survey(entity, store.serial++)
      if (!fitsOrder(row.entity)) throw new Relink('unsupported')
      linked.push(row)
      created.push(row)
    }
    for (const row of linked) {
      if (row.cells.length > indexLimit) throw new Relink('unsupported')
      insert(
        list,
        lowerBound(list, (item) => item.serial, row.serial),
        row,
        journal,
      )
      for (const component of row.components) {
        const { owners, at } = column(component, row.serial)
        if (owners) insert(owners, at, row.entity.id, journal)
        else assign(columns, component, [row.entity.id], journal)
      }
      for (const key of row.stored) link.resolveStored(key)
    }
    if (altered.size) {
      for (const key of store.references) {
        const field = store.stored.get(key)!
        checkedData(link.dataScope, field.type, field.value, [])
      }
      if (typedReference) link.checkTypes()
    }
    // Free the columns that ended before a new column of the same name appears.
    for (const slot of released) release(slot)
    for (const row of linked)
      for (const [i, name] of row.cells.entries()) {
        const order = orderOf(0, row.serial, i)
        const existing = kept.get(name)
        kept.delete(name)
        const slot = existing ?? allocate(name)
        const before = labels[slot]
        labels[slot] = order
        journal.add(() => (labels[slot] = before))
        link.place(row, name, slot)
        if (existing !== undefined) continue
        fresh.add(slot)
        derivedBy[slot] = -1
        depths[slot] = 0
        lasts[slot] = clockNode
        dependents[slot] = []
        const owners = storage.get(columnName(name))
        if (owners) insert(owners, lowerBound(owners, labelOf, order), slot, journal)
        else assign(storage, columnName(name), [slot], journal)
      }
    for (const slot of kept.values()) {
      release(slot)
      released.add(slot)
    }

    const addedEdges: Edge[] = []
    const reshaped = new Set(added.keys())
    for (const row of linked) {
      const { id } = row.entity
      if (added.has(id) || changed.has(id)) {
        for (const edge of row.edges) {
          if (!rows.has(edge.to)) throw new Relink('refused')
          addedEdges.push(edge)
        }
        const before = old.get(id)?.source
        if (before && before.components !== row.source.components) reshaped.add(id)
      } else row.edges = old.get(id)!.edges
    }
    relationships.revise(removedEdges, addedEdges, reshaped)
    for (const id of removed)
      if (!rows.has(id) && relationships.touching(id, 'to').length) throw new Relink('refused')

    graph.clear()
    graph.set(clock, [])
    for (const row of linked) for (const name of row.cells) graph.set(name, [])
    reactions.clear()
    const initializers = link.compileCells(linked)
    for (const row of linked) link.compileInvariants(row)
    for (const row of linked) link.registerRules(row)
    for (const [i, system] of game.systems.entries()) {
      // A full link only visits the owners of the first component.
      const [first] = system.query
      for (const row of linked)
        if (store.members.has(row.entity.id + '.' + first) && link.registerSystem(row, i)) count(i, 1)
      if (!matched[i] && !system.allowEmpty) throw new Relink('refused')
    }
    const connected = removedEdges.length > 0 || addedEdges.length > 0
    for (const query of queries) {
      for (const [id] of survivors) if (!link.selects(query, id)) discard(query.candidates, id, journal)
      if (connected || removed.size) network(query)
      for (const row of linked) if (link.selects(query, row.entity.id)) link.candidate(query, row)
      if (!query.candidates.size) link.checkEmpty(query)
    }

    const steps: number[] = []
    const dirty = new Set<number>()
    const pulsed = new Set<number>()
    const infos = new Map<string, RuleInfo>()
    for (const row of linked) {
      for (const [i, name] of row.cells.entries()) {
        const reaction = reactions.get(name)
        dirty.add(row.slots[i])
        if (reaction) row.steps.push(connectStep(name, reaction, labels[row.slots[i]]))
      }
      for (const info of row.rules) {
        infos.set(info.id, info)
        const reaction = reactions.get(info.id)
        const action = store.actions.get(info.id)!
        if (reaction) row.steps.push(connectStep(info.id, reaction, action.order, info))
        for (const slot of pulsedSlots(action)) {
          const count = pulses.get(slot) ?? 0
          assign(pulses, slot, count + 1, journal)
          if (!count) pulsed.add(slot)
          dirty.add(slot)
        }
      }
      for (const step of row.steps) {
        steps.push(step)
        dirty.add(stepNode(step))
        for (const slot of outputs[step]) dirty.add(slot)
      }
      index(row)
      for (const key of row.policies ?? [])
        assign(policyUsers, key, (policyUsers.get(key) ?? 0) + 1, journal)
    }
    // Columns that lost a writer or a pulse can move earlier.
    for (const row of old.values()) {
      for (const step of row.steps)
        for (const slot of outputs[step]) if (names[slot] && !released.has(slot)) dirty.add(slot)
      for (const info of row.rules)
        for (const key of info.writes) {
          const slot = slots.get(key)
          if (slot !== undefined) dirty.add(slot)
        }
    }
    checkSignals(steps, pulsed, linked)
    checkAtomic(steps, linked)
    rank(dirty, steps)
    if (store.work < 0) throw new Relink('refused')

    const ended = new Set<string>(),
      rebound = new Set<string>()
    const same = (keys: string[], before: string[]) =>
      keys.length === before.length &&
      keys.every((key, i) => before[i] === key && (key === clock || !fresh.has(slots.get(key)!)))
    for (const [id, before] of previousRules) {
      const info = infos.get(id)
      if (
        info &&
        !removed.has(before.entity) &&
        same(info.reads, before.reads) &&
        same(info.writes, before.writes)
      )
        rebound.add(id)
      else ended.add(id)
    }
    const scratch = [link.feeds, link.operations, link.rules, link.transactions]
    for (const list of scratch) list.length = 0
    return {
      rows: linked,
      added: created,
      fresh,
      released,
      ended,
      rebound,
      initializers,
      commit() {
        for (const slot of released) {
          names[slot] = ''
          sealed.delete(slot)
          freeSlots.push(slot)
        }
        for (const step of leaving) {
          releaseStep(step)
          freeSteps.push(step)
        }
        journal.commit()
        plan.invalidate()
      },
      rollback: () => journal.rollback(),
    }
  }
  function releaseStep(step: number) {
    steps[step] = undefined
    inputs[step] = outputs[step] = []
  }

  /** Columns in the order a full link would have met them. */
  function canonical() {
    const ordered = [...storage.values()].sort((a, b) => labels[a[0]] - labels[b[0]])
    const size = ordered.reduce((sum, owners) => sum + owners.length, 0)
    const result = new Int32Array(size)
    let at = 0
    for (const owners of ordered) {
      result.set(owners, at)
      at += owners.length
    }
    return result
  }
  const document = () => {
    const ir = freeze({ ...header, entities: list.map((row) => row.source) })
    bindPorts(ir, new Map(store.published))
    return ir
  }
  const propagation: Propagation = {
    steps: steps as Reaction[],
    dependents,
    get sequence() {
      return flow.sequence
    },
    get positions() {
      return flow.positions
    },
    get temporal() {
      return flow.temporal
    },
  }
  const plan = planOf(
    link,
    Object.assign(propagation, {
      relationships,
      initializers: [],
      header,
      ir: document,
      program: () => (functions ? functions.game(plan.ir) : plan.ir),
      canonical,
      // Tools rarely look at the graph of a running game. Expanding it from
      // the current declaration keeps one definition of that format.
      describe: () => linkGame(plan.ir, source.registry, source.settings, source.capture).description,
      compareSlots: (a: number, b: number) => {
        const [left, right] = [a, b].map((slot) => labels[storage.get(columnName(names[slot]))![0]])
        return left - right || labels[a] - labels[b]
      },
    }),
    origin,
  )
  return Object.assign(plan, {
    revise(delta: Delta) {
      try {
        return apply(delta)
      } catch (error) {
        journal.rollback()
        for (const list of [link.feeds, link.operations, link.rules, link.transactions]) list.length = 0
        if (error instanceof Relink) throw error
        throw new Relink(error instanceof EngineFault ? 'refused' : 'fault', error)
      }
    },
  })
}
