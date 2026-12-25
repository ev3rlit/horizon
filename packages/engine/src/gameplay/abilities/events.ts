import {
  CommandBoundary as Dispatcher,
  CommandError,
  fail,
  integer,
  freeze,
  ensureSynchronous,
  type Result,
} from './contracts.js'
import { matches, tag } from './tags.js'
export {
  CommandBoundary as Dispatcher,
  type Diagnostics,
  type OperationDiagnostic,
} from './contracts.js'
interface Subscription<T> {
  active: boolean
  readonly tag: string
  readonly order: number
  readonly callback: (event: T) => void
  readonly close?: () => void
}
export class EventSource<T extends { readonly tag: string }> {
  #subscriptions: Subscription<T>[] = []
  #disposed = false
  #depth = 0
  constructor(
    private readonly dispatcher = new Dispatcher(),
    private readonly maxDepth = 32,
  ) {
    integer(maxDepth, 1)
  }
  get subscriptionCount() {
    return this.#subscriptions.length
  }
  subscribe(
    eventTag: string,
    callback: (event: T) => void,
    order = 0,
    onSourceDisposed?: () => void,
  ): Result<() => void> {
    return this.dispatcher.run(() => {
      if (this.#disposed) fail('SourceDisposed')
      tag(eventTag)
      integer(order, -Number.MAX_SAFE_INTEGER)
      if (typeof callback !== 'function') fail('InvalidCallback')
      const entry = {
        active: true,
        tag: eventTag,
        order,
        callback,
        close: onSourceDisposed,
      }
      this.#subscriptions.push(entry)
      return () => {
        entry.active = false
        this.#subscriptions = this.#subscriptions.filter((s) => s !== entry)
      }
    })
  }
  publish(event: T): Result<void> {
    return this.dispatcher.run(() => {
      if (this.#disposed) fail('SourceDisposed')
      tag(event.tag)
      if (this.#depth >= this.maxDepth) throw new CommandError('EventDepthExceeded', undefined, true)
      const captured = freeze(structuredClone(event))
      const recipients = this.#subscriptions
        .filter((s) => matches(event.tag, s.tag))
        .sort((a, b) => a.order - b.order)
      this.#depth++
      try {
        for (const s of recipients)
          if (s.active && !this.#disposed) this.dispatcher.observe(() => s.callback(captured))
      } finally {
        this.#depth--
      }
    })
  }
  dispose(): Result<void> {
    return this.dispatcher.run(() => {
      if (this.#disposed) return
      this.#disposed = true
      const subscriptions = this.#subscriptions
      this.#subscriptions = []
      for (const s of subscriptions) s.active = false
      for (const s of subscriptions)
        if (s.close) {
          try {
            ensureSynchronous(s.close())
          } catch (error) {
            this.dispatcher.report(error)
          }
        }
    })
  }
}
