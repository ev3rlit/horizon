/** @module Single submission point for game keys and native browser controls. */
import * as device from 'everlight-engine/device'

export type Route = 'delegate' | 'block' | 'map'
export type Keyboard = {
  /** One legacy screen may handle the event before the game. Detach it when the screen closes. */
  delegate: (handle: (key: KeyboardEvent) => boolean) => () => void
  close: () => void
}
export type KeyboardOptions = {
  target: Window
  emit: (sample: device.Sample) => void
  clock?: () => number
  sourceId?: string
  sourceEpoch?: number
  disconnect?: (sourceId: string, sourceEpoch: number, atUs: number) => void
  /** Only claim channels bound by the current plan. Native editing always has priority. */
  channels: readonly string[]
  route?: (event: KeyboardEvent, channel: string) => Route
}

/** Non-modal buttons take activation and navigation keys, leaving e.g. movement to the game. */
export function route(event: KeyboardEvent): Route {
  const nodes = event.composedPath()
  const button = nodes.some((n) => n instanceof HTMLButtonElement)
  if (button && ['Enter', 'NumpadEnter', 'Space'].includes(event.code)) {
    return nodes.some((n) => n instanceof HTMLElement && n.hasAttribute('data-everlight-confirm'))
      ? 'map'
      : 'delegate'
  }
  if (nodes.some((n) => n instanceof HTMLElement && n.hasAttribute('data-everlight-input'))) {
    if (event.code === 'Escape' || event.code === 'Tab' || event.code.startsWith('Arrow'))
      return 'delegate'
    if (nodes.some((n) => n instanceof HTMLElement && n.hasAttribute('data-everlight-modal')))
      return 'block'
  }
  return 'map'
}

/** Install before playing. A release belongs to its original route, even after a focus change. */
export function connect(options: KeyboardOptions): Keyboard {
  const channels = new Set(options.channels)
  const mapped = new Set<string>()
  let closed = false
  let delegate: ((key: KeyboardEvent) => boolean) | undefined
  const driver = device.browser({
    target: options.target,
    clock: options.clock,
    sourceId: options.sourceId,
    sourceEpoch: options.sourceEpoch,
    emit: options.emit,
    keyboard: true,
    pointer: false,
    gamepad: false,
    sensor: false,
    disconnect(id, epoch, atUs) {
      mapped.clear()
      options.disconnect?.(id, epoch, atUs)
    },
    filter(event, channel) {
      const key = event as KeyboardEvent
      if (key.type === 'keyup') {
        if (!mapped.delete(channel)) return false
        key.preventDefault()
        return true
      }
      if (key.type !== 'keydown' || key.defaultPrevented || key.isComposing || key.keyCode === 229)
        return false
      if (
        key
          .composedPath()
          .some(
            (n) =>
              n instanceof HTMLElement &&
              (n.isContentEditable || n.matches('input, textarea, select, [role=textbox]')),
          )
      )
        return false
      if (delegate?.(key)) return false
      if (!channels.has(channel)) return false
      const decision = options.route?.(key, channel) ?? route(key)
      if (decision === 'delegate') return false
      key.preventDefault()
      if (decision === 'block' || (key.repeat && !mapped.has(channel))) return false
      mapped.add(channel)
      return true
    },
  })
  return {
    delegate(handle) {
      if (closed || delegate) throw Error(closed ? 'ui.closed' : 'ui.occupied')
      delegate = handle
      return () => {
        if (delegate === handle) delegate = undefined
      }
    },
    close() {
      if (closed) return
      closed = true
      delegate = undefined
      driver.close()
      mapped.clear()
    },
  }
}
