import { Screen, type UINode } from '../../packages/engine/src/ui/index.js'
import type {
  InterfaceCall,
  InterfaceReply,
  PublicTarget,
  PublicEvents,
  PublicReceipt,
} from 'everlight-engine/interface'

type Client = {
  call(command: InterfaceCall): InterfaceReply
  onReset(reset: () => void): () => void
}
type Preferences = { locale: 'ko' | 'en'; size: number; muted: boolean; reducedMotion: boolean }
type Targets = { targets: readonly { id: string; title: string }[] }
type Notice = PublicEvents['events'][number]
type Channel = 'announce' | 'tone' | 'flash'
type Output = { channel: Channel; key: string; text: string }
type HudOptions = {
  screen?: Screen
  /** Return false only if the device definitely did not deliver this output. */
  deliver?: (output: Output) => void | boolean
}

const labels: Record<string, readonly [string, string]> = {
  hp: ['체력', 'Health'],
  maxHp: ['최대 체력', 'Max health'],
  mana: ['마나', 'Mana'],
  potions: ['물약', 'Potions'],
  potion: ['물약', 'Potion'],
  spell: ['마법', 'Spell'],
  stock: ['재고', 'Stock'],
  items: ['보유', 'Owned'],
  cash: ['잔액', 'Balance'],
  buy: ['구매', 'Buy'],
  point: ['점', 'point'],
  item: ['개', 'item'],
  bottle: ['병', 'bottle'],
  coin: ['코인', 'coin'],
  met: ['달성', 'Met'],
  missed: ['미달', 'Not met'],
  unknown: ['확인 중', 'Pending'],
  unmet: ['미확인', 'Unknown'],
  applied: ['적용', 'Applied'],
  rejected: ['거절', 'Rejected'],
  delivered: ['전달 완료', 'Delivered'],
  failed: ['알림 실패', 'Notification failed'],
  insufficient: ['부족', 'Insufficient'],
  danger: ['위험', 'Danger'],
  expired: ['확인 불가', 'Unavailable'],
  request: ['요청', 'Request'],
}

let nextDevice = 0

/** Mount one local player. Only a physical activation submits, never a read, focus or redraw. */
export function mountInterfaceHud(client: Client, options: HudOptions = {}) {
  const screen = options.screen ?? new Screen()
  const device = 'in-hud' + ++nextDevice + 'x'
  let activation = 0
  let version = 0
  let preferences: Preferences = { locale: 'ko', size: 16, muted: false, reducedMotion: false }
  let target: PublicTarget | undefined
  let menu: Targets | undefined
  let order: PublicReceipt | undefined
  let last: Extract<InterfaceCall, { op: 'run' }> | undefined
  let error: string | undefined
  let closed = false
  let sequence = 0
  const held = new Set<string>()
  const seen = new Set<string>()
  const pending = new Set<Output>()
  let warning: { kind: string; live: boolean } | undefined
  let cursor: string | undefined
  const label = (key: string) => labels[key]?.[preferences.locale === 'ko' ? 0 : 1] ?? key
  const amount = (value: number, unit: string) =>
    preferences.locale === 'ko'
      ? value + label(unit)
      : value + ' ' + label(unit) + (value === 1 ? '' : 's')

  function reset() {
    sequence++
    target = menu = order = last = error = warning = cursor = undefined
    held.clear()
    seen.clear()
    pending.clear()
    screen.clear()
  }
  const detach = client.onReset(reset)

  // A synchronous owner may notify, revoke or replace a view inside a call.
  function call<T>(command: InterfaceCall): T {
    if (closed) throw Error('interface.unavailable')
    const token = ++sequence
    const reply = client.call(command)
    if (token !== sequence) throw Error('interface.stale')
    if (!reply.ok) {
      reset()
      error = reply.error.code
      draw()
      throw Error(error)
    }
    return reply.value as T
  }

  function draw() {
    const token = sequence
    const children: UINode[] = []
    const handlers = new Map<string, () => void>()
    const line = (id: string, value: string) => children.push({ kind: 'text', id, value })
    function button(id: string, title: string, act: () => void, disabled = false) {
      children.push({
        kind: 'button',
        id,
        label: title,
        disabled,
        children: [{ kind: 'text', value: title }],
      })
      if (!disabled) handlers.set(id, act)
    }
    for (const { id, title } of menu?.targets ?? []) button(id, title, () => read(id))
    if (target) {
      const { view, requests, canSubmit } = target
      const { fields, condition, goal, actions } = view
      for (const [id, field] of Object.entries(fields)) {
        line(id, label(id) + ' ' + amount(field.value, field.unit))
      }
      if (goal) {
        const test = goal.test
        if ('ratio' in test) {
          const [a, b] = test.ratio
          const ratio = fields[a].value / fields[b].value
          line('percent', Math.round(ratio * 100) + '%')
          children.push({ kind: 'progress', id: 'health', label: label(a), value: ratio })
          line('goal', label(a) + ' ≥ ' + test.atLeast * 100 + '%')
        } else {
          line('goal', label(test.field) + ' ≥ ' + amount(test.atLeast, test.unit))
        }
        line('status', label(condition === null ? 'unmet' : condition ? 'met' : 'missed'))
      }
      for (const [name, action] of Object.entries(actions)) {
        const { min, max, unit } = action.value
        const empty = action.availability === 'insufficient'
        // This sample exposes one button per allowed quantity (one to three).
        for (let n = min; n <= max; n++) {
          const title =
            label(name) + ' ' + amount(n, unit) + (empty ? ' · ' + label('insufficient') : '')
          button(n === min ? name : name + n, title, () => submit(name, n), !canSubmit || empty)
        }
      }
      requests.forEach((ref, i) =>
        button('request' + i, label('request') + ' ' + (i + 1), () => receipt(ref)),
      )
    }
    if (order) {
      const message = []
      if (order.action) message.push(label(order.action) + ' ' + amount(order.value, order.unit))
      message.push(label(order.expired ? 'expired' : order.status))
      if (order.delivery === 'delivered' || order.delivery === 'failed')
        message.push(label(order.delivery))
      if (order.reason) message.push(order.reason)
      line('receipt', message.join(' · '))
    }
    if (error) line('error', error)
    if (warning)
      children.push({
        kind: 'text',
        id: 'alert' + seen.size,
        value: label(warning.kind),
        ...(warning.live ? { announce: 'assertive' as const } : {}),
        tone: 'warning',
      })
    if (!screen.presentation) present()
    if (token !== sequence) throw Error('interface.stale')
    screen.commit([{ kind: 'panel', id: 'hud', width: 375, gap: 4, children }], handlers)
    if (token !== sequence) throw Error('interface.stale')
  }
  function present() {
    screen.presentContext({
      locale: preferences.locale,
      size: preferences.size,
      version: ++version,
      labels: {},
      text: {},
      theme: 'dark',
      direction: 'ltr',
      family: 'sans-serif',
    })
  }
  function settings(change: Partial<Preferences>) {
    if (closed) return
    // Translate an already delivered warning silently rather than changing a live region.
    if (warning && change.locale && change.locale !== preferences.locale) warning.live = false
    preferences = { ...preferences, ...change }
    for (const item of pending) if (!enabled(item.channel)) pending.delete(item)
    if (!screen.tree.length) return
    present()
    draw()
  }
  function list() {
    reset()
    menu = call<Targets>({ op: 'list' })
    draw()
    return menu
  }
  function read(id: string) {
    if (target?.view.id !== id) reset()
    target = call<PublicTarget>({ op: 'get', id })
    menu = order = error = undefined
    cursor ??= target.eventCursor
    draw()
    return target
  }
  function receipt(ref: string) {
    const next = call<PublicReceipt>({ op: 'request', ref })
    if (order?.ref === ref && order.resultRevision > next.resultRevision) return order
    order = next
    error = undefined
    draw()
    return order
  }
  function submit(action: string, value: number) {
    if (!target?.canSubmit || !target.basis) return
    const id = target.view.id
    last = Object.freeze({
      op: 'run',
      id,
      action,
      value,
      inputId: device + ++activation,
      basis: target.basis,
    })
    const result = call<PublicReceipt>(last)
    read(id)
    order = result
    draw()
  }

  function events(after?: string) {
    if (!target) throw Error('interface.unavailable')
    return call<PublicEvents>({
      op: 'events',
      id: target.view.id,
      ...(after === undefined ? {} : { after }),
    })
  }
  function enabled(channel: Channel) {
    return (
      channel === 'announce' || (channel === 'tone' ? !preferences.muted : !preferences.reducedMotion)
    )
  }
  function notify(item: Output) {
    if (!enabled(item.channel)) return
    const token = sequence
    try {
      if (options.deliver?.(item) === false && token === sequence) pending.add(item)
    } catch {
      // Missing acknowledgement does not mean that the device failed to present.
    }
  }
  function announce(event: Notice) {
    if (seen.has(event.key)) return
    seen.add(event.key)
    const text = label(event.kind)
    warning = { kind: event.kind, live: true }
    const token = sequence
    draw()
    for (const channel of ['announce', 'tone', 'flash'] as const) {
      if (token !== sequence) break
      notify({ key: event.key, channel, text })
    }
  }
  function poll() {
    if (cursor === undefined || !target) return
    const id = target.view.id
    let page: PublicEvents
    try {
      page = events(cursor)
    } catch (e) {
      if (!(e instanceof Error && e.message === 'interface.resync')) throw e
      read(id)
      return
    }
    cursor = page.next
    const token = sequence
    for (const item of [...pending]) {
      if (token !== sequence) return
      pending.delete(item)
      notify(item)
    }
    for (const event of page.events) {
      if (token !== sequence) return
      announce(event)
    }
  }

  return {
    screen,
    list,
    read,
    receipt,
    events,
    poll,
    settings,
    lastInput: () => last,
    keyDown(code: string) {
      if (held.has(code)) return false
      held.add(code)
      return screen.key(code)
    },
    keyUp(code: string) {
      held.delete(code)
    },
    click(action: string, derivedFrom?: string) {
      if (derivedFrom !== undefined) return last?.inputId === derivedFrom && last.action === action
      return screen.press(action)
    },
    close() {
      if (closed) return
      closed = true
      detach()
      reset()
    },
  }
}
