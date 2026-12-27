import type { InterfaceConnection } from '../../packages/engine/src/interface/connection.js'
import { err, issue, type Result } from '../../packages/engine/src/result.js'
import { Screen } from '../../packages/engine/src/ui/index.js'
import {
  createAlertReceiver,
  type AlertDelivery,
  type AlertStream,
  type HudSettings,
} from './hud-alerts.js'
import {
  hudNodes,
  type HudModel,
  type Listing,
  type Observation,
  type Outcome,
} from './hud-presentation.js'
export { createAlertReceiver }

type Options = {
  screen?: Screen
  inputId?: () => string
  receiver?: ReturnType<typeof createAlertReceiver>
  deliver?: (event: AlertDelivery) => boolean
}
type ReadOptions = { ref?: string; events?: true }
const stale = () => err(issue('interface.stale', { kind: 'rejection' }))

/** Mount the public client on an engine Screen, optionally supplied by the canvas overlay.
 * List the connection's grants before enabling actions. Reading never consumes an event. */
export function openHud(connection: InterfaceConnection, options: Options = {}) {
  const screen = options.screen ?? new Screen()
  const receiver = options.receiver ?? createAlertReceiver()
  const allocate = options.inputId ?? (() => 'in-' + crypto.randomUUID())
  const settings: HudSettings = { language: 'ko', fontSize: 16, muted: false, reducedMotion: false }
  const held = new Set<string>()
  const quantity = new Map<string, number>()
  let catalog: Listing[] = []
  let model: HudModel = {}
  let epoch = connection.epoch()
  let sequence = 0
  let closed = false
  let last: Result<unknown> | undefined
  let warnings = 0
  function reset() {
    sequence++
    epoch = connection.epoch()
    catalog = []
    model = {}
    quantity.clear()
    held.clear()
    last = undefined
    screen.clear()
  }
  const stop = connection.onInvalidate(reset)
  function mounted() {
    if (closed) return false
    if (epoch !== connection.epoch()) {
      reset()
      return false
    }
    return true
  }

  function paint() {
    if (!mounted()) return
    const current = sequence
    const handlers = new Map<string, () => void>()
    function bind(id: string, fn: () => Result<unknown> | undefined) {
      handlers.set(id, () => {
        if (!mounted() || current !== sequence) return
        last = fn()
      })
    }
    catalog.forEach(({ id, refs }, i) => {
      bind('target' + i, () => read(id))
      refs.forEach((ref, j) => bind('ref' + i + '_' + j, () => read(id, { ref })))
    })
    const { view, record } = model
    bind('catalog', list)
    if (record) {
      bind('resolve', () => resolve(record.id, record.ref))
      bind('refresh', () => read(record.id, { ref: record.ref }))
    }
    for (const [action, desc] of Object.entries(view?.actions ?? {})) {
      if (!view) continue
      const { min, max } = desc.input
      bind(action, () => submit(view, action, quantity.get(action) ?? min))
      if (min !== max)
        bind('amount-' + action, () => {
          const value = quantity.get(action) ?? min
          quantity.set(action, value === max ? min : value + 1)
          paint()
          return undefined
        })
    }
    const children = hudNodes(model, catalog, settings, quantity)
    if (!children.length) {
      screen.clear()
      return
    }
    if (
      screen.presentation?.locale !== settings.language ||
      screen.presentation.size !== settings.fontSize
    ) {
      screen.presentContext({
        locale: settings.language,
        size: settings.fontSize,
        theme: 'dark',
        direction: 'ltr',
        family: 'system-ui',
        version: (screen.presentation?.version ?? 0) + 1,
        text: {},
        labels: {},
      })
    }
    if (!mounted() || current !== sequence) return
    const focused = screen.focused
    screen.commit([{ kind: 'panel', id: 'hud', width: 520, children }], handlers)
    // Never move the next Enter to another action when the selected resource runs out.
    if (!screen.focused && current === sequence && (!focused || !view?.actions[focused]))
      screen.key('Tab')
  }

  function present<T>(result: Result<T>) {
    const token = sequence
    paint()
    return mounted() && token === sequence ? result : stale()
  }

  function ask<T>(request: unknown): Result<T> {
    if (!mounted()) return stale()
    const token = ++sequence
    const result = connection.call(request)
    if (!mounted() || token !== sequence) return stale()
    if (!result.ok) {
      // No raw error text or diagnostic context enters the display.
      const waiting = result.error.code === 'interface.unavailable'
      if (!waiting) catalog = []
      model = waiting ? { waiting, record: model.record } : {}
      quantity.clear()
      return present(result)
    }
    return result as Result<T>
  }

  function list() {
    const result = ask<Listing[]>({ op: 'list' })
    if (result.ok) {
      catalog = result.value
      quantity.clear()
      model = {}
      return present(result)
    }
    return result
  }

  function select(id: string) {
    if ((model.view?.id ?? model.record?.id) !== id) {
      model = {}
      quantity.clear()
    }
  }

  function showResult(result: Result<Outcome>) {
    if (!result.ok) return result
    const record = result.value
    select(record.id)
    if (model.record?.ref === record.ref && model.record.recordRevision > record.recordRevision) {
      paint()
      return stale()
    }
    model.record = record
    return present(result)
  }
  function resolve(id: string, ref: string) {
    if (!catalog.some((entry) => entry.id === id && entry.canResolve && entry.refs.includes(ref)))
      return err(issue('interface.denied', { kind: 'rejection' }))
    return showResult(ask<Outcome>({ op: 'resolve', id, ref }))
  }
  function read(id: string, options: ReadOptions = {}): Result<unknown> {
    const request = { ...options, op: 'read', id }
    if (options.ref !== undefined) return showResult(ask<Outcome>(request))
    if (options.events) {
      const result = ask<AlertStream>(request)
      if (result.ok) {
        select(id)
        model.history = { gap: result.value.gap, count: result.value.entries.length }
        return present(result)
      }
      return result
    }
    const result = ask<Observation>(request)
    if (!result.ok) return result
    const view = result.value
    select(id)
    const prev = model.view
    if (prev && (view.commit < prev.commit || view.timeUs < prev.timeUs)) {
      paint()
      return stale()
    }
    model.view = view
    model.waiting = false
    return present(result)
  }
  function submit(view: Observation, action: string, value: number) {
    const inputId = allocate()
    if (!mounted() || model.view !== view) return stale()
    const { id, basis } = view
    const result = ask<Outcome>({ op: 'run', id, basis, action, value, inputId })
    if (!result.ok) return result
    model.record = result.value
    const version = epoch
    read(id)
    return version === epoch && mounted() ? result : stale()
  }
  function focus(action: string, value: number) {
    if (!mounted()) return false
    const spec = model.view?.actions[action]?.input
    if (
      !spec ||
      !Number.isSafeInteger(value) ||
      value < spec.min ||
      value > spec.max ||
      !screen.focus(action)
    )
      return false
    if (quantity.get(action) !== value) {
      quantity.set(action, value)
      paint()
    }
    return true
  }
  function press(fn: () => boolean) {
    if (!mounted()) return
    last = undefined
    fn()
    return last as Result<unknown> | undefined
  }

  // Delivery is a separate, trusted live operation. The public history itself never triggers playback.
  function receive(key: string) {
    const view = model.view
    if (!view || !catalog.some((item) => item.id === view.id && item.canSubmit)) return false
    const stream = read(view.id, { events: true })
    if (!stream.ok || view !== model.view) return false
    const { entries, gap } = stream.value as AlertStream
    if (gap || !entries.some((event) => event.key === key && event.cue === 'danger')) return false
    const scope = JSON.stringify([view.id, view.run, view.generation, view.subject])
    const current = () => mounted() && view === model.view
    return receiver(scope, key, settings, current, (event) => {
      const accepted =
        options.deliver?.(event) ?? (event.channel === 'caption' || event.channel === 'speech')
      if (accepted && current() && (event.channel === 'caption' || event.channel === 'speech')) {
        model.warning = {
          id: 'alert' + ++warnings,
          text: event.text,
          announce: event.channel === 'speech',
        }
        paint()
      }
      return accepted
    })
  }

  return {
    list,
    read,
    resolve,
    receive,
    focus,
    button(action: string, value: number, derived = false) {
      if (derived || held.size || !focus(action, value)) return
      return press(() => screen.press(action))
    },
    key(code: string, down: boolean) {
      if (!down) {
        held.delete(code)
        return
      }
      if (held.has(code)) return
      if (code === 'Enter' || code === 'Space') held.add(code)
      return press(() => screen.key(code))
    },
    pad(down: boolean) {
      if (down) held.add('pad')
      else held.delete('pad')
      return press(() => screen.pad({ accept: down }))
    },
    configure(change: Partial<HudSettings>) {
      if (!mounted()) return
      Object.assign(settings, change)
      paint()
    },
    frame() {
      mounted()
      return {
        text: screen.items.flatMap((item) => (item.text ? [item.text] : [])).join(' · '),
        ratio: screen.item('health')?.ratio,
        focus: screen.focused,
        buttons: screen.items.flatMap(({ node }) =>
          node.kind === 'button' ? [{ id: node.id, label: node.label, disabled: node.disabled }] : [],
        ),
      }
    },
    close() {
      if (closed) return
      closed = true
      stop()
      reset()
    },
  }
}

export { mountInterfaceHud } from './bound-hud.js'
