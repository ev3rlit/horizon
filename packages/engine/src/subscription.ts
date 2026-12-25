// A host can keep the returned function after the source has closed.
// Invoking it from either side severs both references.
export function releaseOnce(release: (() => void) | undefined) {
  return () => {
    const current = release
    release = undefined
    current?.()
  }
}

/** Each receiver is called at most once per delivery. Unsubscribing during
 * delivery takes effect immediately. Resubscribing starts next delivery. */
export function receivers<Args extends unknown[]>() {
  type Listener = (...args: Args) => void
  const listeners = new Map<Listener, () => void>()
  return {
    get size() {
      return listeners.size
    },
    subscribe(listener: Listener) {
      const known = listeners.get(listener)
      if (known) return known
      const stop = releaseOnce(() => listeners.delete(listener))
      listeners.set(listener, stop)
      return stop
    },
    deliver(...args: Args) {
      if (!listeners.size) return
      let first: { error: unknown } | undefined
      for (const [listener, token] of [...listeners]) {
        if (listeners.get(listener) !== token) continue
        try {
          listener(...args)
        } catch (error) {
          first ??= { error }
        }
      }
      if (first) throw first.error
    },
    clear() {
      for (const stop of listeners.values()) stop()
    },
  }
}
