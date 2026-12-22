/** Host-independent navigation for one player/viewport. Host references never enter routes. */
export type Layer = { id: string; order: number; input: 'pass' | 'exclusive' | 'normal'; hold?: boolean }
export type Route = { id: string; layer: string; back?: 'consume' | 'close' }
export type Entry<R> = { key: number; route: R; focus?: string; scroll?: number }
export type History<R> = { next: number; pages: Entry<R>[]; windows: Entry<R>[] }
export function navigation<R extends Route>(layers: readonly Layer[]) {
  const byId = new Map(layers.map((l) => [l.id, l]))
  if (byId.size !== layers.length || new Set(layers.map((l) => l.order)).size !== layers.length)
    throw Error('ui.layers: duplicate id/order')
  function layer(r: R) {
    const l = byId.get(r.layer)
    if (!l) throw Error('ui.layer: ' + r.layer + ' at ' + r.id)
    return l
  }
  function top(s: History<R>) {
    return s.windows.at(-1) ?? s.pages.at(-1)!
  }
  function push(s: History<R>, route: R, mode: 'open' | 'push' | 'replace' | 'reset' = 'push') {
    const l = layer(route)
    if (mode === 'open' && s.windows.length && layer(top(s).route).order > l.order)
      throw Error('ui.order: ' + route.id)
    const entry = { key: s.next++, route: structuredClone(route) }
    if (mode === 'open') s.windows.push(entry)
    else {
      s.windows.length = 0
      if (mode === 'reset') s.pages.length = 0
      if (mode === 'replace') s.pages.pop()
      s.pages.push(entry)
    }
    return entry
  }
  function start(r: R) {
    const s: History<R> = { next: 1, pages: [], windows: [] }
    push(s, r)
    return s
  }
  function close(s: History<R>, key: number) {
    const index = s.windows.findIndex((w) => w.key === key)
    return index < 0 ? [] : s.windows.splice(index).reverse()
  }
  function back(s: History<R>) {
    if (top(s).route.back === 'consume') return true
    if (s.windows.length) return !!s.windows.pop()
    return s.pages.length > 1 && !!s.pages.pop()
  }
  function inspect(s: History<R>) {
    const visible = [s.pages.at(-1)!, ...s.windows]
    return {
      visible,
      input: visible.findLast((e) => layer(e.route).input !== 'pass'),
      held: visible.some((e) => layer(e.route).hold),
    }
  }
  return { start, top, push, close, back, inspect }
}

/** A quote is advisory. Consume only the matching presentation, before emitting the command. */
export function confirmOnce<T>(
  pending: { key: number; command: T } | undefined,
  key: number,
  consume: () => void,
  submit: (command: T) => boolean,
) {
  if (!pending || pending.key !== key) return false
  consume()
  return submit(pending.command)
}

/** Suppress late completions and detach listeners when a host is replaced. */
export function presentation<T>(initial: T) {
  let snapshot = initial,
    generation = 0
  const listeners = new Set<() => void>()
  return {
    read: () => snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    publish(next: T) {
      if (Object.is(snapshot, next)) return
      snapshot = next
      for (const fn of [...listeners]) if (listeners.has(fn)) fn()
    },
    guard(fn: () => void) {
      const owner = generation
      return () => {
        if (owner === generation) fn()
      }
    },
    invalidate() {
      generation++
    },
    dispose() {
      generation++
      listeners.clear()
    },
    get subscribers() {
      return listeners.size
    },
  }
}

export function projectMarker(
  [x, y, z, w]: readonly [number, number, number, number],
  viewport: { left: number; top: number; width: number; height: number },
) {
  if (
    ![x, y, z, w, viewport.left, viewport.top, viewport.width, viewport.height].every(Number.isFinite) ||
    w <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > w
  )
    return
  return {
    x: viewport.left + ((1 + x / w) * viewport.width) / 2,
    y: viewport.top + ((1 - y / w) * viewport.height) / 2,
  }
}
