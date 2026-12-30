import { checkValue } from '../composition/fields.js'
import { freeze, sameData } from '../declarations.js'
import { asIssue, EngineFault, type EngineIssue, type SourcePath } from '../result.js'
import { readWorldSnapshot, requirePortable, validateRestore } from '../worlds/snapshot.js'
import { WorldClock } from '../worlds/clock.js'
import { atPath } from '../worlds/definition.js'
import { externalProcessor } from '../worlds/processors.js'
import { schedule as scheduleClocks, type Scheduled } from '../worlds/scheduler.js'
import type { WorldHandle, WorldSnapshot } from '../worlds/index.js'
import { check, invalid } from './data.js'
import { linked, planFor } from './compiler.js'
import { operationSchema, type Action, type Operation } from './schema.js'
import { current, type Live, type Session } from './state.js'

export type Metadata = Omit<ReturnType<Live['metadata']>, 'handle' | 'placements'> & {
  handle?: WorldHandle
  placements: readonly { id: string; scene: string; generation?: number }[]
}
type Access = Map<string, 'read' | 'write'>
const unbounded = 'host/*'
type Step = { action: Action; path: SourcePath; access: Access }
type Environment = Pick<Live, 'library' | 'ir' | 'list' | 'slots' | 'verify' | 'connections'> & {
  metadata(handle: WorldHandle): Metadata
}

/** Preflight the entire program, including references created by earlier
 * operations. A rejected suffix cannot publish a valid prefix. Simulation
 * faults during execution are reported separately with the committed count. */
export function prepare(live: Environment, operation: Operation) {
  const handles = new Map(live.list().map((h) => [h.id, h]))
  const worlds = new Map<string, Metadata>()
  const slots = new Map<string, WorldSnapshot | Metadata>(live.slots)
  const schedule: Step[] = []
  function metadata(saved: WorldSnapshot): Metadata {
    return {
      definition: saved.definition,
      clock: Object.assign(new WorldClock(saved.policy.clock), saved.clock, {
        position: saved.simulation.tick,
      }),
      status: saved.status,
      prediction: saved.mode === 'prediction',
      pending: saved.inbox.map((input) => input.scene),
      placements: saved.scenes.map(({ id, scene }) => ({ id, scene })),
    }
  }
  function copy(item: Metadata): Metadata {
    return { ...item, clock: item.clock.copy(), pending: item.pending.slice() }
  }
  function lookup(id: string) {
    const h = handles.get(id)
    if (!worlds.has(id) && h) worlds.set(id, live.metadata(h))
    return worlds.get(id)
  }
  function accountForHost(access: Access, item: Metadata) {
    if (
      live.library.customAlgebra ||
      externalProcessor(live.library.definition(item.definition).plan.ir) ||
      item.placements.some(({ scene }) => externalProcessor(live.library.scene(scene).ir))
    )
      access.set(unbounded, 'write')
  }
  function accountForScene(access: Access, scene: string) {
    if (live.library.customAlgebra || externalProcessor(live.library.scene(scene).ir))
      access.set(unbounded, 'write')
  }
  const removed = new Set<string>()
  function visit(op: Operation, path: SourcePath): Access {
    const access: Access = new Map()
    if ('operations' in op) {
      for (const [i, child] of op.operations.entries()) {
        const at = [...path, 'operations', i]
        const childAccess = visit(child, at)
        // Undeclared host resources are never assumed disjoint, even if
        // the two game partitions belong to otherwise independent worlds.
        if (
          op.op === 'parallel' &&
          access.size &&
          childAccess.size &&
          (access.has(unbounded) || childAccess.has(unbounded))
        )
          invalid('conflict', at, unbounded)
        for (const [key, mode] of childAccess) {
          const previous = access.get(key)
          if (op.op === 'parallel' && previous && (mode === 'write' || previous === 'write'))
            invalid('conflict', at, key)
          access.set(key, previous === 'write' ? 'write' : mode)
        }
      }
      return access
    }
    schedule.push({ action: op, path, access })
    if (op.op === 'runtime.advance') {
      access.set('scheduler', 'write')
      // Reuse the scheduler on scratch clocks only. A funded tick frees
      // queued inputs even when the next operation is another post. Never
      // invoke game code or the host's wall clock during this projection.
      const jobs: Scheduled[] = []
      for (const id of new Set([...handles.keys(), ...worlds.keys()])) {
        if (removed.has(id)) continue
        access.set('world/' + id, 'write')
        const item = lookup(id)!
        accountForHost(access, item)
        jobs.push({
          handle: item.handle ?? { id, generation: 0 },
          status: item.status,
          clock: item.clock,
          def: live.library.definition(item.definition),
          tick() {
            item.pending.length = 0
            item.clock.commit(false)
          },
        })
      }
      atPath(path, () => scheduleClocks(jobs, op.seconds, op.source, {}, () => 0))
      return access
    }
    if (op.op === 'snapshot.restore' || op.op === 'snapshot.forget') {
      const slot = op.source.kind === 'ref' ? op.source.id : undefined
      let source: Metadata
      if (op.source.kind === 'ref') {
        const key = op.source.id
        const saved = slots.get(key) ?? invalid('snapshot', [...path, 'source', 'id'], key)
        source = 'kind' in saved ? metadata(saved) : saved
        slots.set(key, source)
        access.set('snapshot/' + key, op.op === 'snapshot.restore' ? 'read' : 'write')
      } else {
        try {
          live.verify(op.source)
        } catch (error) {
          const problem = asIssue(error)
          throw new EngineFault({ ...problem, path: [...path, 'source', ...problem.path] })
        }
        source = metadata(op.source)
      }
      if (op.op === 'snapshot.forget') {
        slots.delete(op.source.id)
        return access
      }
      const { id, definition, clock, state } = op.instance
      if (lookup(id) && !removed.has(id)) invalid('duplicate', [...path, 'instance', 'id'], id)
      if (source.definition !== definition)
        invalid('definition', [...path, 'instance', 'definition'], definition)
      if (clock && !sameData({ ...source.clock.policy, ...clock }, source.clock.policy))
        invalid('snapshotClock', [...path, 'instance', 'clock'], id)
      if (source.prediction || !['running', 'paused'].includes(source.status))
        invalid('snapshotState', path, slot)
      if (Object.hasOwn(live.ir.instances, id)) invalid('managed', [...path, 'instance', 'id'], id)
      worlds.set(id, {
        ...copy(source),
        status: state ?? source.status,
        handle: undefined,
        placements: source.placements.map(({ id, scene }) => ({ id, scene })),
      })
      removed.delete(id)
      // A sibling advance would see different worlds depending on order.
      access.set('scheduler', 'read')
      access.set('world/' + id, 'write')
      return access
    }
    const { id, generation } = op.target
    const item = lookup(id)
    if (!item || removed.has(id)) invalid('instance', [...path, 'target', 'id'], id)
    if (generation !== undefined && generation !== item.handle?.generation)
      invalid('stale', [...path, 'target', 'generation'], id)
    access.set('world/' + id, op.op === 'snapshot.capture' ? 'read' : 'write')
    const requireState = (...allowed: string[]) => {
      if (!allowed.includes(item.status)) invalid('transition', path, id)
    }
    switch (op.op) {
      case 'world.start':
        requireState('ready')
        item.status = 'running'
        break
      case 'world.pause':
        requireState('running')
        item.status = 'paused'
        break
      case 'world.resume':
        requireState('paused')
        if (item.prediction) invalid('isolated', path, id)
        item.status = 'running'
        break
      case 'world.stop':
        requireState('paused', 'running')
        item.status = 'stopped'
        break
      case 'world.dispose':
        // Just like restore, removal changes the set of jobs seen by a
        // sibling advance, even when this is the last world in the set.
        access.set('scheduler', 'read')
        removed.add(id)
        break
      case 'world.step':
        if (item.clock.policy.source === 'manual') requireState('running', 'paused')
        else requireState('paused')
        if (!item.clock.canStep(op.count)) invalid('time', [...path, 'count'], id)
        item.clock.projectSteps(op.count)
        item.pending.length = 0
        break
      case 'scene.load': {
        requireState('ready', 'running', 'paused')
        if (item.prediction) invalid('isolated', path, id)
        if (item.placements.some((p) => p.id === op.placement.id))
          invalid('duplicate', [...path, 'placement', 'id'], op.placement.id)
        if (!live.ir.scenes.some((s) => s.id === op.placement.scene))
          invalid('scene', [...path, 'placement', 'scene'], op.placement.scene)
        accountForScene(access, op.placement.scene)
        item.placements = [...item.placements, op.placement]
        break
      }
      case 'scene.unload':
      case 'scene.post':
      case 'event.post': {
        let plan = live.library.definition(item.definition).plan
        if (op.op !== 'event.post') {
          const place =
            item.placements.find((p) => p.id === op.placement) ??
            invalid('placement', [...path, 'placement'], op.placement)
          if (op.generation !== undefined && op.generation !== place.generation)
            invalid('stale', [...path, 'generation'], op.placement)
          if (op.op === 'scene.unload') {
            if (item.prediction) invalid('isolated', path, id)
            accountForScene(access, place.scene)
            item.placements = item.placements.filter((p) => p !== place)
            item.pending = item.pending.filter((id) => id !== op.placement)
            break
          }
          plan = live.library.scene(place.scene)
        }
        requireState('ready', 'running', 'paused')
        const target = op.op === 'event.post' ? op.entity : undefined
        if (!plan.accepts(op.event, target)) invalid('event', [...path, 'event'], op.event)
        checkValue(plan.fieldsFor(op.event), op.value, op.event, target, path)
        item.pending.push(op.op === 'scene.post' ? op.placement : undefined)
        if (item.pending.length > live.library.definition(item.definition).spec.capacity)
          invalid('capacity', path, id)
        break
      }
      case 'snapshot.capture':
        requireState('ready', 'paused', 'running', 'stopped')
        requirePortable(live.library, live.library.definition(item.definition).plan, [...path, 'target'])
        for (const p of item.placements)
          requirePortable(live.library, live.library.scene(p.scene), [...path, 'target', p.id])
        if (op.slot) {
          if (slots.size >= 64 && !slots.has(op.slot)) invalid('slotLimit', [...path, 'slot'], op.slot)
          slots.set(op.slot, copy(item))
          access.set('snapshot/' + op.slot, 'write')
        }
        break
    }
    if (op.op === 'world.step' || op.op === 'world.start' || op.op === 'world.dispose') {
      accountForHost(access, item)
      for (const edge of live.connections()) {
        if (edge.from.id === id) access.set('world/' + edge.to.id, 'write')
        if (op.op === 'world.dispose' && edge.to.id === id) access.set('world/' + edge.from.id, 'write')
      }
    }
    return access
  }
  visit(operation, [])
  return { handles, schedule, removed }
}

/** Predict references and exclusive accesses at the beginning of a session.
 * A program can be reviewed without creating a world, invoking a processor,
 * emitting an event, or opening any resources. Execute repeats preflight
 * against the actual generations, queue lengths and snapshot contents. */
export function analyze(input: unknown, operation: unknown) {
  check(operation)
  const source = operationSchema.parse(operation)
  const plan = planFor(input)
  const { ir } = plan
  const library = linked(plan)
  const initial = Object.keys(ir.instances).map((id, i) => ({ id, generation: i + 1 }))
  const handles = new Map(initial.map((h) => [h.id, h]))
  const edges = ir.routes.map(({ id, from, to }) => ({
    route: id,
    from: handles.get(from.world.id)!,
    to: handles.get(to.world.id)!,
  }))
  const { schedule, removed } = prepare(
    {
      ir,
      library,
      list: () => initial,
      slots: new Map(),
      connections: () => edges,
      metadata(handle) {
        const { definition, state, clock } = ir.instances[handle.id]
        const { scenes } = library.definition(definition).spec
        return {
          handle,
          definition,
          status: state,
          prediction: false,
          clock: new WorldClock(clock),
          pending: [],
          placements: scenes.map((item, i) => ({ ...item, generation: i + 1 })),
        }
      },
      verify(source) {
        const saved = readWorldSnapshot(source)
        const def = library.definition(saved.definition)
        validateRestore(library, { ...def, spec: { ...def.spec, clock: saved.policy.clock } }, saved)
      },
    },
    source,
  )
  return freeze({
    hash: plan.hash,
    removed: [...removed],
    steps: schedule.map(({ action, path, access }) => ({
      op: action.op,
      path,
      reads: [...access].filter(([, mode]) => mode === 'read').map(([id]) => id),
      writes: [...access].filter(([, mode]) => mode === 'write').map(([id]) => id),
    })),
  })
}

// Omitting a seed preserves all consumed random streams. An explicit seed
// restarts only future random draws, in the root and every placed scene.
export function branch(saved: WorldSnapshot, seed: number | undefined) {
  if (seed === undefined) return saved
  const reseed = (s: WorldSnapshot['simulation']) => ({ ...s, seed, streams: [] })
  return {
    ...saved,
    simulation: reseed(saved.simulation),
    scenes: saved.scenes.map((row) => ({ ...row, simulation: reseed(row.simulation) })),
  }
}

export function execute(
  session: Session,
  source: Extract<Action, { op: 'runtime.advance' }>,
): EngineIssue[]
export function execute(
  session: Session,
  source: Extract<Action, { op: 'snapshot.capture' }>,
): WorldSnapshot
export function execute(session: Session, source: Operation): unknown
export function execute(session: Session, source: Operation): unknown {
  const live = current(session)
  check(source)
  const op = operationSchema.parse(source)
  // A single scheduler operation has no references or competing siblings.
  if (op.op === 'runtime.advance') return freeze(live.advance(op.seconds, op.source))
  const { handles, schedule } = prepare(live, op)
  function perform(action: Action) {
    switch (action.op) {
      case 'runtime.advance':
        return live.advance(action.seconds, action.source)
      case 'snapshot.forget':
        return live.slots.delete(action.source.id)
      case 'snapshot.restore': {
        const saved = action.source.kind === 'ref' ? live.slots.get(action.source.id)! : action.source
        const { id, seed, state } = action.instance
        const handle = live.restore(branch(saved, seed), id)
        handles.set(id, handle)
        if (state !== undefined && state !== saved.status) {
          if (state === 'paused') live.pause(handle)
          else live.resume(handle)
        }
        return handle
      }
    }
    const h = handles.get(action.target.id)!
    switch (action.op) {
      case 'world.start':
        live.start(h)
        break
      case 'world.pause':
        live.pause(h)
        break
      case 'world.resume':
        live.resume(h)
        break
      case 'world.stop':
        live.stop(h)
        break
      case 'world.dispose':
        live.dispose(h)
        handles.delete(h.id)
        break
      case 'world.step':
        live.step(h, action.count)
        break
      case 'scene.load':
        return live.place(h, action.placement.scene, action.placement.id)
      case 'scene.unload':
      case 'scene.post': {
        const placement = live.scenes(h).find((p) => p.id === action.placement)!
        if (action.op === 'scene.unload') live.unload(placement)
        else live.postScene(placement, action.event, action.value)
        break
      }
      case 'event.post':
        live.post(
          h,
          action.event,
          action.value,
          action.entity ? live.entity(h, action.entity) : undefined,
        )
        break
      case 'snapshot.capture': {
        const saved = live.snapshot(h)
        if (action.slot) live.slots.set(action.slot, saved)
        return saved
      }
    }
    return h
  }
  const results: unknown[] = []
  for (const { action, path } of schedule) {
    try {
      results.push(perform(action))
    } catch (error) {
      const cause = asIssue(error)
      throw new EngineFault({
        ...cause,
        path: [...path, ...cause.path],
        context: { ...cause.context, completed: results.length },
      })
    }
  }
  return freeze('operations' in op ? results : results[0])
}
