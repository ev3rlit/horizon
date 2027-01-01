/** Atomic multi-view publication for live editing and asynchronous submissions. */
import type { virtualField } from '../engine'
import { canonical, freeze } from '../ir/data'
import type { BandObservation } from './band'
import type { compileFieldScene, FieldFrame, RadiometricUnit } from './field-program'
import { fieldTransport } from './field-transport'
import { bandExecution, type BandRequest } from './execution'
import type { TransportOptions } from './transport'

type Program = ReturnType<typeof compileFieldScene>
type Direct = ReturnType<FieldFrame['evaluate']>
export type FieldView = Readonly<
  { id: string; query: BandObservation } & (
    | { mode: 'direct'; budget?: { unit: RadiometricUnit; max: number } }
    | { mode: 'transport'; optics: TransportOptions }
    | { mode: 'planned'; request: BandRequest }
  )
>
type Plan = ReturnType<typeof bandExecution>
type Planned = Extract<ReturnType<Plan['run']>, { status: 'ready' }>
type Result =
  | Direct
  | (Planned['answer'] & Pick<Planned, 'decision' | 'rejected'>)
  | ReturnType<ReturnType<typeof fieldTransport>['evaluate']>

/** One stream per world. The caller owns the observation and device. A newer
 * submission invalidates incomplete work even if its device finishes later. */
export function fieldStream(initial: Program, cacheEntries = 32) {
  if (!Number.isSafeInteger(cacheEntries) || cacheEntries < 0) throw RangeError('Invalid cache capacity')
  let program = initial
  let current: FieldFrame | undefined
  let sequence = 0,
    closed = false,
    hits = 0,
    misses = 0,
    evictions = 0
  const cache = new Map<string, Direct | Plan>()
  function remember(key: string, entry: Direct | Plan) {
    if (!cacheEntries) return
    cache.delete(key)
    cache.set(key, entry)
    if (cache.size > cacheEntries) {
      cache.delete(cache.keys().next().value!)
      evictions++
    }
  }
  function active() {
    if (closed || !current) throw RangeError('No active field')
    current.guard()
    return current
  }
  function advance(binding: virtualField.FieldBinding, next = program) {
    if (closed) throw RangeError('Closed stream')
    const prev = current?.version,
      read = binding.observation
    if (
      prev &&
      (read.scope !== prev.scope ||
        read.source !== prev.source ||
        read.generation !== prev.generation ||
        read.producerClock !== prev.clock ||
        read.frameOfReference !== prev.frame ||
        read.originRevision < prev.origin ||
        read.at < prev.at ||
        read.revision < prev.revision ||
        (read.at === prev.at && read.revision === prev.revision))
    )
      throw RangeError('Incompatible or stale world')
    const before = current
    const candidate = next.open(binding)
    if (closed || current !== before) {
      candidate.release()
      throw RangeError('Superseded field edit')
    }
    current?.release()
    current = candidate
    program = next
    cache.clear()
    sequence++
    return candidate.version
  }
  function submit(views: readonly FieldView[]) {
    if (
      !views.length ||
      views.some((v) => !v.id.trim()) ||
      new Set(views.map((v) => v.id)).size !== views.length
    )
      throw RangeError('Invalid field views')
    const frame = active()
    let solver: ReturnType<typeof fieldTransport> | undefined
    const result: Record<string, Result> = Object.create(null)
    for (const view of views) {
      if (view.mode === 'transport') {
        solver ??= fieldTransport(frame)
        result[view.id] = solver.evaluate(view.query, view.optics)
      } else if (view.mode === 'direct') {
        // View IDs may differ while the quantity and the entire angular footprint match.
        const key = canonical(['direct', view.query, view.budget ?? null])
        const entry = cache.get(key)
        if (entry && 'run' in entry) throw RangeError('Incompatible cached view')
        if (entry) hits++
        else misses++
        const answer = entry ?? frame.evaluate(view.query, view.budget)
        remember(key, answer)
        result[view.id] = answer
      } else if (view.mode === 'planned') {
        // Reuse the directional response, never the choice: deadlines and
        // quality may differ even for identical support in the same frame.
        const key = canonical(['planned', view.query])
        const entry = cache.get(key)
        if (entry && !('run' in entry)) throw RangeError('Incompatible cached plan')
        const plan = entry ?? bandExecution(frame, view.query)
        const selected = plan.run(view.request)
        if (selected.status !== 'ready') throw RangeError('Unresolved field view ' + view.id)
        if (selected.selected === 'cache') hits++
        else misses++
        remember(key, plan)
        result[view.id] = {
          ...selected.answer,
          decision: selected.decision,
          rejected: selected.rejected,
        }
      } else throw RangeError('Unsupported view mode')
    }
    frame.guard()
    const ticket = ++sequence
    let completed = false
    function publish() {
      if (completed || ticket !== sequence || active() !== frame) throw RangeError('Expired publication')
      completed = true
      return freeze({ version: frame.version, views: result })
    }
    return Object.freeze({ ticket, version: frame.version, publish })
  }
  function close() {
    closed = true
    sequence++
    cache.clear()
    current?.release()
    current = undefined
  }
  return Object.freeze({
    advance,
    submit,
    close,
    inspect: () => ({ hits, misses, evictions, entries: cache.size, sequence }),
  })
}
