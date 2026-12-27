import { checkTree, freeze } from '../declarations.js'
import { attempt, err, issue, EngineFault, type Result } from '../result.js'
import { confirmOnce, presentation } from './navigation.js'
import { validatePort } from './definition-values.js'
import { declarations, evaluateOperation } from './definition.js'
import type {
  Action,
  Catalog,
  Compiled,
  Definition,
  Fields,
  Part,
  Profile,
  Ref,
} from './definition-types.js'

export type ViewNode = Readonly<{
  key: string
  kind: string
  props: Fields
  children: readonly ViewNode[]
  source: { id: string; version: number; part: string }
  generation: number
}>
export type Effect = { id: string; ref: Ref; args: Fields; origin: string }
export type UIHost = {
  inputs: Fields
  context?: Fields
  /** Session-specific prefix issued by the owner, never restored from a bundle. */
  id?: string
  allowed?: (ref: Ref, args: Fields) => boolean
  request?: (effect: Effect) => unknown
  emit?: (port: string, args: Fields) => void
}
export type UIScope = {
  mode?: 'design' | 'sample' | 'history' | 'prediction' | 'play' | 'live'
  placement?: string
}
type Env = { inputs: Fields; state: Fields; context: Fields; item?: unknown; event?: Fields }
type Signal = { port: string; args: Fields; ref?: Ref }
type Target = {
  version: number
  signature: string
  send: (kind: string, data: Fields, next: Map<string, Fields>) => Signal[]
}
const fail = (code: string, path: string[] = []): never => {
  throw new EngineFault(issue('ui.' + code, { path }))
}
const unwrap = <T>(r: Result<T>) => {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const object = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v)
const record = (v: unknown): Fields => (object(v) ? v : {})
function field(v: unknown, path: unknown) {
  if (Array.isArray(path))
    for (const key of path) {
      if (v == null || !Object.hasOwn(v, key)) return undefined
      v = (v as Fields)[key]
    }
  return v
}
function expr(x: unknown, e: Env): unknown {
  if (Array.isArray(x)) return x.map((i) => expr(i, e))
  if (!object(x)) return x
  if (Object.hasOwn(x, 'constant')) return x.constant
  for (const name of ['input', 'state', 'context'] as const)
    if (typeof x[name] === 'string')
      return field(field(e[name === 'input' ? 'inputs' : name], [x[name]]), x.path)
  if (Array.isArray(x.item)) return field(e.item, x.item)
  if (Array.isArray(x.event)) return field(e.event, x.event)
  if (x.compute) return unwrap(evaluateOperation(x, values(record(x.args), e)))
  return values(x, e)
}
function values(map: Fields | undefined, e: Env): Fields {
  return Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k, expr(v, e)]))
}
// Identity includes the values read by an action, even if those values came
// from a parent binding. Style-only context updates may keep a held press.
function actionInputs(bindings: unknown, rules: Definition['rules'], env: Env) {
  const reads: unknown[] = []
  function visit(value: unknown) {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!object(value) || Object.hasOwn(value, 'constant')) return
    if (typeof value.context === 'string' || typeof value.state === 'string') {
      const found = expr(value, env)
      reads.push([found !== undefined, found])
    } else if (value.compute) visit(value.args)
    else Object.values(value).forEach(visit)
  }
  visit(bindings)
  visit(rules)
  return reads
}
const copy = <T>(v: T): T => {
  checkTree(v)
  return freeze(structuredClone(v))
}
function runtime(plan: Compiled, host: UIHost, scope: UIScope) {
  const mode = scope.mode ?? 'sample'
  const state = new Map<string, Fields>()
  const store = presentation<ViewNode | null>(null)
  let actions = new Map<string, Target>()
  let serial = 0,
    started = false,
    closed = false,
    revoked = false,
    busy = false
  let inputs = copy(host.inputs),
    context = copy(host.context ?? {})
  const pending = new Map<number, { key: number; command: { id: string; generation: number } }>()
  const counters = { evaluations: 0, changes: 0, requests: 0, notifications: 0, invalidations: 0 }
  function build(draft: Map<string, Fields>) {
    counters.evaluations++
    const targets = new Map<string, Target>(),
      kept = new Map<string, Fields>()
    function enter(
      d: Definition,
      key: string,
      vars: Fields,
      ctx: Fields,
      out: (ev: Signal, next: Map<string, Fields>) => Signal[],
      ancestry: string,
    ): ViewNode {
      const local = { ...vars }
      for (const [k, p] of Object.entries(d.inputs ?? {})) {
        if (local[k] === undefined && Object.hasOwn(p, 'default')) local[k] = p.default
        if (p.type === 'range' && object(local[k])) local[k] = { min: 0, ...local[k] }
        if (!validatePort(p, local[k]))
          fail(p.type === 'ratio' || p.type === 'range' || p.range ? 'range' : 'type', [key, k])
      }
      const base: Env = { inputs: local, context: { ...d.context, ...ctx }, state: {} }
      base.state = draft.get(key) ?? values(d.state, base)
      kept.set(key, base.state)
      const route = (binding: unknown, ev: Signal, next: Map<string, Fields>, env: Env): Signal[] => {
        const b = record(binding),
          e = { ...env, event: ev.args }
        if (b.request || b.emit) {
          const a = (b.request ?? b.emit) as Action
          const args = a.args ? values(a.args, e) : ev.args
          if (b.request) {
            const ref = d.effects?.[a.port] ?? fail('reference', [key, a.port])
            return [{ port: a.port, args, ref }]
          }
          return out({ port: a.port, args }, next)
        }
        const on = String(b.on ?? ev.port)
        const edits: Fields = Object.create(null)
        const results: Signal[] = []
        for (const rule of d.rules ?? []) {
          if (rule.on !== on || (rule.when !== undefined && expr(rule.when, e) !== true)) continue
          for (const [k, v] of Object.entries(values(rule.set, e))) {
            if (Object.hasOwn(edits, k)) fail('conflictingWrite', [key, k])
            edits[k] = v
          }
          if (rule.emit) results.push(...route({ emit: rule.emit }, ev, next, env))
          if (rule.request) results.push(...route({ request: rule.request }, ev, next, env))
        }
        if (Object.keys(edits).length) next.set(key, copy({ ...base.state, ...edits }))
        return results
      }
      function walk(p: Part, parent: string, env: Env): ViewNode {
        const path = parent + '/' + p.key
        const e = p.context ? { ...env, context: { ...env.context, ...values(p.context, env) } } : env
        const children: ViewNode[] = []
        const props: Fields = {}
        for (const k of [
          'role',
          'name',
          'text',
          'style',
          'value',
          'layout',
          'min',
          'max',
          'step',
          'disabled',
          'coverage',
          'description',
          'src',
          'points',
          'modal',
          'draggable',
          'choices',
          'decorations',
          'hidden',
          'clip',
          'bounds',
          'transform',
          'region',
          'readingOrder',
          'relations',
          'ref',
        ]) {
          if (Object.hasOwn(p, k)) props[k] = expr(p[k], e)
        }
        let generation = 0
        if (p.kind === 'use') {
          if (!p.resolved) return fail('reference', [path])
          const args = values(p.inputs, e)
          children.push(
            enter(
              p.resolved,
              path,
              args,
              e.context,
              (sig, next) => {
                if (sig.ref) return [sig]
                const link = p.outputs?.[sig.port]
                return link ? route(link, sig, next, e) : []
              },
              ancestry +
                JSON.stringify([p.ref, p.outputs, local, e.item, actionInputs(p.outputs, d.rules, e)]),
            ),
          )
        } else if (p.kind === 'slot') {
          if (p.content) children.push(walk(p.content, path, e))
        } else if (p.kind === 'when') {
          const branch = expr(p.test, e) ? p.yes : p.no
          if (branch) children.push(walk(branch, path, e))
        } else if (p.kind === 'repeat') {
          const items = expr(p.items, e)
          if (!Array.isArray(items) || !p.child) return fail('type', [path])
          const seen = new Set()
          for (const item of items) {
            const nested = { ...e, item }
            const id = expr(p.keyBy, nested)
            if ((typeof id !== 'string' || !id) && !Number.isSafeInteger(id)) fail('key', [path])
            if (seen.has(id)) fail('duplicateKey', [path])
            seen.add(id)
            children.push(walk(p.child, path + '/' + encodeURIComponent(JSON.stringify(id)), nested))
          }
        } else {
          for (const child of p.children ?? []) children.push(walk(child, path, e))
          if (p.kind === 'provider') {
            props.inputs = values(p.inputs, e)
            props.outputNames = Object.keys(p.outputs ?? {})
          }
          if (
            (p.kind === 'control' || p.kind === 'provider') &&
            !props.disabled &&
            (Object.keys(p.outputs ?? {}).length || d.rules?.length) &&
            mode !== 'design' &&
            mode !== 'history'
          ) {
            const signature =
              ancestry +
              JSON.stringify([
                d.id,
                d.version,
                p.outputs,
                p.role,
                local,
                e.item,
                d.rules,
                d.effects,
                actionInputs(p.outputs, d.rules, e),
              ])
            const prev = actions.get(path)
            generation = prev?.signature === signature ? prev.version : ++serial
            targets.set(path, {
              signature,
              version: generation,
              send: (kind, data, next) => {
                if (!Object.hasOwn(p.outputs ?? {}, kind) && !d.rules?.some((r) => r.on === kind))
                  return fail('event', [path, kind])
                if (
                  (props.role === 'slider' || props.role === 'spinbutton') &&
                  (kind === 'preview' || Object.hasOwn(data, 'value'))
                ) {
                  if (typeof data.value !== 'number' || !Number.isFinite(data.value))
                    fail('type', [path, 'value'])
                  if (typeof props.step === 'number' && props.step > 0) {
                    const steps = (Number(data.value) - Number(props.min ?? 0)) / props.step
                    if (Math.abs(steps - Math.round(steps)) > 1e-8) fail('range', [path, 'value'])
                  }
                }
                if (
                  typeof data.value === 'number' &&
                  (data.value < Number(props.min ?? -Infinity) ||
                    data.value > Number(props.max ?? Infinity))
                )
                  fail('range', [path])
                return route(p.outputs?.[kind], { port: kind, args: data }, next, e)
              },
            })
          }
        }
        return {
          kind: p.kind,
          key: path,
          generation,
          props,
          children,
          source: { id: d.id, version: d.version, part: p.key },
        }
      }
      const selected = scope.placement ? d.placements?.find((x) => x.key === scope.placement) : undefined
      if (scope.placement && d === plan.root && !selected) fail('reference', [scope.placement])
      if (selected) return walk(selected.use, key, base)
      if (d.body) return walk(d.body, key, base)
      return {
        key,
        kind: d.kind,
        generation: 0,
        source: { id: d.id, version: d.version, part: d.id },
        props: {},
        children: (d.placements ?? []).map((x) => walk(x.use, key + '/' + x.key, base)),
      }
    }
    const view = enter(plan.root, plan.root.id, inputs, context, (sig) => [sig], '')
    return { view: freeze(view), kept, targets }
  }
  function publish(candidate: ReturnType<typeof build>) {
    actions = candidate.targets
    for (const [id, p] of pending)
      if (actions.get(p.command.id)?.version !== p.command.generation) pending.delete(id)
    state.clear()
    candidate.kept.forEach((v, k) => state.set(k, v))
    counters.changes++
    store.publish(candidate.view)
  }
  const initial = build(state)
  const live = () => started && !closed && !revoked
  function invalidate() {
    pending.clear()
    actions.clear()
    counters.invalidations++
  }
  function dispose() {
    closed = true
    invalidate()
    state.clear()
    inputs = {}
    context = {}
    store.publish(null)
    store.dispose()
  }
  const session = {
    read: store.read,
    subscribe(fn: () => void) {
      if (!live()) return () => {}
      return store.subscribe(() => {
        counters.notifications++
        try {
          fn()
        } catch {
          /* Other consumers must still see invalidations. */
        }
      })
    },
    inspect: () => ({
      ...counters,
      pending: pending.size,
      subscriptions: store.subscribers,
      instances: state.size,
    }),
    update(next: Fields, ctx = context) {
      return attempt(() => {
        if (!live() || busy) fail('closed')
        const prev = inputs,
          old = context
        try {
          inputs = copy(next)
          context = copy(ctx)
          publish(build(state))
        } catch (error) {
          inputs = prev
          context = old
          throw error
        }
      })
    },
    invalidate() {
      if (live()) {
        invalidate()
        publish(build(state))
      }
    },
    revoke() {
      revoked = true
      invalidate()
      state.clear()
      inputs = {}
      context = {}
      store.publish(null)
      store.dispose()
    },
    begin(id: string) {
      const target = actions.get(id)
      if (!live() || !target) return
      const key = ++serial
      pending.set(key, { key, command: { id, generation: target.version } })
      return key
    },
    cancel: (key: number) => pending.delete(key),
    release(key: number, kind = 'activate', data: Fields = {}) {
      return confirmOnce(
        pending.get(key),
        key,
        () => pending.delete(key),
        ({ id, generation }) => session.dispatch(id, kind, data, generation).ok,
      )
    },
    dispatch(id: string, kind: string, data: Fields = {}, generation?: number) {
      return attempt(() => {
        const target = actions.get(id)
        if (!live() || busy || !target || (generation !== undefined && target.version !== generation))
          return fail('stale', [id])
        busy = true
        try {
          const next = new Map(state)
          const events = target.send(kind, copy(data), next)
          if (events.filter((x) => x.ref).length > 1) fail('conflictingWrite', [id])
          const candidate = build(next)
          for (const s of events)
            if (s.ref) {
              if (mode !== 'live' || !host.id || !host.request || !host.allowed?.(s.ref, s.args))
                fail('denied', [id])
            }
          if (!live() || target !== actions.get(id)) fail('stale', [id])
          const results = events.map((s) => {
            if (!live() || target !== actions.get(id)) return fail('stale', [id])
            if (!s.ref) {
              host.emit?.(s.port, s.args)
              return
            }
            const effect = { ref: s.ref, args: s.args, id: host.id + '/' + ++serial, origin: id }
            counters.requests++
            return host.request!(effect)
          })
          if (live() && target === actions.get(id)) publish(candidate)
          return { events, results }
        } finally {
          busy = false
        }
      })
    },
    dispose,
  }
  return {
    commit: () =>
      attempt(() => {
        if (started || closed) fail('closed')
        started = true
        publish(initial)
        return session
      }),
    discard: () => {
      if (!started) dispose()
    },
  }
}

/** Resolve a portable source once. Prepared sessions never share state, authority or pending input. */
export function compile(source: unknown, catalog: Catalog = {}, profile?: Profile) {
  const result = declarations.compile(source, catalog, profile)
  if (!result.ok) return result
  const plan = result.value
  return {
    ok: true as const,
    value: {
      ...plan,
      prepare(host: UIHost, scope: UIScope = {}) {
        if (scope.mode === 'prediction') return err(issue('ui.unsupported'))
        return attempt(() => runtime(plan, host, scope))
      },
    },
  }
}
export type UISession = ReturnType<typeof runtime> extends { commit: () => Result<infer S> } ? S : never
