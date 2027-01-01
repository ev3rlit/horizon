import { EngineFault, readIssue } from '../result.js'
import type { CpuPool } from './index.js'
import {
  fault,
  headerSchema,
  limit,
  matches,
  ownership,
  movedBytes,
  MiB,
  encode,
  receiver,
  transmit,
  type Kind,
  type Header,
  type Send,
} from './wire.js'

export function isCpuPool(pool: unknown): pool is CpuPool {
  return roots.has(pool as CpuPool)
}
function completion() {
  let resolve!: () => void, reject!: (reason: unknown) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
type Options = {
  phase?: 'install' | 'checkpoint' | 'run' | 'release'
  // Some transports use a run frame for control traffic, such as commits.
  computation?: boolean
  maxChunkBytes?: number
  signal?: AbortSignal
  transfer?: ArrayBuffer[]
  timeoutMs?: number
  // Payload sizes, excluding the CPU envelope. The send may succeed
  // even if the reply is rejected or times out.
  receipt?: { bytes?: number; sentBytes?: number }
}
const replyOverhead = encode({ ok: true, value: null }).size - encode(null).size
export type CpuLease = Readonly<{
  slots: readonly number[]
  generations: readonly number[]
  id: number
  active: boolean
  capacity: number
  launched: number
  reused: number
  activeSlots: number
  tainted: boolean
  installComplete(): void
  resize(bytes: number): void
  call(slot: number, kind: Kind, data: unknown, options?: Options): Promise<unknown>
  replace(slot: number): Promise<void>
  onClose(listener: () => void): () => void
  release(clean?: boolean): Promise<void>
}>
type Port = { send: Send; idle?(): void; terminate(): Promise<void> }
type Start = (slot: number, receive: (data: unknown) => void, fail: (reason: unknown) => void) => Port
type Domain = 'execution' | 'world'
type Waiting = { accept(data: unknown): void; reject(reason: unknown): void }
type Lane = {
  slot: number
  generation: number
  owner?: CpuLease
  port?: Port
  retiring?: Promise<void>
  current?: Waiting
  running?: boolean
  ready?: Kind
  cache?: object
  invalid?: boolean
  negotiated?: boolean
  idle?: { domain: Domain; until: number; timer: ReturnType<typeof setTimeout> }
}
type Root = {
  readonly capacity: number
  readonly idle: number
  claim(
    width: number,
    bytes: number,
    domain: Domain,
    cache?: object,
    reuse?: boolean,
    transient?: number,
  ): CpuLease
  tryReuse(width: number, bytes: number, domain: Domain, transient: number): CpuLease | undefined
  warm(lease: CpuLease, slot: number, cache: object): boolean
  forget(cache: object): Promise<void>
  listen(listener: () => Promise<void>): () => void
}
const roots = new WeakMap<CpuPool, Root>()
export function rootOf(pool: CpuPool, domain: Domain = 'world'): Root {
  const root = roots.get(pool)
  if (!root) throw fault(domain, 'unsupported')
  return root
}
export function claimCpu(pool: CpuPool, width: number, bytes = 0): CpuLease {
  return rootOf(pool, 'execution').claim(width, bytes, 'execution')
}
function phaseOf(data: unknown): Header['phase'] {
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>
    const phase = record.phase ?? record.op ?? record.kind ?? record.type
    if (phase === 'install' || phase === 'checkpoint' || phase === 'release') return phase
    if (phase === 'init' || phase === 'open') return 'install'
  }
  return 'run'
}
export function createCpuPool(
  size: number,
  capacity: number,
  start: Start,
  now = () => performance.now(),
): CpuPool {
  if (!Number.isSafeInteger(size) || size < 1 || size > 16) throw fault('world', 'workerSize')
  const lanes = Array.from({ length: size }, (_, slot): Lane => ({ slot, generation: 0 }))
  const listeners = new Set<() => Promise<void>>()
  let serial = 0,
    bytes = 0,
    closing: Promise<void> | undefined
  function cancelExpiry(lane: Lane) {
    if (lane.idle) clearTimeout(lane.idle.timer)
    lane.idle = undefined
  }
  function park(lane: Lane, domain: Domain, until: number) {
    const { port, generation } = lane
    const timer = setTimeout(
      () => {
        if (lane.port !== port || lane.generation !== generation || !lane.idle || lane.owner) return
        if (now() < until) park(lane, domain, until)
        else void stop(lane, fault(domain, 'workerClosed'))
      },
      Math.max(1, Math.ceil(until - now())),
    )
    timer.unref?.()
    lane.idle = { domain, until, timer }
  }
  function stop(lane: Lane, reason: unknown): Promise<void> {
    if (lane.retiring) return lane.retiring
    cancelExpiry(lane)
    const port = lane.port
    lane.port = undefined
    lane.cache = undefined
    lane.ready = undefined
    lane.negotiated = false
    lane.current?.reject(reason)
    if (!port) return Promise.resolve()
    const done = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(fault('world', 'workerTimeout', { slot: lane.slot })),
        30000,
      )
      Promise.resolve()
        .then(() => port.terminate())
        .then(resolve, reject)
        .finally(() => clearTimeout(timeout))
    }).then(() => {
      lane.retiring = undefined
    })
    // A failed termination leaves the lane fenced. No replacement can start.
    lane.retiring = done
    void done.catch(() => {})
    return done
  }
  // The port belongs to the slot. No callback retains the session that created it.
  function launch(lane: Lane, domain: Domain, cache?: object) {
    const port = start(
      lane.slot,
      (data) => {
        if (lane.port === port) lane.current?.accept(data)
      },
      () => {
        if (lane.port !== port) return
        lane.invalid = true
        void stop(
          lane,
          fault(domain, 'workerExit', { slot: lane.slot, ownerGeneration: lane.generation }),
        )
      },
    )
    lane.port = port
    lane.cache = cache
  }
  const reusable = (lane: Lane, domain: Domain, time: number) =>
    lane.idle?.domain === domain && time < lane.idle.until
  function reserve(
    width: number,
    charge: number,
    domain: Domain,
    cache?: object,
    reuse = false,
    transient = 0,
    time = reuse ? now() : 0,
  ): CpuLease {
    const problem = (key: string) => fault(domain, key)
    if (closing) throw problem('workerClosed')
    if (reuse && cache) throw problem('workerProtocol')
    if (!Number.isSafeInteger(width) || width < 1 || width > size) throw problem('workerSize')
    if (
      !Number.isSafeInteger(charge) ||
      charge < 0 ||
      !Number.isSafeInteger(transient) ||
      transient < 0 ||
      charge + transient > capacity - bytes
    )
      throw problem('workerCapacity')
    const compatible = (l: Lane) => reuse && reusable(l, domain, time)
    const rank = (l: Lane) => (compatible(l) ? 0 : !l.port ? 1 : 2)
    const free = lanes.filter((l) => !l.owner && !l.retiring)
    if (reuse) free.sort((a, b) => rank(a) - rank(b))
    const selected = free.slice(0, width)
    if (selected.length !== width) throw problem('workerBusy')
    if (
      serial === Number.MAX_SAFE_INTEGER ||
      selected.some((l) => l.generation === Number.MAX_SAFE_INTEGER)
    )
      throw problem('workerCapacity')
    const id = ++serial
    // Retain this lease's identity even after those same lanes are reassigned.
    const generations = selected.map((l) => l.generation + 1)
    let request = 0,
      launched = 0,
      reused = 0,
      tainted = false,
      deadline = 0,
      ending: Promise<void> | undefined
    const installed = new Set<Lane>()
    const released = new Set<Lane>()
    const activeSlots = new Set<Lane>()
    const cleanup = new Set<() => void>()
    function check(slot: number) {
      const lane = selected[slot]
      if (!Number.isSafeInteger(slot) || !lane) throw problem('workerSlot')
      if (ending || closing || lane.owner !== lease) throw problem('workerClosed')
      return lane
    }
    function send(lane: Lane, kind: Kind, value: unknown, phase: Header['phase'], options: Options) {
      const { signal, transfer, timeoutMs = 30000 } = options
      if (signal?.aborted) throw problem('cancelled')
      if (
        options.maxChunkBytes !== undefined &&
        (!Number.isSafeInteger(options.maxChunkBytes) ||
          options.maxChunkBytes < 1 ||
          options.maxChunkBytes > MiB)
      )
        throw problem('workerCapacity')
      if (
        !Number.isFinite(timeoutMs) ||
        timeoutMs <= 0 ||
        timeoutMs > 30000 ||
        request === Number.MAX_SAFE_INTEGER
      )
        throw problem('workerCapacity')
      const header: Header = {
        kind: kind === 'execution' ? 'execution' : 'resident',
        version: 1,
        leaseId: id,
        slot: lane.slot,
        ownerGeneration: lane.generation,
        session: id,
        request: ++request,
        packet: 0,
        chunkBytes: options.maxChunkBytes ?? MiB,
        phase,
      }
      const encoded = encode(value)
      const moved = movedBytes(encoded, transfer)
      const outgoing = encoded.size * 2 - (encoded.size <= header.chunkBytes ? moved : 0)
      if (encoded.size > limit(phase) || outgoing > capacity - bytes + transient)
        throw fault(domain, 'workerCapacity', { actual: encoded.size, limit: limit(phase) })
      const port = lane.port!
      // Each lease alone can draw on its reserved installation scratch space.
      // Keep the credit until all installations and restore calls complete.
      let extra = 0,
        prepaid = 0
      function hold(amount: number) {
        const credit = Math.min(amount, transient)
        if (amount - credit > capacity - bytes) throw problem('workerCapacity')
        transient -= credit
        prepaid += credit
        extra += amount - credit
        bytes += amount - credit
      }
      hold(outgoing)
      return new Promise<unknown>((resolve, reject) => {
        const receive = receiver(hold)
        const abort = () => fail(problem('cancelled'))
        const timer = setTimeout(
          () =>
            fail(
              fault(domain, 'workerTimeout', {
                session: id,
                request: header.request,
                slot: lane.slot,
                ownerGeneration: lane.generation,
              }),
            ),
          timeoutMs,
        )
        function finish() {
          if (lane.current !== waiting) return false
          clearTimeout(timer)
          signal?.removeEventListener('abort', abort)
          lane.current = undefined
          bytes -= extra
          transient += prepaid
          port.idle?.()
          return true
        }
        function fail(reason: unknown) {
          if (!finish()) return
          lane.invalid = true
          void stop(lane, reason)
          reject(reason)
        }
        const waiting: Waiting = {
          reject(error) {
            if (finish()) reject(error)
          },
          accept(data) {
            try {
              if (kind === 'prediction') {
                if (finish()) resolve(data)
                return
              }
              const actual = headerSchema.parse((data as { header: unknown }).header)
              const order = ownership(actual, header)
              if (order === 'past') return
              if (order !== 'current') throw problem('workerProtocol')
              if (actual.request < header.request) return
              if (!matches(actual, header)) throw problem('workerProtocol')
              const message = receive(data)
              if (!message) return
              const result = message.value as { ok: boolean; value?: unknown; error?: unknown }
              if (result.ok === false) {
                const failure = readIssue(result.error)
                // An absent protocol can fall back at hello. Record the phase
                // from this outstanding request, never from the remote handler.
                const error = new EngineFault(
                  failure.code === 'execution.unsupported'
                    ? { ...failure, context: { ...failure.context, workerPhase: phase } }
                    : failure,
                )
                if (finish()) reject(error)
              } else if (result.ok !== true || !Object.hasOwn(result, 'value'))
                throw problem('workerProtocol')
              else {
                if (options.receipt) options.receipt.bytes = message.size - replyOverhead
                if (finish()) resolve(result.value)
              }
            } catch (error) {
              fail(
                error instanceof EngineFault && error.data.code === domain + '.workerCapacity'
                  ? error
                  : problem('workerProtocol'),
              )
            }
          },
        }
        lane.current = waiting
        signal?.addEventListener('abort', abort, { once: true })
        try {
          if (kind === 'prediction') port.send(value)
          else {
            transmit(port.send, header, value, encoded, transfer, options.maxChunkBytes)
            if (options.receipt) options.receipt.sentBytes = encoded.size
          }
        } catch (error) {
          fail(error)
        }
      })
    }
    const lease: CpuLease = Object.freeze({
      id,
      capacity,
      get launched() {
        return launched
      },
      get reused() {
        return reused
      },
      get activeSlots() {
        return activeSlots.size
      },
      get tainted() {
        return tainted
      },
      installComplete() {
        check(0)
        if (selected.some((l) => l.running)) throw problem('workerBusy')
        bytes -= transient
        transient = 0
      },
      resize(next: number) {
        check(0)
        if (!Number.isSafeInteger(next) || next < 0 || next - charge > capacity - bytes)
          throw problem('workerCapacity')
        bytes += next - charge
        charge = next
      },
      slots: Object.freeze(selected.map((l) => l.slot)),
      get generations() {
        return generations.slice()
      },
      get active() {
        return !ending && !closing
      },
      onClose(fn: () => void) {
        if (ending || closing) fn()
        else cleanup.add(fn)
        return () => {
          cleanup.delete(fn)
        }
      },
      async call(slot: number, kind: Kind, data: unknown, options: Options = {}) {
        const lane = check(slot)
        if (lane.running) throw problem('workerBusy')
        if (released.has(lane)) throw problem('workerClosed')
        if ((domain === 'execution') !== (kind === 'execution') || !!cache !== (kind === 'prediction'))
          throw problem('workerProtocol')
        lane.running = true
        try {
          if (lane.invalid)
            throw fault(domain, 'workerExit', { slot: lane.slot, ownerGeneration: lane.generation })
          if (lane.retiring) await lane.retiring
          check(slot)
          if (options.signal?.aborted) throw problem('cancelled')
          if (!lane.port) {
            launch(lane, domain, cache)
            if (!installed.has(lane)) launched++
          }
          if (kind !== 'prediction' && lane.ready !== kind) {
            const result = (await send(lane, kind, reuse ? { reuse: 1 } : null, 'hello', {
              signal: options.signal,
              timeoutMs: options.timeoutMs,
            })) as { kind: string; version: number; reuse?: number }
            check(slot)
            const accepts = reuse && result?.reuse === 1
            if (
              result?.kind !== kind ||
              result.version !== 1 ||
              Object.keys(result).length !== (accepts ? 3 : 2) ||
              (lane.negotiated && !accepts)
            ) {
              const error = problem('workerProtocol')
              lane.invalid = true
              void stop(lane, error)
              throw error
            }
            if (lane.negotiated) reused++
            lane.negotiated = accepts
            lane.ready = kind
          }
          const phase = options.phase ?? phaseOf(data)
          const value = await send(lane, kind, data, phase, options)
          if (phase === 'install') installed.add(lane)
          if (phase === 'release') {
            released.add(lane)
            if (reuse) deadline = now() + 30_000
          }
          if (options.computation ?? phase === 'run') activeSlots.add(lane)
          return value
        } catch (error) {
          tainted = true
          throw error
        } finally {
          if (lane.owner === lease) lane.running = false
        }
      },
      async replace(slot: number) {
        const lane = check(slot)
        if (lane.generation === Number.MAX_SAFE_INTEGER) throw problem('workerCapacity')
        tainted = true
        await stop(lane, problem('workerExit'))
        check(slot)
        lane.generation++
        generations[slot] = lane.generation
        released.delete(lane)
        lane.invalid = false
      },
      release(clean = false) {
        if (ending) return ending
        const drained = completion()
        ending = drained.promise
        let cleanupError: unknown
        for (const f of cleanup) {
          try {
            f()
          } catch (error) {
            cleanupError ??= error
          }
        }
        cleanup.clear()
        const retiring: Promise<void>[] = []
        const keep =
          clean &&
          reuse &&
          now() < deadline &&
          !closing &&
          !cleanupError &&
          !tainted &&
          selected.every(
            (l) =>
              l.owner === lease &&
              l.port &&
              l.negotiated &&
              !l.invalid &&
              !l.running &&
              !l.current &&
              installed.has(l) &&
              released.has(l),
          )
        for (const lane of selected) {
          if (lane.owner !== lease) continue
          if (keep) {
            lane.ready = undefined
            park(lane, domain, deadline)
          } else if (!cache || lane.running || lane.invalid || closing || lane.cache !== cache) {
            void stop(lane, problem('workerClosed'))
          }
          lane.owner = undefined
          lane.running = false
          if (lane.retiring) retiring.push(lane.retiring)
        }
        const returned = () => {
          bytes -= charge + transient
          if (cleanupError) drained.reject(cleanupError)
          else drained.resolve()
        }
        if (retiring.length)
          Promise.allSettled(retiring).then((states) => {
            const failure = states.find((s) => s.status === 'rejected')
            if (failure) drained.reject(failure.reason)
            else returned()
          })
        else returned()
        return ending
      },
    })
    bytes += charge + transient
    for (const [index, lane] of selected.entries()) {
      if (compatible(lane)) cancelExpiry(lane)
      else if (lane.port && (!cache || lane.cache !== cache)) void stop(lane, problem('workerClosed'))
      lane.owner = lease
      lane.generation = generations[index]
      lane.invalid = false
    }
    return lease
  }
  const pool = Object.freeze({
    size,
    inspect() {
      let used = 0,
        retiring = 0,
        pending = 0
      for (const lane of lanes) {
        if (lane.owner) used++
        else if (lane.retiring) retiring++
        if (lane.current) pending++
      }
      return Object.freeze({ used, retiring, pending, bytes })
    },
    close() {
      if (closing) return closing
      const done = completion()
      closing = done.promise
      const owners = new Set(lanes.map((l) => l.owner))
      const closingViews = [...listeners].map((close) => close())
      listeners.clear()
      const releasing = [...owners].map((owner) => owner?.release())
      const stopping = lanes.map((l) => stop(l, fault('world', 'workerClosed')))
      void Promise.allSettled([...closingViews, ...releasing, ...stopping]).then((results) => {
        const failed = results.find((r) => r.status === 'rejected')
        if (failed) done.reject(failed.reason)
        else done.resolve()
      })
      return closing
    },
  }) as CpuPool
  roots.set(pool, {
    capacity,
    get idle() {
      return lanes.filter((l) => l.idle).length
    },
    claim: reserve,
    tryReuse(width, charge, domain, transient) {
      // An optional probe must never start a worker or displace a different
      // domain. Check and reserve synchronously at the same expiry boundary.
      const time = now()
      const eligible = lanes.filter((l) => !l.owner && !l.retiring && reusable(l, domain, time))
      if (eligible.length < width) return
      return reserve(width, charge, domain, undefined, true, transient, time)
    },
    warm(lease, slot, cache) {
      const lane = lanes[lease.slots[slot]]
      return !!lane.port && lane.cache === cache && !lane.invalid
    },
    async forget(cache) {
      await Promise.all(
        lanes
          .filter((l) => l.cache === cache && !l.owner)
          .map((l) => stop(l, fault('world', 'workerClosed'))),
      )
    },
    listen(fn) {
      if (closing) throw fault('world', 'workerClosed')
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  })
  return pool
}
