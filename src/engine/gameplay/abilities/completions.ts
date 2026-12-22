import { checkedIncrement, fail, freeze, type Result } from './contracts.js'
import { Dispatcher } from './events.js'
import type { Scope } from './tasks.js'
interface Completion {
  readonly sequence: number
  scope?: Scope
  deliver: () => void
  release: () => void
  active: boolean
}
export interface CompletionTicket {
  readonly accepted: boolean
  readonly sequence: number
  cancel(): void
}
/** Host ingress never executes gameplay. Explicit drain delivers its initial FIFO snapshot. */
export class CompletionQueue {
  #sequence = 0
  #pending: Completion[] = []
  #live = new Set<Completion>()
  #seen = new Set<string>()
  #closed = false
  #draining = false
  constructor(private readonly dispatcher = new Dispatcher()) {}
  save() {
    if (this.pendingCount || this.#draining) fail('ExternalCompletionPending')
    return { sequence: this.#sequence, seen: [...this.#seen] }
  }
  restore(state: { sequence: number; seen: string[] }) {
    if (state.sequence !== state.seen.length || new Set(state.seen).size !== state.seen.length)
      fail('InvalidCompletion')
    this.#sequence = state.sequence
    this.#seen = new Set(state.seen)
  }
  get pendingCount() {
    return this.#live.size
  }
  enqueue<T>(id: string, scope: Scope, value: T, handler: (value: T) => void): Result<CompletionTicket> {
    return this.dispatcher.run(() => {
      if (typeof id !== 'string' || !id.length) fail('InvalidCompletionId')
      if (this.#closed || scope.closed || this.#seen.has(id))
        return { accepted: false, sequence: 0, cancel: () => {} }
      if (typeof handler !== 'function') fail('InvalidCallback')
      const captured = freeze(structuredClone(value))
      const entry: Completion = {
        sequence: (this.#sequence = checkedIncrement(this.#sequence)),
        scope,
        active: true,
        deliver: () => handler(captured),
        release: () => {},
      }
      const cancel = () => {
        entry.active = false
        entry.release()
        this.#pending = this.#pending.filter((c) => c !== entry)
      }
      const owned = scope.own(cancel)
      if (owned.status !== 'Succeeded') fail(owned.failures[0]!.code)
      entry.release = () => {
        owned.value.complete()
        this.#live.delete(entry)
        entry.scope = undefined
        entry.deliver = () => {}
      }
      this.#seen.add(id)
      this.#pending.push(entry)
      this.#live.add(entry)
      return { accepted: true, sequence: entry.sequence, cancel }
    })
  }
  drain(): Result<void> {
    return this.dispatcher.run(() => {
      if (this.#closed) return
      if (this.#draining) fail('ReentrantDrain')
      this.#draining = true
      const pending = this.#pending
      this.#pending = []
      try {
        for (const c of pending) {
          const deliver = c.deliver,
            eligible = !this.#closed && c.active && c.scope && !c.scope.closed
          c.active = false
          c.release()
          if (eligible) this.dispatcher.observe(deliver)
        }
      } finally {
        this.#draining = false
      }
    })
  }
  close(): Result<void> {
    return this.dispatcher.run(() => {
      this.#closed = true
      for (const c of [...this.#live]) {
        c.active = false
        c.release()
      }
      this.#pending = []
      this.#seen.clear()
    })
  }
}
