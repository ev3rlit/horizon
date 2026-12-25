import { boundary, ensureSynchronous, fail, type Result } from './contracts.js'
import { AbilityTask } from './tasks.js'
import type { AbilitySystem, GameplayEvent } from './runtime.js'
import type { AttributeValue } from './attributes.js'

export type HostEvent =
  | { kind: 'Pressed' | 'Released' | 'Cancelled'; action: string }
  | { kind: 'FocusLost' }
  | { kind: 'Collision'; event: GameplayEvent }

export function bindHost(
  owner: AbilitySystem,
  subscribe: (receive: (event: HostEvent) => void) => () => void,
): Result<() => void> {
  return boundary(() => {
    const held = new Set<string>()
    let active = true
    const release = () => {
      const actions = [...held]
      held.clear()
      for (const action of actions) if (owner.status === 'Alive') owner.cancelInput(action)
    }
    let detach = () => {}
    const close = () => {
      if (!active) return
      active = false
      try {
        detach()
      } finally {
        watch.value?.()
        release()
      }
    }
    const watch = owner.observe((n) => {
      if (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') close()
    })
    if (watch.status !== 'Succeeded') fail(watch.failures[0]!.code)
    try {
      const stop = subscribe((event) => {
        if (!active) return
        if (event.kind === 'FocusLost') {
          release()
          return
        }
        if (event.kind === 'Collision') {
          owner.send(event.event)
          return
        }
        if (event.kind === 'Pressed') {
          held.add(event.action)
          const result = owner.pressInput(event.action)
          if (result.status !== 'Succeeded') held.delete(event.action)
        } else if (held.delete(event.action)) {
          if (event.kind === 'Released') owner.releaseInput(event.action)
          else owner.cancelInput(event.action)
        }
      })
      if (active) detach = stop
      else stop()
      return close
    } catch (e) {
      close()
      throw e
    }
  })
}

export function bindAttribute(
  owner: AbilitySystem,
  attribute: string,
  render: (value: AttributeValue) => void,
): Result<() => void> {
  return boundary(() => {
    const initial = owner.snapshot().attributes[attribute]
    if (!initial) fail('MissingAttribute', attribute)
    const watch = owner.observe((n) => {
      if (n.tag !== 'AttributeChanged') return
      const p = n.payload as { attribute: string; after?: AttributeValue }
      if (p.attribute === attribute && p.after) ensureSynchronous(render(p.after))
    })
    if (watch.status !== 'Succeeded') fail(watch.failures[0]!.code)
    try {
      ensureSynchronous(render(initial))
    } catch (e) {
      watch.value()
      throw e
    }
    return watch.value
  })
}

/** Host starts movement/animation and supplies the matching stop/unsubscribe operation. */
export class HostActionTask<T> extends AbilityTask<T> {
  #open?: (finish: (value: T) => void) => () => void
  constructor(open: (finish: (value: T) => void) => () => void) {
    super()
    this.#open = open
  }
  protected onStart() {
    const open = this.#open!
    this.#open = undefined
    this.cleanup(
      open((value) => {
        if (this.state === 'Running') this.complete(value)
      }),
    )
  }
}
