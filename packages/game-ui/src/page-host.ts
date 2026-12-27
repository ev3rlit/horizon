import type { navigation, Entry, Route, History } from 'everlight-engine/ui'
import type { UIFrame } from './frame.js'

type Navigation<R extends Route> = ReturnType<typeof navigation<R>>
export type PageSource = { read(): UIFrame; subscribe(notify: () => void): () => void }
export type PageHost<R extends Route> = {
  source(entry: Readonly<Entry<R>>): PageSource
  /** Accept a change to local time policy before committing a transition. */
  hold?(paused: boolean): boolean
  paint(
    pages: readonly { entry: Readonly<Entry<R>>; frame: UIFrame }[],
    inputKey: number | undefined,
  ): void
}
type LivePage = { frame: UIFrame; stop(): void }

/** A private subscription lifetime for one viewport. Route history contains data only.
 * Prepare new providers before deactivating the last visible pages. Notifications from
 * retired subscriptions are ignored even when back() restores their old route keys. */
export function connectPages<R extends Route>(nav: Navigation<R>, first: R, host: PageHost<R>) {
  let history = nav.start(first),
    active = new Map<number, LivePage>(),
    held = false,
    ended = false
  function paint() {
    const { visible, input } = nav.inspect(history)
    host.paint(
      visible.map((entry) => ({ entry: structuredClone(entry), frame: active.get(entry.key)!.frame })),
      input?.key,
    )
  }
  function apply(next: History<R>) {
    if (ended) return false
    const { visible, held: pause } = nav.inspect(next)
    const prepared = new Map<number, LivePage>()
    let ready = false
    try {
      for (const entry of visible) {
        const key = entry.key
        const old = active.get(key)
        if (old) {
          prepared.set(key, old)
          continue
        }
        const source = host.source(structuredClone(entry))
        const refresh = () => {
          if (ended || active.get(key) !== page) return
          page.frame = source.read()
          paint()
        }
        const page: LivePage = { frame: source.read(), stop: () => {} }
        prepared.set(key, page)
        page.stop = source.subscribe(refresh)
      }
      if (pause !== held && host.hold && !host.hold(pause)) return false
      ready = true
    } finally {
      if (!ready) for (const [key, page] of prepared) if (!active.has(key)) page.stop()
    }
    const previous = active
    active = prepared
    history = next
    held = pause
    for (const [key, page] of previous) if (!active.has(key)) page.stop()
    paint()
    return true
  }
  if (!apply(history)) throw Error('ui.hold: initial page rejected')
  return {
    push(route: R, mode?: Parameters<Navigation<R>['push']>[2]) {
      const next = structuredClone(history)
      nav.push(next, route, mode)
      return apply(next)
    },
    back() {
      const next = structuredClone(history)
      return nav.back(next) && apply(next)
    },
    checkpoint(focus: string | undefined, scroll: number) {
      if (!ended) Object.assign(nav.top(history), { focus, scroll })
    },
    inspect: () => structuredClone(nav.inspect(history)),
    dispose() {
      if (ended) return true
      if (held && host.hold && !host.hold(false)) return false
      ended = true
      for (const page of active.values()) page.stop()
      active.clear()
      return true
    },
  }
}
