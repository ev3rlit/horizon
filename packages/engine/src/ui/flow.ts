import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import {
  asIssue,
  err,
  EngineFault,
  issue,
  ok,
  schemaIssue,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { navigation, presentation, type Entry, type Route } from './navigation.js'

/** Which player input opens which screen, and what a confirmed screen asks of
 * the game. Types, components and command handlers are named here and
 * supplied by the host, so the whole declaration remains JSON. */
const layers = z.array(
  z.strictObject({
    id,
    order: z.int(),
    // pass never owns input, normal consumes only what it handles, exclusive
    // blocks every screen and declared input below it.
    input: z.enum(['pass', 'normal', 'exclusive']).default('normal'),
    // Ask the host to hold local time while a screen of this layer is visible.
    hold: z.boolean().default(false),
  }),
)
const screens = z.array(
  z.strictObject({
    id,
    layer: id,
    params: id.optional(),
    result: id.optional(),
    back: z.enum(['close', 'consume']).default('close'),
  }),
)
const inputs = z.array(z.strictObject({ id, params: id.optional() }))
const commands = z.array(z.strictObject({ id, params: id.optional() }))
const trigger = z.union([z.strictObject({ input: id }), z.strictObject({ confirmed: id })])
const effect = z.union([z.strictObject({ open: id }), z.strictObject({ submit: id })])
const rules = z.array(z.strictObject({ id, on: trigger, effects: z.array(effect).min(1) }))
export const flowSchema = z.strictObject({
  version: z.literal(1).default(1),
  start: id.optional(),
  layers: layers.default([]),
  screens: screens.default([]),
  inputs: inputs.default([]),
  commands: commands.default([]),
  rules: rules.default([]),
})
export type Flow = z.output<typeof flowSchema>
export type FlowPart = z.input<typeof flowSchema>
type Item<K extends FlowKind> = NonNullable<FlowPart[K]>[number]
const kinds = ['layers', 'screens', 'inputs', 'commands', 'rules'] as const
export type FlowKind = (typeof kinds)[number]

function fault(code: string, path: SourcePath, context: EngineIssue['context'] = {}): never {
  throw new EngineFault(issue('ui.flow.' + code, { phase: 'compile', path, context }))
}

/** Join fragments in order. The result is a fragment as well. */
export function flow(...parts: FlowPart[]): Flow {
  checkTree(parts)
  const all = parts.map((part) => flowSchema.parse(part))
  const starts = all.flatMap((part) => part.start ?? [])
  if (starts.length > 1) fault('duplicate', ['start'], { ids: starts })
  const result: Flow = {
    version: 1,
    ...(starts.length && { start: starts[0] }),
    layers: all.flatMap((part) => part.layers),
    screens: all.flatMap((part) => part.screens),
    inputs: all.flatMap((part) => part.inputs),
    commands: all.flatMap((part) => part.commands),
    rules: all.flatMap((part) => part.rules),
  }
  for (const kind of kinds) {
    const seen = new Set<string>()
    for (const [i, item] of result[kind].entries()) {
      if (seen.has(item.id)) fault('duplicate', [kind, i, 'id'], { id: item.id })
      seen.add(item.id)
    }
  }
  return freeze(result)
}

/** Derive a flow with one item replaced in place. Without a replacement the
 * item is removed. Other kinds in the new parts are appended. */
export function replacePart(source: FlowPart, kind: FlowKind, name: string, ...parts: FlowPart[]): Flow {
  const base = flow(source),
    next = flow(...parts)
  const at = base[kind].findIndex((item) => item.id === name)
  if (at < 0) fault('reference', [kind], { id: name })
  const { [kind]: added, ...rest } = next
  return flow(
    {
      ...base,
      [kind]: [...base[kind].slice(0, at), ...added, ...base[kind].slice(at + 1)],
    },
    rest,
  )
}

export const start = (name: string): FlowPart => ({ start: name })
export const layer = (name: string, options: Omit<Item<'layers'>, 'id'>): FlowPart => ({
  layers: [{ id: name, ...options }],
})
export const screen = (name: string, options: Omit<Item<'screens'>, 'id'>): FlowPart => ({
  screens: [{ id: name, ...options }],
})
export const input = (name: string, params?: string): FlowPart => ({
  inputs: [{ id: name, ...(params && { params }) }],
})
export const command = (name: string, params?: string): FlowPart => ({
  commands: [{ id: name, ...(params && { params }) }],
})
export type Trigger = z.infer<typeof trigger>
export type FlowEffect = z.infer<typeof effect>
/** The result a player confirmed on this screen. */
export const confirmed = (name: string): Trigger => ({ confirmed: name })
export const open = (name: string): FlowEffect => ({ open: name })
export const submit = (name: string): FlowEffect => ({ submit: name })
export const on = (name: string, source: string | Trigger, ...effects: FlowEffect[]): FlowPart => ({
  rules: [{ id: name, on: typeof source === 'string' ? { input: source } : source, effects }],
})

export type FlowHost = {
  types?: Readonly<Record<string, z.ZodType>>
  /** Return whether the game accepted the request. */
  commands?: Readonly<Record<string, (value: never) => boolean>>
  /** A command threw, or a subscriber could not draw. The step is already
   * committed: call refresh, never the input again. Without a handler a
   * failed display is thrown. */
  onError?: (problem: EngineIssue) => void
}
export type FlowEntry = Readonly<{ key: number; screen: string; params?: unknown }>
export type FlowView = Readonly<{
  visible: readonly FlowEntry[]
  held: boolean
  /** Control to focus when the top screen is revealed again. */
  focus?: string
}>
export type FlowStep = {
  opened: number[]
  closed: number[]
  commands: { id: string; accepted: boolean; error?: EngineIssue }[]
}

type Declared = Flow & { start: string }
type ScreenRoute = Route & { params?: unknown }
function link(source: FlowPart, host: FlowHost): Declared {
  const data = flow(source)
  const names = Object.fromEntries(
    kinds.map((kind) => [kind, new Map<string, unknown>(data[kind].map((item) => [item.id, item]))]),
  ) as { [K in FlowKind]: Map<string, Flow[K][number]> }
  const need = <K extends FlowKind>(kind: K, name: string, path: SourcePath) =>
    names[kind].get(name) ?? fault('reference', path, { id: name })
  const type = (name: string | undefined, path: SourcePath) => {
    if (name !== undefined && !Object.hasOwn(host.types ?? {}, name))
      fault('reference', path, { type: name })
  }
  // The payload is handed over unchanged. A target without params ignores it.
  const match = (actual: string | undefined, expected: string | undefined, path: SourcePath) => {
    if (expected !== undefined && actual !== expected)
      fault('type', path, { expected, actual: actual ?? null })
  }
  const first = data.start
  if (first === undefined) return fault('reference', ['start'])
  const root = need('screens', first, ['start'])
  if (root.params || root.result) fault('type', ['start'], { id: first })
  const orders = new Set<number>()
  for (const [i, { order }] of data.layers.entries()) {
    if (orders.has(order)) fault('order', ['layers', i, 'order'], { order })
    orders.add(order)
  }
  for (const [i, item] of data.screens.entries()) {
    need('layers', item.layer, ['screens', i, 'layer'])
    type(item.params, ['screens', i, 'params'])
    type(item.result, ['screens', i, 'result'])
  }
  for (const [i, item] of data.inputs.entries()) type(item.params, ['inputs', i, 'params'])
  for (const [i, item] of data.commands.entries()) {
    type(item.params, ['commands', i, 'params'])
    if (!Object.hasOwn(host.commands ?? {}, item.id))
      fault('host', ['commands', i, 'id'], { id: item.id })
  }
  for (const [i, rule] of data.rules.entries()) {
    const path = ['rules', i]
    let payload: string | undefined
    if ('input' in rule.on) payload = need('inputs', rule.on.input, [...path, 'on', 'input']).params
    else {
      const at = [...path, 'on', 'confirmed']
      payload = need('screens', rule.on.confirmed, at).result
      if (!payload) fault('type', at, { id: rule.on.confirmed })
    }
    for (const [j, item] of rule.effects.entries()) {
      if ('open' in item) {
        const at = [...path, 'effects', j, 'open']
        if (item.open === first) fault('type', at, { id: first })
        match(payload, need('screens', item.open, at).params, at)
      } else {
        const at = [...path, 'effects', j, 'submit']
        match(payload, need('commands', item.submit, at).params, at)
      }
    }
  }
  return { ...data, start: first }
}

/** One player's open screens. Each call commits the screens, then sends the
 * requested commands, then notifies the display, and never goes back. */
export function linkFlow(source: FlowPart, host: FlowHost = {}) {
  const data = link(source, host)
  const nav = navigation<ScreenRoute>(data.layers)
  const layerOf = new Map(data.layers.map((item) => [item.id, item]))
  const screenOf = new Map(data.screens.map((item) => [item.id, item]))
  const inputOf = new Map(data.inputs.map((item) => [item.id, item]))
  const route = (name: string, params?: unknown): ScreenRoute => {
    const { layer, back } = screenOf.get(name)!
    return { id: name, layer, back, ...(params !== undefined && { params }) }
  }
  let state = nav.start(route(data.start))
  function view(): FlowView {
    const { visible, held } = nav.inspect(state)
    const { focus } = nav.top(state)
    return freeze({
      visible: visible.map(({ key, route: { id, params } }) => ({
        key,
        screen: id,
        ...(params !== undefined && { params: structuredClone(params) }),
      })),
      held,
      ...(focus !== undefined && { focus }),
    })
  }
  const store = presentation(view())
  function publish() {
    try {
      store.publish(view())
    } catch (error) {
      const problem = issue('ui.flow.display', {
        phase: 'effect',
        context: { committed: true },
        cause: asIssue(error, 'effect', 'ui.host'),
      })
      if (!host.onError) throw new EngineFault(problem)
      host.onError(problem)
    }
  }
  const refuse = (code: string, context: EngineIssue['context'], cause?: EngineIssue) =>
    err(issue('ui.flow.' + code, { kind: 'rejection', context, ...(cause && { cause }) }))
  function read(
    type: string | undefined,
    value: unknown,
    context: EngineIssue['context'],
  ): Result<unknown> {
    if (type === undefined) return ok(undefined)
    const parsed = host.types![type].safeParse(value)
    return parsed.success ? ok(parsed.data) : refuse('payload', context, schemaIssue(parsed.error))
  }
  /** The exclusive screen above this instance, if any. */
  function blocker(key: number) {
    const { visible } = nav.inspect(state)
    const above = visible.slice(visible.findIndex((e) => e.key === key) + 1)
    return above.findLast((e) => layerOf.get(e.route.layer)!.input === 'exclusive')
  }
  function show(step: FlowStep, name: string, params: unknown, focus?: string) {
    const target = screenOf.get(name)!
    const value = target.params === undefined ? undefined : params
    const old = state.windows.find((e) => e.route.id === name)
    const kept = old && sameData(old.route.params, value)
    if (kept) state.windows.splice(state.windows.indexOf(old), 1)
    else if (old) step.closed.push(...nav.close(state, old.key).map((e) => e.key))
    // Last within its own layer, below every window of a higher one.
    const { order } = layerOf.get(target.layer)!
    const above = state.windows.findIndex((e) => layerOf.get(e.route.layer)!.order > order)
    const at = above < 0 ? state.windows.length : above
    let entry: Entry<ScreenRoute>
    if (kept) entry = old
    else {
      entry = { key: state.next++, route: route(name, structuredClone(value)) }
      step.opened.push(entry.key)
      if (focus !== undefined) (state.windows[at - 1] ?? state.pages[0]).focus = focus
    }
    state.windows.splice(at, 0, entry)
  }
  function run(matches: (on: Trigger) => boolean, payload: unknown, step: FlowStep, focus?: string) {
    const requests: string[] = []
    for (const rule of data.rules) {
      if (!matches(rule.on)) continue
      for (const item of rule.effects) {
        if ('open' in item) show(step, item.open, payload, focus)
        else requests.push(item.submit)
      }
    }
    for (const id of requests) {
      try {
        const send = host.commands![id] as (value: unknown) => boolean
        step.commands.push({ id, accepted: send(payload) })
      } catch (cause) {
        const error = asIssue(cause, 'effect', 'ui.flow.command')
        step.commands.push({ id, accepted: false, error })
        host.onError?.(error)
      }
    }
    publish()
    return ok(step)
  }
  const blank = (): FlowStep => ({ opened: [], closed: [], commands: [] })
  return {
    declaration: data as Flow,
    read: store.read,
    subscribe: store.subscribe,
    top: () => store.read().visible.at(-1)!,
    /** A player input raised on the start screen, or on the instance `from`.
     * `focus` names the control that raised it and receives focus on return. */
    send(
      name: string,
      value?: unknown,
      options: { focus?: string; from?: number } = {},
    ): Result<FlowStep> {
      const source = inputOf.get(name)
      if (!source) return refuse('input', { input: name })
      const from = options.from ?? state.pages[0].key
      if (!nav.inspect(state).visible.some((e) => e.key === from))
        return refuse('stale', { input: name, key: from })
      const owner = blocker(from)
      if (owner) return refuse('blocked', { input: name, owner: owner.route.id })
      const payload = read(source.params, value, { input: name })
      if (!payload.ok) return payload
      return run((on) => 'input' in on && on.input === name, payload.value, blank(), options.focus)
    },
    /** Consume the instance before any command can run, so a repeated or late
     * confirmation of the same key is refused. */
    confirm(key: number, value?: unknown): Result<FlowStep> {
      const entry = state.windows.find((e) => e.key === key)
      if (!entry) return refuse('stale', { key })
      const name = entry.route.id
      const owner = blocker(key)
      if (owner) return refuse('blocked', { screen: name, owner: owner.route.id })
      const { result } = screenOf.get(name)!
      if (!result) return refuse('payload', { screen: name })
      const payload = read(result, value, { screen: name })
      if (!payload.ok) return payload
      const closed = nav.close(state, key).map((e) => e.key)
      return run((on) => 'confirmed' in on && on.confirmed === name, payload.value, {
        ...blank(),
        closed,
      })
    },
    /** False when nothing is left to close, so the game can use the input. */
    back() {
      const handled = nav.back(state)
      if (handled) publish()
      return handled
    },
    /** Close every window, for example when another game is entered. */
    reset() {
      state = { ...state, windows: [] }
      delete state.pages[0].focus
      publish()
    },
    refresh: publish,
  }
}
export type FlowRun = ReturnType<typeof linkFlow>
