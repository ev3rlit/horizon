import { adapter, type Emit, type Disconnect } from './adapter.js'
import { catalog, GamepadButton, MouseButton } from './builtins.js'
import type { Channel } from './catalog.js'
import type { Contact } from './gestures.js'

type Kind = 'keyboard' | 'gamepad' | 'pointer' | 'sensor'
const claims = new WeakMap<EventTarget, Set<Kind>>()
/** Ensure a surface has only one listener for each class of physical event. */
export function claim(target: EventTarget, kind: Kind): () => void {
  const set = claims.get(target) ?? new Set<Kind>()
  if (set.has(kind)) throw new RangeError('device.occupied')
  claims.set(target, set)
  set.add(kind)
  let live = true
  return () => {
    if (live) {
      set.delete(kind)
      live = false
    }
  }
}

export interface Pad {
  readonly connected: boolean
  readonly index: number
  readonly id: string
  readonly mapping: string
  readonly axes: readonly number[]
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[]
}
export interface BrowserOptions {
  target: EventTarget
  emit: Emit
  clock?: (event?: Event) => number
  filter?: (event: Event, channel: string) => boolean
  disconnect?: Disconnect
  sourceId?: string
  sourceEpoch?: number
  keyboard?: boolean
  /** Use layout keys instead of physical codes. Composition text still belongs to its editor. */
  logical?: boolean
  pointer?: boolean
  gamepad?: boolean
  sensor?: boolean
  /** Raw contact samples, with y increasing upward, for trajectory recognition. */
  contact?: (contact: Contact) => void
  /** CSS pixel conversions for line- and page-based wheel events. */
  wheelPixels?: { line: number; page: number }
}

type Keyboard = Event & {
  key: string
  code: string
  repeat: boolean
  isComposing?: boolean
  keyCode?: number
}
type Pointer = Event & {
  pointerId: number
  pointerType: string
  button: number
  clientX: number
  clientY: number
  movementX: number
  movementY: number
  pressure: number
  tiltX: number
  tiltY: number
  getCoalescedEvents?: () => Pointer[]
}
type Wheel = Event & { deltaX: number; deltaY: number; deltaMode: number }
type Motion = Event & {
  acceleration?: { x: number | null; y: number | null; z: number | null } | null
  rotationRate?: { alpha: number | null; beta: number | null; gamma: number | null } | null
}
type Orientation = Event & { alpha: number | null; beta: number | null; gamma: number | null }

function editing(event: Event) {
  const target = event.target as { isContentEditable?: boolean; tagName?: string } | null
  return !!target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
}

const buttons = Object.values(GamepadButton)
const mouseButtons = Object.values(MouseButton)

function neutral(channel: Channel, value: unknown) {
  const origin = channel.neutral
  return Array.isArray(origin) && Array.isArray(value)
    ? origin.every((n, i) => n === value[i])
    : origin === value
}

/** Attach a capture listener and explicitly poll every connected standard pad. */
export function browser(options: BrowserOptions) {
  const { target, sourceEpoch = 1, sourceId = 'keyboard', filter, logical = false, contact } = options
  const clock = options.clock ?? ((e?: Event) => Math.floor((e?.timeStamp ?? performance.now()) * 1000))
  const kinds: Kind[] = []
  if (options.keyboard !== false) kinds.push('keyboard')
  if (options.gamepad !== false) kinds.push('gamepad')
  if (options.sensor) kinds.push('sensor')
  if (options.pointer) kinds.push('pointer')
  let closed = false
  const cleanup: (() => void)[] = []
  function listen<T extends Event>(name: string, cb: (ev: T) => void) {
    target.addEventListener(name, cb as (event: Event) => void, { capture: true })
    cleanup.push(() => target.removeEventListener(name, cb as (event: Event) => void, { capture: true }))
  }
  const sources = new Map<string, ReturnType<typeof adapter>>()
  const epochs = new Map<string, number>()
  function open(name: string) {
    let stream = sources.get(name)
    if (!stream) {
      const epoch = epochs.get(name) ?? sourceEpoch
      stream = adapter({
        catalog,
        sourceId: name,
        sourceEpoch: epoch,
        emit: options.emit,
        disconnect: options.disconnect,
      })
      sources.set(name, stream)
      epochs.set(name, epoch + 1)
    }
    return stream
  }
  function drop(name: string, atUs: number) {
    const stream = sources.get(name)
    sources.delete(name)
    stream?.close(atUs)
  }

  const held = new Map<string, string>()
  let composing = false
  function key(e: Keyboard) {
    const down = e.type === 'keydown',
      name = logical ? 'logical.' + (down ? 'Down' : 'Up') : 'keyboard.' + e.code
    if (!Object.hasOwn(catalog, name)) return
    const owner = held.get(e.code)
    const safe = !editing(e) && !composing && !e.isComposing && e.keyCode !== 229
    const allowed = (safe || (!down && !!owner)) && filter?.(e, name) !== false
    if (down) {
      if (!allowed || (!owner && e.repeat)) return
      if (!owner) held.set(e.code, e.key || e.code)
    } else {
      if (!owner) return
      held.delete(e.code)
    }
    open(sourceId).submit(name, logical ? (owner ?? e.key) : down, clock(e), e.repeat)
  }

  const pads = new Map<number, { id: string; previous: Map<string, unknown>; wait: Set<string> }>()
  function removePad(index: number, atUs: number) {
    pads.delete(index)
    drop('gamepad' + index, atUs)
  }
  function poll(atUs = clock(), devices?: ArrayLike<Pad | null>) {
    if (closed || !kinds.includes('gamepad')) return
    const nav = (globalThis as { navigator?: { getGamepads?: () => ArrayLike<Pad | null> } }).navigator
    const list = devices ?? nav?.getGamepads?.() ?? []
    const found = new Set<number>()
    for (const pad of Array.from(list)) {
      if (!pad?.connected || pad.mapping !== 'standard' || found.has(pad.index)) continue
      found.add(pad.index)
      const index = pad.index
      if (pads.has(index) && pads.get(index)!.id !== pad.id) removePad(index, atUs)
      const stream = open('gamepad' + index)
      const state = pads.get(index) ?? {
        id: pad.id,
        previous: new Map<string, unknown>(),
        wait: new Set<string>(),
      }
      pads.set(index, state)
      function update(name: string, value: unknown) {
        const channel = 'gamepad.' + name,
          def = catalog[channel]
        const first = !state.previous.has(channel)
        const before = state.previous.get(channel)
        if (
          before === value ||
          (Array.isArray(before) && Array.isArray(value) && before.every((n, i) => n === value[i]))
        )
          return
        state.previous.set(channel, value)
        if (first && !neutral(def, value)) state.wait.add(channel)
        if (state.wait.has(channel)) {
          if (neutral(def, value)) state.wait.delete(channel)
          return
        }
        if (!first) stream.submit(channel, value, atUs)
      }
      buttons.forEach((name, i) => {
        if (pad.buttons[i]) update(name, pad.buttons[i].pressed)
      })
      if (pad.buttons[6]) update('LeftPressure', pad.buttons[6].value)
      if (pad.buttons[7]) update('RightPressure', pad.buttons[7].value)
      if (pad.axes.length >= 2) update('LeftStick', [pad.axes[0], -pad.axes[1]])
      if (pad.axes.length >= 4) update('RightStick', [pad.axes[2], -pad.axes[3]])
    }
    for (const index of pads.keys()) if (!found.has(index)) removePad(index, atUs)
  }

  const points = new Map<number, { id: string; epoch: number; kind: 'touch' | 'pen' | 'mouse' }>()
  function pointer(e: Pointer) {
    const kind = e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse'
    const id = kind === 'mouse' ? 'mouse' : kind + e.pointerId
    const prefix = kind === 'touch' ? 'touch' : kind === 'pen' ? 'pointer' : 'mouse'
    const down = e.type === 'pointerdown',
      up = e.type === 'pointerup'
    const canceled = e.type === 'pointercancel' || e.type === 'lostpointercapture'
    const atUs = clock(e)
    if (!down && !points.has(e.pointerId) && (kind !== 'mouse' || up || canceled)) return
    if (!points.has(e.pointerId) && filter?.(e, prefix + '.Position') === false) return
    if (down) points.set(e.pointerId, { id, epoch: epochs.get(id) ?? sourceEpoch, kind })
    const current = points.get(e.pointerId)
    const stream = open(id)
    const send = (phase: Contact['phase'], p: Pointer, t: number) => {
      const position = [p.clientX, -p.clientY] as const
      if (current) contact?.({ id: e.pointerId, epoch: current.epoch, kind, phase, position, atUs: t })
      if (phase === 'cancel') return
      stream.submit(prefix + '.Position', position, t)
      if (kind === 'mouse') {
        if (p.movementX || p.movementY) stream.submit('mouse.Delta', [p.movementX, -p.movementY], t)
      } else {
        stream.submit(prefix + '.Pressure', p.pressure, t)
        if (kind === 'pen') stream.submit('pointer.Tilt', [p.tiltX, p.tiltY], t)
      }
    }
    if (canceled) {
      send('cancel', e, atUs)
      points.delete(e.pointerId)
      drop(id, atUs)
      return
    }
    const samples = down || up ? [] : (e.getCoalescedEvents?.() ?? [])
    if (samples.length) for (const sample of samples) send('move', sample, clock(sample))
    else send(down ? 'start' : up ? 'end' : 'move', e, atUs)
    if (down || up) {
      if (kind === 'mouse') {
        if (mouseButtons[e.button]) stream.submit('mouse.' + mouseButtons[e.button], down, atUs)
      } else stream.submit(prefix + '.Contact', down, atUs)
      if (up) {
        points.delete(e.pointerId)
        if (kind !== 'mouse') sources.delete(id)
      }
    }
  }

  function motion(e: Motion) {
    const a = e.acceleration,
      r = e.rotationRate
    if (a && [a.x, a.y, a.z].every(Number.isFinite))
      open('sensor').submit('sensor.Acceleration', [a.x, a.y, a.z], clock(e))
    if (r && [r.alpha, r.beta, r.gamma].every(Number.isFinite))
      open('sensor').submit('sensor.AngularVelocity', [r.beta, r.gamma, r.alpha], clock(e))
    if (!a && !r) drop('sensor', clock(e))
  }
  function orientation(e: Orientation) {
    const value = [e.alpha, e.beta, e.gamma]
    if (value.every(Number.isFinite)) open('orientation').submit('sensor.Orientation', value, clock(e))
    else drop('orientation', clock(e))
  }

  function reset(atUs: number) {
    held.clear()
    composing = false
    pads.clear()
    for (const [id, point] of points)
      contact?.({ kind: point.kind, id, epoch: point.epoch, phase: 'cancel', position: [0, 0], atUs })
    points.clear()
    for (const name of [...sources.keys()]) drop(name, atUs)
  }
  try {
    for (const kind of kinds) cleanup.push(claim(target, kind))
    if (kinds.includes('keyboard')) {
      listen('keydown', key)
      listen('keyup', key)
      listen('compositionstart', () => {
        composing = true
      })
      listen('compositionend', () => {
        composing = false
      })
    }
    if (kinds.includes('gamepad'))
      listen<Event & { gamepad: Pad }>('gamepaddisconnected', (e) =>
        removePad(e.gamepad.index, clock(e)),
      )
    if (kinds.includes('pointer')) {
      for (const type of [
        'pointerdown',
        'pointermove',
        'pointerup',
        'pointercancel',
        'lostpointercapture',
      ])
        listen(type, pointer)
      listen<Wheel>('wheel', (e) => {
        if (filter?.(e, 'mouse.Wheel') === false) return
        const factor =
          e.deltaMode === 0
            ? 1
            : e.deltaMode === 1
              ? options.wheelPixels?.line
              : options.wheelPixels?.page
        if (factor) open('mouse').submit('mouse.Wheel', [e.deltaX * factor, e.deltaY * factor], clock(e))
      })
    }
    if (kinds.includes('sensor')) {
      listen('devicemotion', motion)
      listen('deviceorientation', orientation)
    }
    listen('blur', (e) => {
      if (e.target === target) reset(clock(e))
    })
  } catch (error) {
    for (const detach of cleanup.reverse()) detach()
    throw error
  }
  return {
    poll,
    close() {
      if (closed) return
      closed = true
      for (const detach of cleanup.reverse()) detach()
      reset(clock())
    },
  }
}
