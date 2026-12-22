import { ensureSynchronous, checkedIncrement, fail, freeze, type Result } from './contracts.js'
import type { Dispatcher } from './events.js'
export interface CuePayload {
  readonly magnitude?: number
  readonly stacks?: number
  readonly combat?: import('./runtime.js').CombatContext
  readonly parameters?: Readonly<Record<string, unknown>>
}
export interface CueState extends CuePayload {
  readonly key: string
  readonly cueTag: string
  readonly effectId: number
  readonly sourceId: number | null
  readonly targetId: number
  readonly duration: number | null
  readonly remaining: number | null
}
export interface CueSignal extends CueState {
  readonly kind: 'Added' | 'WhileActive' | 'Updated' | 'Executed' | 'Removed'
  readonly cursor: number
  readonly cueInstanceId: number
  readonly reason?: string
}
interface Listener {
  active: boolean
  ready: boolean
  cursor: number
  pending: CueSignal[]
  callback: (signal: CueSignal) => void
}
/** State changes with commit; delivery remains in the owner's final notification phase. */
export class CueChannel {
  #cursor = 0
  #nextId = 0
  #active = new Map<string, CueSignal>()
  #listeners: Listener[] = []
  #closed = false
  constructor(
    private readonly dispatcher: Dispatcher,
    private readonly currentStates?: () => readonly CueState[],
  ) {}
  save() {
    return {
      cursor: this.#cursor,
      nextId: this.#nextId,
      active: [...this.#active.values()].map(({ key, cursor, cueInstanceId }) => ({
        key,
        cursor,
        cueInstanceId,
      })),
    }
  }
  restore(saved: ReturnType<CueChannel['save']>) {
    const states = this.currentStates?.() ?? []
    if (states.length !== saved.active.length || saved.nextId > saved.cursor) fail('InvalidCue')
    const instances = new Set<number>(),
      cursors = new Set<number>()
    this.#cursor = saved.cursor
    this.#nextId = saved.nextId
    for (const [index, state] of states.entries()) {
      const entry = saved.active[index]
      if (
        entry.key !== state.key ||
        this.#active.has(entry.key) ||
        entry.cursor > this.#cursor ||
        entry.cueInstanceId > this.#nextId ||
        entry.cueInstanceId > entry.cursor ||
        instances.has(entry.cueInstanceId) ||
        cursors.has(entry.cursor)
      )
        fail('InvalidCue')
      instances.add(entry.cueInstanceId)
      cursors.add(entry.cursor)
      this.#active.set(entry.key, freeze({ ...state, ...entry, kind: 'WhileActive' as const }))
    }
  }
  get listenerCount() {
    return this.#listeners.length
  }
  sync(
    states: readonly CueState[],
    reason: string | ReadonlyMap<number, string>,
    executions: readonly CueState[] = [],
  ): readonly CueSignal[] {
    const signals: CueSignal[] = []
    const keysInOrder = this.#active.keys()
    const sameOrder =
      states.length === this.#active.size &&
      states.every((state) => state.key === keysInOrder.next().value)
    let next = sameOrder ? undefined : new Map<string, CueSignal>()
    if (!sameOrder && this.#active.size) {
      const keys = new Set(states.map((s) => s.key))
      for (const [key, old] of this.#active)
        if (!keys.has(key))
          signals.push(
            freeze({
              ...old,
              kind: 'Removed',
              reason: typeof reason === 'string' ? reason : (reason.get(old.effectId) ?? 'Removed'),
              cursor: (this.#cursor = checkedIncrement(this.#cursor)),
            }),
          )
    }
    for (const state of states) {
      const prior = this.#active.get(state.key)
      if (prior) {
        const changed =
          prior.magnitude !== state.magnitude ||
          prior.stacks !== state.stacks ||
          prior.combat !== state.combat ||
          prior.parameters !== state.parameters
        // The periodic cursor can advance several times at the same owner time.
        // Keep the published state until a payload, identity or clock field changes.
        if (
          !changed &&
          prior.cueTag === state.cueTag &&
          prior.effectId === state.effectId &&
          prior.sourceId === state.sourceId &&
          prior.targetId === state.targetId &&
          prior.duration === state.duration &&
          prior.remaining === state.remaining
        ) {
          if (!sameOrder) next!.set(state.key, prior)
          continue
        }
        const current = changed
          ? freeze({
              ...prior,
              ...state,
              kind: 'Updated' as const,
              cursor: (this.#cursor = checkedIncrement(this.#cursor)),
            })
          : freeze({ ...prior, ...state })
        ;(next ??= new Map(this.#active)).set(state.key, current)
        if (changed) signals.push(current)
      } else {
        const added: CueSignal = freeze({
          ...state,
          kind: 'Added',
          cueInstanceId: (this.#nextId = checkedIncrement(this.#nextId)),
          cursor: (this.#cursor = checkedIncrement(this.#cursor)),
        })
        next!.set(state.key, added)
        signals.push(added)
      }
    }
    for (const state of executions)
      signals.push(
        freeze({
          ...state,
          kind: 'Executed',
          cueInstanceId: (this.#nextId = checkedIncrement(this.#nextId)),
          cursor: (this.#cursor = checkedIncrement(this.#cursor)),
        }),
      )
    if (next) this.#active = next
    return signals
  }
  deliver(signal: CueSignal) {
    for (const l of [...this.#listeners])
      if (l.active && signal.cursor > l.cursor) {
        l.cursor = signal.cursor
        if (!l.ready) l.pending.push(signal)
        else this.dispatcher.observe(() => l.callback(signal))
      }
  }
  subscribeWithSnapshot(callback: (signal: CueSignal) => void): Result<{
    snapshot: readonly CueSignal[]
    cursor: number
    resume(): Result<void>
    unsubscribe(): void
  }> {
    return this.dispatcher.run(() => {
      if (this.#closed) fail('SourceDisposed')
      if (typeof callback !== 'function') fail('InvalidCallback')
      const current = new Map(this.currentStates?.().map((s) => [s.key, s]))
      const l: Listener = {
        active: true,
        ready: false,
        cursor: this.#cursor,
        pending: [],
        callback,
      }
      this.#listeners.push(l)
      const snapshot = [...this.#active.values()].map((s) =>
        freeze({ ...s, ...current.get(s.key), kind: 'WhileActive' as const }),
      )
      return {
        snapshot,
        cursor: this.#cursor,
        resume: () =>
          this.dispatcher.run(() => {
            if (!l.active || l.ready) return
            l.ready = true
            const pending = l.pending
            l.pending = []
            for (const s of pending) if (l.active) this.dispatcher.observe(() => callback(s))
            if (this.#closed) l.active = false
          }),
        unsubscribe: () => {
          l.active = false
          l.pending = []
          this.#listeners = this.#listeners.filter((x) => x !== l)
        },
      }
    })
  }
  close(reason: string) {
    if (this.#closed) return
    this.#closed = true
    const signals = this.sync([], reason),
      listeners = this.#listeners
    this.#listeners = []
    for (const l of listeners)
      if (l.active) {
        for (const signal of signals)
          if (signal.cursor > l.cursor) {
            l.cursor = signal.cursor
            if (!l.ready) l.pending.push(signal)
            else {
              try {
                ensureSynchronous(l.callback(signal))
              } catch (error) {
                this.dispatcher.report(error)
              }
            }
          }
        if (l.ready) l.active = false
        // Paused clients own their buffered terminal signals until resume/unsubscribe.
      }
  }
}
