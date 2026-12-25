import {
  boundary,
  synchronous,
  ensureSynchronous,
  fail,
  failure,
  finite,
  type Failure,
  type Result,
} from './contracts.js'
import { EventSource } from './events.js'
import { tag } from './tags.js'
import type { AttributeSnapshot } from './attributes.js'
export interface OwnedResource {
  complete(): void
  dispose(): void
  transferTo(scope: Scope): Result<void>
}
class ScopeCleanupError extends Error {
  constructor(readonly failures: readonly Failure[]) {
    super('ScopeCleanupFailed')
  }
}
export class Scope {
  #parent?: Scope
  #parentBinding?: OwnedResource
  createChild(): Result<Scope> {
    return boundary(() => {
      const child = new Scope()
      const result = child.transferTo(this)
      if (result.status !== 'Succeeded') fail(result.failures[0]!.code)
      return child
    })
  }
  transferTo(parent: Scope): Result<void> {
    return boundary(() => {
      if (this.#closed || parent.#closed) fail('ScopeClosed')
      for (let cursor: Scope | undefined = parent; cursor; cursor = cursor.#parent)
        if (cursor === this) fail('ScopeCycle')
      if (this.#parent === parent) return
      const next = parent.own(() => {
        const errors = this.close()
        if (errors.length) throw new ScopeCleanupError(errors)
      })
      if (next.status !== 'Succeeded') fail(next.failures[0]!.code)
      this.#parentBinding?.complete()
      this.#parent = parent
      this.#parentBinding = next.value
    })
  }
  #resources = new Set<() => void>()
  #closed = false
  get size() {
    return this.#resources.size
  }
  get closed() {
    return this.#closed
  }
  own(cleanup: () => void): Result<OwnedResource> {
    return boundary(() => {
      if (this.#closed) fail('ScopeClosed')
      if (typeof cleanup !== 'function') fail('InvalidCallback')
      let owner: Scope | undefined = this,
        active = true,
        action: (() => void) | undefined = synchronous(cleanup)
      const complete = () => {
        active = false
        if (owner) owner.#resources.delete(release)
        owner = undefined
        action = undefined
      }
      const release = () => {
        if (!active) return
        const callback = action
        complete()
        callback?.()
      }
      owner.#resources.add(release)
      return {
        complete,
        dispose: release,
        transferTo: (next: Scope) =>
          boundary(() => {
            if (!active) fail('ResourceClosed')
            if (next.#closed) fail('ScopeClosed')
            next.#resources.add(release)
            if (owner && next !== owner) owner.#resources.delete(release)
            owner = next
          }),
      }
    })
  }
  close(): readonly Failure[] {
    if (this.#closed) return []
    this.#closed = true
    this.#parentBinding?.complete()
    this.#parentBinding = undefined
    this.#parent = undefined
    const callbacks = [...this.#resources].reverse()
    this.#resources.clear()
    const errors: Failure[] = []
    for (const cb of callbacks)
      try {
        cb()
      } catch (e) {
        if (e instanceof ScopeCleanupError) errors.push(...e.failures)
        else errors.push(failure(e))
      }
    return errors
  }
}
export type TaskState = 'Created' | 'Running' | 'Completed' | 'Cancelled' | 'Failed'
export abstract class AbilityTask<T = unknown> {
  #state: TaskState = 'Created'
  #result?: T
  #owner?: OwnedResource
  #cleanup: (() => void)[] = []
  #listeners = new Set<(task: AbilityTask<T>) => void>()
  #errors: Failure[] = []
  #report?: (failure: Failure) => void
  get state() {
    return this.#state
  }
  get result() {
    return this.#result
  }
  get errors(): readonly Failure[] {
    return [...this.#errors]
  }
  onTerminal(callback: (task: AbilityTask<T>) => void): () => void {
    if (this.#state !== 'Created' && this.#state !== 'Running') {
      ensureSynchronous(callback(this))
      return () => {}
    }
    this.#listeners.add(callback)
    return () => this.#listeners.delete(callback)
  }
  start(scope: Scope, report?: (failure: Failure) => void): Result<void> {
    return boundary(() => {
      if (this.#state !== 'Created') fail('InvalidTaskState')
      const owned = scope.own(() => this.cancel())
      if (owned.status !== 'Succeeded') fail(owned.failures[0]!.code)
      this.#owner = owned.value
      this.#report = report
      this.#state = 'Running'
      try {
        ensureSynchronous(this.onStart(scope))
      } catch (error) {
        this.#errors.push(failure(error))
        this.finish('Failed')
        throw error
      }
    })
  }
  transferTo(scope: Scope): Result<void> {
    return this.#owner?.transferTo(scope) ?? boundary(() => fail('InvalidTaskState'))
  }
  cancel() {
    if (this.#state === 'Created' || this.#state === 'Running') this.finish('Cancelled')
  }
  protected abstract onStart(scope: Scope): void
  protected cleanup(action: () => void) {
    if (this.#state === 'Running') this.#cleanup.push(action)
    else ensureSynchronous(action()) // subscription completed synchronously before its token was returned
  }
  protected complete(result?: T, received?: () => void) {
    if (this.#state !== 'Running') return
    this.#result = result
    this.finish('Completed', received)
  }
  protected rememberResult(result: T) {
    this.#result = result
  }
  protected failed(error: unknown) {
    this.#errors.push(failure(error))
    this.finish('Failed')
  }
  protected finish(state: TaskState, received?: () => void) {
    if (this.#state !== 'Created' && this.#state !== 'Running') return
    this.#state = state
    const cleanup = this.#cleanup.reverse()
    this.#cleanup = []
    this.#owner?.complete()
    this.#owner = undefined
    for (const action of cleanup)
      try {
        ensureSynchronous(action())
      } catch (error) {
        this.#errors.push(failure(error))
      }
    let notificationError: unknown,
      notificationFailed = false
    try {
      ensureSynchronous(received?.())
    } catch (error) {
      notificationError = error
      notificationFailed = true
    }
    const listeners = [...this.#listeners]
    this.#listeners.clear()
    for (const listener of listeners)
      try {
        ensureSynchronous(listener(this))
      } catch (error) {
        this.#errors.push(failure(error))
      }
    const report = this.#report
    this.#report = undefined
    for (const error of [...this.#errors]) {
      try {
        report?.(error)
      } catch (e) {
        this.#errors.push(failure(e))
      }
    }
    if (notificationFailed) throw notificationError
  }
}
export class WaitEventTask<T extends { readonly tag: string }> extends AbilityTask<T> {
  #source?: EventSource<T>
  #received?: (event: T) => void
  constructor(
    source: EventSource<T>,
    private readonly eventTag: string,
    received: (event: T) => void = () => {},
    private readonly repeat = false,
    private readonly order = 0,
  ) {
    super()
    this.#source = source
    this.#received = received
  }
  protected onStart() {
    const source = this.#source!
    this.cleanup(() => {
      this.#source = undefined
      this.#received = undefined
    })
    const subscription = source.subscribe(
      this.eventTag,
      (e) => {
        if (this.state !== 'Running') return
        const received = this.#received
        this.rememberResult(e)
        if (!this.repeat) this.complete(e, () => received?.(e))
        else received?.(e)
      },
      this.order,
      () => this.cancel(),
    )
    if (subscription.status !== 'Succeeded') {
      const reason = subscription.failures[0]!
      if (reason.code === 'SourceDisposed') {
        this.cancel()
        return
      }
      fail(reason.code, reason.path)
    }
    this.cleanup(subscription.value)
  }
}
export class WaitNoticeTask extends AbilityTask<import('./runtime.js').Notice> {
  #source?: import('./runtime.js').AbilitySystem
  #matches?: (notice: import('./runtime.js').Notice) => boolean
  constructor(
    source: import('./runtime.js').AbilitySystem,
    private readonly notice: string,
    matches: (notice: import('./runtime.js').Notice) => boolean = () => true,
  ) {
    super()
    this.#source = source
    this.#matches = synchronous(matches)
  }
  protected onStart() {
    const source = this.#source!
    this.cleanup(() => {
      this.#source = undefined
      this.#matches = undefined
    })
    if (source.status !== 'Alive') {
      this.cancel()
      return
    }
    const sub = source.observe((n) => {
      if (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') {
        this.cancel()
        return
      }
      if (n.tag !== this.notice) return
      try {
        if (this.#matches?.(n)) this.complete(n)
      } catch (error) {
        this.failed(error)
      }
    })
    if (sub.status !== 'Succeeded') fail(sub.failures[0]!.code)
    this.cleanup(sub.value)
  }
}
export class WaitEffectEndTask extends AbilityTask<string> {
  #source?: import('./runtime.js').AbilitySystem
  constructor(
    source: import('./runtime.js').AbilitySystem,
    private readonly handle: import('./contracts.js').Handle<'Effect'>,
  ) {
    super()
    this.#source = source
  }
  protected onStart() {
    const source = this.#source!
    this.cleanup(() => {
      this.#source = undefined
    })
    if (source.status !== 'Alive') {
      this.cancel()
      return
    }
    const result = source.findEffects({ id: this.handle })
    if (result.status !== 'Succeeded' || !result.value.length) fail('InactiveEffect')
    const listener = source.observe((n) => {
      if (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') this.cancel()
      if (n.tag !== 'EffectRemoved') return
      const p = n.payload as {
        effectHandle: import('./contracts.js').Handle<'Effect'>
        reason: string
      }
      if (p.effectHandle === this.handle) this.complete(p.reason)
    })
    if (listener.status !== 'Succeeded') fail(listener.failures[0]!.code)
    this.cleanup(listener.value)
  }
}
export interface TimeSource {
  readonly time: number
  readonly status?: string
  scheduleTask(delay: number, callback: () => void, onSourceDisposed?: () => void): Result<() => void>
}
export class WaitDelayTask extends AbilityTask<void> {
  #clock?: TimeSource
  constructor(
    clock: TimeSource,
    private readonly delay: number,
  ) {
    super()
    this.#clock = clock
  }
  protected onStart() {
    const clock = this.#clock!
    this.cleanup(() => {
      this.#clock = undefined
    })
    if (clock.status !== undefined && clock.status !== 'Alive') {
      this.cancel()
      return
    }
    if (finite(this.delay) < 0) fail('NegativeTime')
    if (this.delay === 0) {
      this.complete()
      return
    }
    const r = clock.scheduleTask(
      this.delay,
      () => this.complete(),
      () => this.cancel(),
    )
    if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
    this.cleanup(r.value)
  }
}
export interface WatchSource {
  snapshot(): {
    readonly tags: Readonly<Record<string, number>>
    readonly attributes: AttributeSnapshot
    readonly status: string
    readonly executing?: boolean
  }
  observe(callback: () => void): Result<() => void>
}
class ConditionTask<T> extends AbilityTask<T> {
  #read?: () => T
  #matches?: (value: T) => boolean
  #source?: WatchSource
  constructor(source: WatchSource, read: () => T, matches: (value: T) => boolean) {
    super()
    this.#source = source
    this.#read = read
    this.#matches = matches
  }
  protected onStart() {
    const source = this.#source!
    this.cleanup(() => {
      this.#source = undefined
      this.#read = undefined
      this.#matches = undefined
    })
    if (source.snapshot().status !== 'Alive' || source.snapshot().executing === false) {
      this.cancel()
      return
    }
    const inspect = () => {
      if (this.state !== 'Running') return
      if (source.snapshot().status !== 'Alive' || source.snapshot().executing === false) {
        this.cancel()
        return
      }
      const value = this.#read!()
      if (this.#matches!(value)) this.complete(value)
    }
    this.cleanup(() => {
      this.#read = undefined
      this.#matches = undefined
    })
    const r = source.observe(() => {
      try {
        inspect()
      } catch (error) {
        this.failed(error)
      }
    })
    if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
    this.cleanup(r.value)
    inspect()
  }
}
export class WaitTagTask extends ConditionTask<number> {
  constructor(source: WatchSource, value: string, present = true) {
    tag(value)
    super(
      source,
      () => source.snapshot().tags[value] ?? 0,
      (count) => (present ? count > 0 : count === 0),
    )
  }
}
export class WaitAttributeTask extends ConditionTask<number> {
  constructor(
    source: WatchSource,
    attribute: string,
    comparison: 'AtOrBelow' | 'AtOrAbove',
    threshold: number,
  ) {
    tag(attribute)
    finite(threshold)
    if (!['AtOrBelow', 'AtOrAbove'].includes(comparison)) fail('InvalidComparison')
    super(
      source,
      () => {
        const a = source.snapshot().attributes[attribute]
        if (!a) fail('MissingAttribute', attribute)
        return a.current
      },
      (n) => (comparison === 'AtOrBelow' ? n <= threshold : n >= threshold),
    )
  }
}
export class WaitInputTask extends WaitEventTask<{ readonly tag: string }> {
  constructor(
    source: EventSource<{ readonly tag: string }>,
    inputTag: string,
    transition: 'Started' | 'Released' | 'Cancelled',
  ) {
    tag(inputTag)
    if (!['Started', 'Released', 'Cancelled'].includes(transition)) fail('InvalidInputTransition')
    super(source, `Input.${transition}.${inputTag}`)
  }
}
export interface TaskLike {
  readonly state: TaskState
  readonly result: unknown
  start(scope: Scope): Result<void>
  cancel(): void
  onTerminal(callback: () => void): () => void
}
export class TaskGroup extends AbilityTask<readonly unknown[]> {
  #children: readonly TaskLike[]
  #childScope = new Scope()
  constructor(
    private readonly mode: 'All' | 'Any',
    children: readonly TaskLike[],
  ) {
    super()
    this.#children = [...children]
  }
  protected onStart() {
    if (this.mode === 'Any' && !this.#children.length) fail('EmptyAnyTask')
    if (
      new Set(this.#children).size !== this.#children.length ||
      this.#children.some((c) => c.state !== 'Created')
    )
      fail('InvalidChildTask')
    const children = this.#children
    this.cleanup(() => {
      this.#children = []
      this.#childScope.close()
      for (const child of children) child.cancel()
    })
    for (const child of children)
      this.cleanup(
        child.onTerminal(() => {
          const t = child
          if (this.state !== 'Running') return
          if (t.state === 'Failed') this.finish('Failed')
          else if (t.state === 'Cancelled') this.cancel()
          else if (this.mode === 'Any') this.complete([t.result])
          else if (children.every((c) => c.state === 'Completed'))
            this.complete(children.map((c) => c.result))
        }),
      )
    if (!children.length) {
      this.complete([])
      return
    }
    for (const child of children) {
      if (this.state !== 'Running') break
      const r = child.start(this.#childScope)
      if (r.status !== 'Succeeded' && this.state === 'Running') this.finish('Failed')
    }
  }
}
export class AllTask extends TaskGroup {
  constructor(children: readonly TaskLike[]) {
    super('All', children)
  }
}
export class AnyTask extends TaskGroup {
  constructor(children: readonly TaskLike[]) {
    super('Any', children)
  }
}
