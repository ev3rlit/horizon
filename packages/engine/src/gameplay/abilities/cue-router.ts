import { boundary, fail, finite, type Result } from './contracts.js'
import type { CueSignal } from './cues.js'
import type { AbilitySystem } from './runtime.js'
import { tag } from './tags.js'

export interface CuePlayback {
  update?(signal: CueSignal): void
  stop(): void
}
export interface CueRecipe {
  readonly channels: readonly ((signal: CueSignal, finished: () => void) => CuePlayback | void)[]
  readonly minInterval?: number
  readonly mergePerFrame?: boolean
}

/** Each binding owns the host playback created for one system lifetime. */
export function routeCues(
  owner: AbilitySystem,
  recipes: Readonly<Record<string, CueRecipe>>,
): Result<{ flush(): void; dispose(): void }> {
  return boundary(() => {
    for (const [key, recipe] of Object.entries(recipes)) {
      tag(key)
      if (finite(recipe.minInterval ?? 0) < 0) fail('InvalidCueInterval')
    }
    const playing = new Map<number, Set<CuePlayback>>()
    const last = new Map<string, number>()
    const pending = new Map<string, CueSignal>()
    let closed = false
    function releaseAll<T>(items: Iterable<T>, release: (item: T) => void) {
      const errors: unknown[] = []
      for (const item of items) {
        try {
          release(item)
        } catch (e) {
          errors.push(e)
        }
      }
      if (errors.length) throw new AggregateError(errors, 'CuePlaybackReleaseFailed')
    }
    function stop(id: number) {
      const group = playing.get(id)
      playing.delete(id)
      if (group) releaseAll(group, (handle) => handle.stop())
    }
    function play(signal: CueSignal, frame = false) {
      if (closed) return
      const id = signal.cueInstanceId
      if (signal.kind === 'Removed') {
        stop(id)
        return
      }
      if (signal.kind === 'Updated') {
        for (const handle of playing.get(id) ?? []) handle.update?.(signal)
        return
      }
      let key = signal.cueTag
      while (key && !Object.hasOwn(recipes, key)) {
        const dot = key.lastIndexOf('.')
        key = dot < 0 ? '' : key.slice(0, dot)
      }
      const recipe = recipes[key]
      if (!recipe) return
      if (signal.kind === 'Executed') {
        if (recipe.mergePerFrame && !frame) {
          pending.set(key, signal)
          return
        }
        if (owner.time - (last.get(key) ?? -Infinity) < (recipe.minInterval ?? 0)) return
        last.set(key, owner.time)
      }
      let group: Set<CuePlayback> | undefined
      for (const channel of recipe.channels) {
        if (closed) break
        let handle: CuePlayback | void,
          ended = false
        handle = channel(signal, () => {
          ended = true
          if (handle && group?.delete(handle) && !group.size) playing.delete(id)
        })
        if (handle && !ended) {
          if (closed) handle.stop()
          else {
            if (!group) group = new Set()
            if (!group.size) playing.set(id, group)
            group.add(handle)
          }
        }
      }
    }
    const sub = owner.cues.subscribeWithSnapshot((signal) => play(signal))
    if (sub.status !== 'Succeeded') fail(sub.failures[0]!.code)
    let detach = () => {}
    function dispose() {
      if (closed) return
      closed = true
      detach()
      sub.value!.unsubscribe()
      pending.clear()
      releaseAll([...playing.keys()], stop)
    }
    try {
      const observer = owner.observe((n) => {
        if (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') dispose()
      })
      if (observer.status !== 'Succeeded') fail(observer.failures[0]!.code)
      detach = observer.value
      for (const s of sub.value.snapshot) play(s)
      const ready = sub.value.resume()
      if (ready.status !== 'Succeeded') fail(ready.failures[0]!.code)
    } catch (error) {
      dispose()
      throw error
    }
    return {
      dispose,
      flush() {
        const signals = [...pending.values()]
        pending.clear()
        for (const s of signals) play(s, true)
      },
    }
  })
}
