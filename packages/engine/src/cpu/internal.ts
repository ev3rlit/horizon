import { EngineFault, readIssue } from '../result.js'
import type { CpuPool } from './index.js'
import {
  fault,
  headerSchema,
  limit,
  matches,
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
  maxChunkBytes?: number
  signal?: AbortSignal
  transfer?: ArrayBuffer[]
  timeoutMs?: number
  // Size of the successful result, excluding the CPU response envelope.
  receipt?: { bytes?: number }
}
const replyOverhead = encode({ ok: true, value: null }).size - encode(null).size
export type CpuLease = Readonly<{
  slots: readonly number[]
  generations: readonly number[]
  id: number
  active: boolean
  capacity: number
  resize(bytes: number): void
  call(slot: number, kind: Kind, data: unknown, options?: Options): Promise<unknown>
  replace(slot: number): Promise<void>
  onClose(listener: () => void): () => void
  release(): Promise<void>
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
}
type Root = {
  claim(width: number, bytes: number, domain: Domain, cache?: object): CpuLease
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
export function createCpuPool(size: number, capacity: number, start: Start): CpuPool {
  if (!Number.isSafeInteger(size) || size < 1 || size > 16) throw fault('world', 'workerSize')
  const lanes = Array.from({ length: size }, (_, slot): Lane => ({ slot, generation: 0 }))
  const listeners = new Set<() => Promise<void>>()
  let serial = 0,
    bytes = 0,
    closing: Promise<void> | undefined
  function stop(lane: Lane, reason: unknown): Promise<void> {
    if (lane.retiring) return lane.retiring
    const port = lane.port
    lane.port = undefined
    lane.cache = undefined
    lane.ready = undefined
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
  function reserve(width: number, charge: number, domain: Domain, cache?: object): CpuLease {
    const problem = (key: string) => fault(domain, key)
    if (closing) throw problem('workerClosed')
    if (!Number.isSafeInteger(width) || width < 1 || width > size) throw problem('workerSize')
    if (!Number.isSafeInteger(charge) || charge < 0 || charge > capacity - bytes)
      throw problem('workerCapacity')
    const selected = lanes.filter((l) => !l.owner && !l.retiring).slice(0, width)
    if (selected.length !== width) throw problem('workerBusy')
    if (
      serial === Number.MAX_SAFE_INTEGER ||
      selected.some((l) => l.generation === Number.MAX_SAFE_INTEGER)
    )
      throw problem('workerCapacity')
    const id = ++serial
    let request = 0,
      ending: Promise<void> | undefined
    const cleanup = new Set<() => void>()
    function check(slot: number) {
      const lane = selected[slot]
      if (!Number.isSafeInteger(slot) || !lane) throw problem('workerSlot')
      if (ending || closing || lane.owner !== lease) throw problem('workerClosed')
      return lane
    }
    function launch(lane: Lane) {
      const port = start(
        lane.slot,
        (data) => {
          if (lane.port === port && lane.owner === lease) lane.current?.accept(data)
          else if (cache && lane.port === port && lane.cache === cache) lane.current?.accept(data)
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
      let copies = encoded.size * 2 - (encoded.size <= header.chunkBytes ? moved : 0)
      if (encoded.size > limit(phase) || copies > capacity - bytes)
        throw fault(domain, 'workerCapacity', { actual: encoded.size, limit: limit(phase) })
      const port = lane.port!
      bytes += copies
      return new Promise<unknown>((resolve, reject) => {
        const receive = receiver((amount) => {
          if (amount > capacity - bytes) throw problem('workerCapacity')
          copies += amount
          bytes += amount
        })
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
          bytes -= copies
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
              if (
                actual.ownerGeneration < header.ownerGeneration ||
                actual.leaseId < id ||
                actual.request < header.request
              )
                return
              if (!matches(actual, header)) throw problem('workerProtocol')
              const message = receive(data)
              if (!message) return
              const result = message.value as { ok: boolean; value?: unknown; error?: unknown }
              if (result.ok === false) {
                const error = new EngineFault(readIssue(result.error))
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
          else transmit(port.send, header, value, encoded, transfer, options.maxChunkBytes)
        } catch (error) {
          fail(error)
        }
      })
    }
    const lease: CpuLease = Object.freeze({
      id,
      capacity,
      resize(next: number) {
        check(0)
        if (!Number.isSafeInteger(next) || next < 0 || next - charge > capacity - bytes)
          throw problem('workerCapacity')
        bytes += next - charge
        charge = next
      },
      slots: Object.freeze(selected.map((l) => l.slot)),
      get generations() {
        return selected.map((l) => l.generation)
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
        if ((domain === 'execution') !== (kind === 'execution') || !!cache !== (kind === 'prediction'))
          throw problem('workerProtocol')
        lane.running = true
        try {
          if (lane.invalid)
            throw fault(domain, 'workerExit', { slot: lane.slot, ownerGeneration: lane.generation })
          if (lane.retiring) await lane.retiring
          check(slot)
          if (options.signal?.aborted) throw problem('cancelled')
          if (!lane.port) launch(lane)
          if (kind !== 'prediction' && lane.ready !== kind) {
            const result = (await send(lane, kind, null, 'hello', {
              signal: options.signal,
              timeoutMs: options.timeoutMs,
            })) as { kind: string; version: number }
            check(slot)
            if (result?.kind !== kind || result.version !== 1) throw problem('workerProtocol')
            lane.ready = kind
          }
          return await send(lane, kind, data, options.phase ?? phaseOf(data), options)
        } finally {
          if (lane.owner === lease) lane.running = false
        }
      },
      async replace(slot: number) {
        const lane = check(slot)
        if (lane.generation === Number.MAX_SAFE_INTEGER) throw problem('workerCapacity')
        await stop(lane, problem('workerExit'))
        check(slot)
        lane.generation++
        lane.invalid = false
      },
      release() {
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
        for (const lane of selected) {
          if (lane.owner !== lease) continue
          if (!cache || lane.running || lane.invalid || closing || lane.cache !== cache) {
            void stop(lane, problem('workerClosed'))
          }
          lane.owner = undefined
          lane.running = false
          if (lane.retiring) retiring.push(lane.retiring)
        }
        const returned = () => {
          bytes -= charge
          if (cleanupError) drained.reject(cleanupError)
          else drained.resolve()
        }
        if (retiring.length) Promise.all(retiring).then(returned, drained.reject)
        else returned()
        return ending
      },
    })
    bytes += charge
    for (const lane of selected) {
      if (lane.port && (!cache || lane.cache !== cache)) void stop(lane, problem('workerClosed'))
      lane.owner = lease
      lane.generation++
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
    claim: reserve,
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
