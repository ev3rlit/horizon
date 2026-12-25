import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, asIssue, attempt, issue, type SourcePath } from '../result.js'
import { receivers } from '../subscription.js'
import type { LinkedContexts } from './compile.js'
import { Graph, type Evaluation, type Supply } from './graph.js'
import {
  changesSchema,
  contextProfileSchema,
  invalid,
  scopeSchema,
  validateValue,
  type ContextChange,
  type ContextInput,
  type ContextProfile,
  type ContextValue,
  type ScopeDefinition,
} from './schema.js'

export interface ContextOptions {
  /** Trusted host role. It cannot be set by a change or a saved profile. */
  authority?: string
  scopes?: readonly ScopeDefinition[]
  evaluation?: 'incremental' | 'full'
  /** Keep the selected host operation and its arguments for detached inspection. */
  captureCalls?: boolean
}
export interface WriteOptions {
  expected?: number
  tick?: number
}
export interface ScopeDelta {
  id: string
  generation: number
  version: number
  changed: readonly string[]
  providers: readonly string[]
  invalidated: readonly string[]
  evaluated: readonly string[]
}
export interface ContextCommit {
  version: number
  tick?: number
  scopes: readonly ScopeDelta[]
}
export interface ContextPreview {
  readonly result: ContextCommit
  read(scope: string, key: string): ContextValue
  current(): boolean
  commit(): ContextCommit
}

const valueListeners = () => receivers<[ContextValue, ContextValue]>()
const changes = () => receivers<[ScopeDelta]>()
const closed = () => receivers<[]>()
interface RecordState {
  id: string
  kind: string
  generation: number
  version: number
  parent?: RecordState
  children: Set<RecordState>
  local: Map<string, ContextValue>
  graph: Graph
  listeners: Map<string, ReturnType<typeof valueListeners>>
  changes: ReturnType<typeof changes>
  closed: ReturnType<typeof closed>
}

function writable(
  plan: LinkedContexts,
  role: string,
  kind: string,
  key: string,
  path: SourcePath,
  initial = false,
) {
  const input = plan.inputs.get(key)
  if (!input) invalid(plan.fields.has(key) ? 'readOnly' : 'missing', path, { key }, 'runtime')
  if (input.mutable === false && !initial) invalid('readOnly', path, { key }, 'runtime')
  if (
    (input.authority && !input.authority.includes(role)) ||
    (input.boundary === 'tick' && role !== 'server')
  )
    invalid('authority', path, { key, role }, 'runtime')
  if (input.scopes && !input.scopes.includes(kind)) invalid('scopeKind', path, { key, kind }, 'runtime')
  return input
}
function inherited(node: RecordState, input: ContextInput): Supply {
  if (!node.parent) return { provider: null, value: input.default }
  const { provider, value } = node.parent.graph.get(input.id)
  return { provider, value }
}

function delta(node: RecordState, change: Evaluation, compare: LinkedContexts['compare']): ScopeDelta {
  const providers: string[] = []
  for (const [name, cell] of change.patch) {
    if (node.graph.get(name).provider !== cell.provider) providers.push(name)
  }
  return {
    id: node.id,
    generation: node.generation,
    version: node.version + 1,
    changed: [...change.changed].sort(compare),
    providers: providers.sort(compare),
    invalidated: [...change.invalidated],
    evaluated: [...change.evaluated],
  }
}

export function createRuntime(plan: LinkedContexts, options: ContextOptions = {}) {
  const role = options.authority ?? 'user'
  const full = options.evaluation === 'full'
  const captureCalls = options.captureCalls === true
  const nodes = new Map<string, RecordState>()
  let generation = 0,
    version = 0,
    disposed = false,
    notifying = false
  const totals = { commits: 0, invalidated: 0, evaluated: 0, changes: 0 }
  const check = (node?: RecordState) => {
    if (disposed || (node && nodes.get(node.id) !== node))
      invalid('disposed', node ? [node.id] : [], {}, 'runtime')
  }
  const writableNow = (node?: RecordState) => {
    check(node)
    if (notifying) invalid('reentrant', [], {}, 'runtime')
  }
  function find(id: string) {
    check()
    const node = nodes.get(id)
    if (!node) invalid('scope', [id], {}, 'runtime')
    return node
  }
  function describe(node: RecordState, key: string) {
    check(node)
    const cell = node.graph.get(key)
    const path: string[] = []
    if (plan.inputs.has(key))
      for (let cursor: RecordState | undefined = node; cursor; cursor = cursor.parent) {
        path.push(cursor.id)
        if (cursor.id === cell.provider) break
      }
    return freeze({
      scope: node.id,
      key,
      definition: plan.fields.get(key)!,
      path,
      ...cell,
      reads: [...cell.reads],
      readers: node.graph.readers(key),
      possible: [...(plan.calculations.get(key)?.possible ?? [])],
    })
  }
  function preview(
    node: RecordState,
    requests: readonly ContextChange[],
    config: WriteOptions = {},
  ): ContextPreview {
    writableNow(node)
    const base = version
    if (config.expected !== undefined && config.expected !== node.version)
      invalid('conflict', [node.id], { expected: config.expected, actual: node.version }, 'runtime')
    const tick = config.tick
    if (tick !== undefined && (!Number.isSafeInteger(tick) || tick < 0))
      invalid('tick', ['tick'], {}, 'runtime')
    checkTree(requests)
    const writes = new Map<string, ContextChange>()
    const supplies = new Map<RecordState, Map<string, Supply>>()
    for (const [i, change] of freeze(changesSchema.parse(requests)).entries()) {
      const { key } = change
      const path = ['changes', i]
      const spec = writable(plan, role, node.kind, key, [...path, 'key'])
      if ((spec.boundary === 'tick') !== (tick !== undefined))
        invalid('boundary', path, { key }, 'runtime')
      if (change.kind === 'set') validateValue(spec, change.value, [...path, 'value'])
      const prior = writes.get(key)
      if (prior && !sameData(prior, change)) invalid('conflict', path, { key }, 'runtime')
      writes.set(key, change)
      const same =
        change.kind === 'inherit'
          ? !node.local.has(key)
          : node.local.has(key) && sameData(node.local.get(key), change.value)
      if (same || prior) continue
      const next =
        change.kind === 'inherit' ? inherited(node, spec) : { provider: node.id, value: change.value }
      // The nearest local setting cuts off the entire branch, even when
      // its effective value happens to match the old parent.
      const pending = [node]
      for (const target of pending) {
        let patch = supplies.get(target)
        if (!patch) supplies.set(target, (patch = new Map()))
        patch.set(key, next)
        for (const child of target.children) if (!child.local.has(key)) pending.push(child)
      }
    }
    const updates = [...supplies].map(([target, patch]) => {
      const change = target.graph.stage(patch, full)
      const info = delta(target, change, plan.compare)
      const previous = new Map(info.changed.map((key) => [key, target.graph.get(key).value]))
      return { target, change, info, previous }
    })
    const result = freeze({
      version: base + Number(updates.length > 0),
      ...(tick !== undefined && { tick }),
      scopes: updates.map((u) => u.info),
    })
    let used = false
    // Resource preparation samples several keys per mounted scope. Build the
    // index only when a multi-scope candidate is actually sampled. Direct
    // commits and single-screen edits pay no additional allocation.
    let candidates: Map<RecordState, Evaluation> | undefined
    function candidate(target: RecordState) {
      if (updates.length < 2) return updates[0]?.target === target ? updates[0].change : undefined
      if (!candidates) {
        candidates = new Map()
        for (const update of updates) candidates.set(update.target, update.change)
      }
      return candidates.get(target)
    }
    const current = () => !used && !disposed && base === version && nodes.get(node.id) === node
    return Object.freeze({
      result,
      current,
      read(scope: string, key: string) {
        if (!current()) invalid('stale', [node.id], {}, 'runtime')
        const target = find(scope)
        return (candidate(target)?.get(key) ?? target.graph.get(key)).value
      },
      commit() {
        writableNow(node)
        if (!current()) invalid('stale', [node.id], {}, 'runtime')
        used = true
        if (!updates.length) return result
        for (const change of writes.values()) {
          if (change.kind === 'inherit') node.local.delete(change.key)
          else node.local.set(change.key, change.value)
        }
        version++
        totals.commits++
        for (const { target, change, info } of updates) {
          target.graph.accept(change)
          target.version++
          totals.changes += info.changed.length
          totals.invalidated += info.invalidated.length
          totals.evaluated += info.evaluated.length
        }
        // Publish after *all* scopes are committed, and drain other receivers
        // after a failed host paint. The mutation must never be replayed.
        let fault: EngineFault | undefined
        function deliver(send: () => void) {
          try {
            send()
          } catch (e) {
            fault ??= new EngineFault(
              issue('context.notify', {
                phase: 'effect',
                context: { committed: true, version },
                cause: asIssue(e, 'effect'),
              }),
            )
          }
        }
        notifying = true
        try {
          for (const { target, info, previous } of updates) {
            for (const [key, before] of previous) {
              const bus = target.listeners.get(key)
              if (bus) deliver(() => bus.deliver(target.graph.get(key).value, before))
            }
            if (info.changed.length) deliver(() => target.changes.deliver(info))
          }
        } finally {
          notifying = false
        }
        if (fault) throw fault
        return result
      },
    })
  }

  function close(roots: RecordState[]) {
    if (!roots.length) return
    const all = [...roots]
    for (const node of all) for (const child of node.children) all.push(child)
    version++
    for (const node of all) {
      nodes.delete(node.id)
      node.parent?.children.delete(node)
      node.parent = undefined
      node.children.clear()
      node.graph.clear()
      node.local.clear()
      for (const bus of node.listeners.values()) bus.clear()
      node.listeners.clear()
      node.changes.clear()
    }
    let failure: EngineFault | undefined
    for (const node of all.reverse()) {
      try {
        node.closed.deliver()
      } catch (e) {
        failure ??= new EngineFault(
          issue('context.cleanup', {
            phase: 'effect',
            context: { committed: true },
            cause: asIssue(e, 'effect'),
          }),
        )
      } finally {
        node.closed.clear()
      }
    }
    if (failure) throw failure
  }
  function handle(node: RecordState) {
    const apply = (requests: readonly ContextChange[], config?: WriteOptions) =>
      preview(node, requests, config).commit()
    return Object.freeze({
      id: node.id,
      generation: node.generation,
      get version() {
        check(node)
        return node.version
      },
      read(key: string) {
        check(node)
        return node.graph.get(key).value
      },
      inspect(key: string) {
        return describe(node, key)
      },
      /** Persist only local, mutable profile settings. An inherited value
       * must not become a pinned override on the next device. */
      profile(): ContextProfile {
        check(node)
        const values = Object.fromEntries(
          [...node.local].filter(([key]) => {
            const spec = plan.inputs.get(key)!
            return spec.persistence === 'profile' && spec.mutable !== false
          }),
        )
        return freeze({ kind: 'everlight.contextProfile', version: 1, values } as const)
      },
      trace(key: string) {
        const pending = new Set([key])
        const entries: ReturnType<typeof describe>[] = []
        for (const id of pending) {
          const entry = describe(node, id)
          entries.push(entry)
          for (const dep of entry.reads) pending.add(dep)
        }
        return entries
      },
      subscribe(key: string, fn: (value: ContextValue, previous: ContextValue) => void) {
        check(node)
        node.graph.get(key)
        let bus = node.listeners.get(key)
        if (!bus) node.listeners.set(key, (bus = valueListeners()))
        return bus.subscribe(fn)
      },
      observe(fn: (delta: ScopeDelta) => void) {
        check(node)
        return node.changes.subscribe(fn)
      },
      onClose(fn: () => void) {
        check(node)
        return node.closed.subscribe(fn)
      },
      preview(requests: readonly ContextChange[], config?: WriteOptions) {
        return preview(node, requests, config)
      },
      apply,
      tryApply(requests: readonly ContextChange[], config?: WriteOptions) {
        return attempt(() => apply(requests, config), 'runtime', 'context.apply')
      },
      dispose() {
        if (nodes.get(node.id) !== node) return
        writableNow(node)
        close([node])
      },
    })
  }
  function open(definition: ScopeDefinition, options: { profile?: unknown } = {}) {
    writableNow()
    checkTree(definition)
    const { id, parent, kind = 'scope', values = {} } = freeze(scopeSchema.parse(definition))
    if (nodes.has(id)) invalid('duplicate', [id])
    const owner = parent ? nodes.get(parent) : undefined
    if (parent && !owner) invalid('parent', [id, 'parent'], { parent })
    const local = new Map(Object.entries(values))
    for (const [key, value] of local) {
      const path = [id, 'values', key]
      validateValue(writable(plan, role, kind, key, path, true), value, path)
    }
    if (options.profile !== undefined) {
      checkTree(options.profile)
      const profile = freeze(contextProfileSchema.parse(options.profile))
      for (const [key, value] of Object.entries(profile.values)) {
        const path = ['profile', 'values', key]
        if (plan.inputs.get(key)?.persistence !== 'profile')
          invalid('profile', path, { key }, 'validation')
        validateValue(writable(plan, role, kind, key, path), value, path)
        local.set(key, value)
      }
    }
    const graph = new Graph(plan, captureCalls)
    const node: RecordState = {
      id,
      kind,
      generation: ++generation,
      version: 0,
      parent: owner,
      local,
      children: new Set(),
      graph,
      listeners: new Map(),
      changes: changes(),
      closed: closed(),
    }
    const initial = new Map<string, Supply>()
    for (const [key, input] of plan.inputs) {
      initial.set(
        key,
        local.has(key) ? { provider: id, value: local.get(key)! } : inherited(node, input),
      )
    }
    graph.accept(graph.stage(initial))
    nodes.set(id, node)
    owner?.children.add(node)
    version++
    return handle(node)
  }
  if (options.scopes) {
    checkTree(options.scopes)
    const pending = new Map<string, ScopeDefinition>()
    for (const item of options.scopes) {
      const scope = scopeSchema.parse(item)
      if (pending.has(scope.id)) invalid('duplicate', [scope.id])
      pending.set(scope.id, scope)
    }
    for (const def of pending.values()) {
      const chain = new Map<string, ScopeDefinition>()
      let at: ScopeDefinition | undefined = def
      while (at) {
        if (chain.has(at.id)) invalid('cycle', [at.id, 'parent'], { chain: [...chain.keys(), at.id] })
        chain.set(at.id, at)
        at = at.parent ? pending.get(at.parent) : undefined
      }
      for (const layer of [...chain.values()].reverse()) {
        open(layer)
        pending.delete(layer.id)
      }
    }
  }
  return Object.freeze({
    open,
    scope(id: string) {
      return handle(find(id))
    },
    get version() {
      return version
    },
    snapshot(persistence?: 'profile' | 'simulation'): ScopeDefinition[] {
      check()
      return freeze(
        [...nodes.values()].map((node) => ({
          id: node.id,
          kind: node.kind,
          ...(node.parent && { parent: node.parent.id }),
          values: Object.fromEntries(
            [...node.local].filter(
              ([key]) => !persistence || plan.inputs.get(key)!.persistence === persistence,
            ),
          ),
        })),
      )
    },
    stats() {
      let subscriptions = 0
      for (const node of nodes.values()) {
        subscriptions += node.changes.size
        for (const bus of node.listeners.values()) subscriptions += bus.size
      }
      return { ...totals, scopes: nodes.size, subscriptions }
    },
    dispose() {
      if (disposed) return
      writableNow()
      disposed = true
      close([...nodes.values()].filter((n) => !n.parent))
    },
  })
}
export type ContextRuntime = ReturnType<typeof createRuntime>
export type ContextScope = ReturnType<ContextRuntime['scope']>
