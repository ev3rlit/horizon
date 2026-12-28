import type { TimingObservation } from './types'
import { unionLength } from './shared/timing'

type DeviceKey = Readonly<{ run: string; session: string; generation: number }>
export type TimingRequest = Readonly<{ display: string; displayGeneration: number; seq: number }>
type Missing =
  NonNullable<TimingObservation['missing']> | 'expired' | 'identity' | 'multiple' | 'replaced'
type Slot = TimingRequest & {
  submission: number
  order: number
  view?: string
  response?: TimingObservation
  missing?: Missing
}

/** Combine intervals while they still have the identity of one book. Durations
 * without a shared queue clock, resets and implausible spans are never summed. */
function together(
  rows: readonly (TimingRequest &
    Pick<TimingObservation, 'gpu' | 'originNs' | 'passes'> & { order: number })[],
  wall: number,
) {
  const first = rows[0]
  const intervals: { begin: number; end: number }[] = []
  let origin: bigint | undefined,
    prior = 0n
  for (const [order, r] of rows.entries()) {
    if (
      r.gpu === null ||
      !r.originNs ||
      !/^\d{1,20}$/.test(r.originNs) ||
      r.order !== order ||
      r.display !== first.display ||
      r.displayGeneration !== first.displayGeneration ||
      r.seq !== first.seq
    )
      return
    const start = BigInt(r.originNs)
    if (!start || start < prior || start > 0xffff_ffff_ffff_ffffn) return
    origin ??= start
    prior = start
    const offset = Number(start - origin) / 1e6
    const passes = r.passes.filter((p) => p.milliseconds !== null)
    if (
      !passes.length ||
      !passes.some((p) => p.begin === 0) ||
      passes.some((p) => !(p.begin >= 0 && p.end >= p.begin && offset + p.end <= wall + 0.35))
    )
      return
    if (Math.abs(unionLength(passes) - r.gpu) > 1e-8) return
    for (const p of passes) intervals.push({ begin: offset + p.begin, end: offset + p.end })
  }
  return unionLength(intervals)
}

/** One book per fresh set of views. Never read a previous frame's "latest" as this frame's reply. */
export function timingBook(key: DeviceKey, supported: boolean) {
  const slots = new Map<number, Slot>()
  const anomalies = { orphan: 0, duplicate: 0, late: 0 }
  const pending = (slot: Slot) => !slot.missing && !slot.response
  let closed = false

  function finish(reason: 'expired' | 'lost' | 'replaced') {
    closed = true
    for (const slot of slots.values()) if (pending(slot)) slot.missing = reason
  }

  return {
    key,
    anomalies,
    owns: (submission: number) => slots.has(submission),
    submit(request: TimingRequest, submission: number, order: number, send: () => void) {
      if (closed || !Number.isSafeInteger(submission) || slots.has(submission))
        throw Error('Invalid submission identity')
      const slot: Slot = { ...request, submission, order }
      // Both devices report asynchronously. A failed submit never becomes a candidate.
      send()
      if (!supported) slot.missing = 'unsupported'
      slots.set(submission, slot)
    },
    observe(source: DeviceKey, response: TimingObservation) {
      const slot = slots.get(response.frame)
      if (
        !slot ||
        source.run !== key.run ||
        source.session !== key.session ||
        source.generation !== key.generation
      ) {
        anomalies.orphan++
        return
      }
      if (closed) {
        anomalies.late++
        return
      }
      if (!pending(slot)) {
        if (slot.missing !== 'unsupported' || response.missing !== 'unsupported') anomalies.duplicate++
        return
      }
      slot.response = response
    },
    // Some sequences have a shared submission only on the frames when the cycle was due.
    // Resolve the preassigned order against the accepted group, never against response order.
    bind(
      request: TimingRequest,
      submissions: number[],
      accepted: readonly { view: string | null; submission: number }[],
    ) {
      for (const [order, id] of submissions.entries()) {
        const slot = slots.get(id)!
        if (
          accepted.length !== submissions.length ||
          accepted[order]?.submission !== id ||
          slot.order !== order ||
          slot.seq !== request.seq ||
          slot.display !== request.display ||
          slot.displayGeneration !== request.displayGeneration
        )
          slot.missing = 'identity'
        else slot.view = accepted[order].view ?? 'shared'
      }
    },
    finish,
    async drain(poll: () => void, until: number) {
      // WebGL makes query availability visible only after yielding the event loop.
      while ([...slots.values()].some(pending) && performance.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 1))
        poll()
        await Promise.resolve()
      }
      finish('expired')
    },
    frame(submissions: number[], completion: number | ((submission: number) => number)) {
      const individual = submissions.map((id) => {
        const wall = typeof completion === 'number' ? completion : completion(id)
        const { response, ...slot } = slots.get(id)!
        const duration = response?.gpu
        let missing = slot.missing ?? response?.missing
        if (!missing && !slot.view) missing = 'identity'
        if (!missing && duration == null) missing = 'incomplete'
        if (
          !missing &&
          (!Number.isFinite(duration) ||
            duration! < 0 ||
            !Number.isFinite(wall) ||
            wall < 0 ||
            duration! > wall + 0.35)
        )
          missing = 'range'
        return {
          ...key,
          ...slot,
          ...(response?.originNs && { originNs: response.originNs }),
          ...(response?.elapsed && {
            elapsed: {
              ...response.elapsed,
              completionMs: wall,
              rejectedAt:
                missing === 'range' ? (response.missing === 'range' ? 'query' : 'completion') : null,
            },
          }),
          missing,
          gpu: missing ? null : duration!,
          passes: response?.passes ?? [],
        }
      })
      const last = individual.at(-1)
      const shared =
        individual.length > 1
          ? together(
              individual,
              typeof completion === 'number' ? completion : completion(submissions[0]),
            )
          : undefined
      const missing: Missing | undefined = !last
        ? 'incomplete'
        : individual.some((row) => row.missing === 'identity')
          ? 'identity'
          : individual.length > 1 && shared === undefined
            ? 'multiple'
            : last.missing
      return {
        individual,
        missing: missing ?? null,
        timed: last?.gpu == null ? null : last.submission,
        gpu: missing ? null : (shared ?? last!.gpu),
        lastGpu: last?.gpu ?? null,
        passes:
          last?.passes.flatMap((p) =>
            p.milliseconds === null ? [] : [[p.label, p.milliseconds] as const],
          ) ?? [],
      }
    },
  }
}
export type TimingBook = ReturnType<typeof timingBook>

export function counts(frames: readonly { missing: Missing | null; gpu: number | null }[]) {
  const missing: Partial<Record<Missing, number>> = {}
  let valid = 0
  for (const row of frames) {
    if (row.missing === null && row.gpu !== null && Number.isFinite(row.gpu) && row.gpu >= 0) valid++
    else if (row.missing && row.gpu === null) missing[row.missing] = (missing[row.missing] ?? 0) + 1
    else throw Error('Unaccounted GPU sample')
  }
  return { total: frames.length, valid, missing }
}

type Accepted = Readonly<{ submission: number; view: string | null }>
export type DisplayCost = {
  submissions: readonly Accepted[]
  gpu: number | null
  missing: string | null
  passes: Record<string, number>
}

/** Bind receipts before the device observer delivers its microtasks. One clock domain per device. */
export function displayTrace(clock: () => number = () => performance.now()) {
  const waiting = new Map<number, (obs: TimingObservation | null) => void>()
  const pending = new Map<DisplayCost, { since: number; expire: () => void }>()
  const sealed = new Map<number, 'expired' | 'done'>()
  const anomalies = { orphan: 0, duplicate: 0, late: 0 }
  let closed = false
  const expire = () => {
    const now = clock()
    for (const entry of pending.values()) {
      if (now - entry.since < 5000) break
      entry.expire()
    }
  }
  function accept(seq: number, rows: readonly Accepted[], group?: number): DisplayCost {
    expire()
    rows = Object.freeze(rows.map(({ submission, view }) => Object.freeze({ submission, view })))
    const result: DisplayCost = {
      submissions: rows,
      gpu: null,
      missing: 'pending',
      passes: Object.create(null),
    }
    const ids = group === undefined ? rows.map((r) => r.submission) : [group]
    if (
      closed ||
      !rows.length ||
      new Set(rows.map((r) => r.submission)).size !== rows.length ||
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => waiting.has(id))
    ) {
      result.missing = 'identity'
      return result
    }
    const observed = new Map<number, TimingObservation>()
    const finished = () => {
      pending.delete(result)
      for (const id of ids) {
        waiting.delete(id)
        sealed.set(id, result.missing === 'expired' ? 'expired' : 'done')
      }
      while (sealed.size > 1024) sealed.delete(sealed.keys().next().value!)
    }
    pending.set(result, {
      since: clock(),
      expire() {
        result.missing = 'expired'
        finished()
      },
    })
    for (const id of ids)
      waiting.set(id, (obs) => {
        if (!obs) {
          result.missing = 'expired'
          finished()
          return
        }
        if (observed.has(id)) {
          anomalies.duplicate++
          return
        }
        observed.set(id, obs)
        if (observed.size !== ids.length) return
        finished()
        const replies = ids.map((key, order) => ({
          ...observed.get(key)!,
          order,
          seq,
          display: 'live',
          displayGeneration: 0,
        }))
        const missing = replies.find(
          (r) => r.missing || r.gpu === null || !Number.isFinite(r.gpu) || r.gpu < 0,
        )
        if (missing) {
          result.missing = missing.missing ?? 'incomplete'
          return
        }
        const duration = replies.length === 1 ? replies[0].gpu : together(replies, Infinity)
        if (duration == null) {
          result.missing = 'multiple'
          return
        }
        result.gpu = duration
        result.missing = null
        for (const r of replies) {
          const owner = rows[r.order]?.view ?? 'shared'
          for (const label of new Set(r.passes.map((p) => p.label))) {
            const intervals = r.passes.filter((p) => p.label === label)
            if (intervals.some((p) => p.milliseconds === null)) continue
            result.passes[rows.length === 1 ? label : owner + '/' + label] = unionLength(intervals)
          }
        }
      })
    while (pending.size > 128) pending.values().next().value!.expire()
    return result
  }
  return {
    accept,
    anomalies,
    expire,
    observe(obs: TimingObservation) {
      expire()
      const send = waiting.get(obs.frame)
      if (send) send(obs)
      else if (sealed.get(obs.frame) === 'expired') anomalies.late++
      else if (sealed.has(obs.frame)) anomalies.duplicate++
      else anomalies.orphan++
    },
    close() {
      closed = true
      for (const entry of pending.values()) entry.expire()
    },
  }
}
export type DisplayTrace = ReturnType<typeof displayTrace>
