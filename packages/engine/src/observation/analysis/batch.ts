import { claimCpu, type CpuLease } from '../../cpu/internal.js'
import type { CpuPool } from '../../cpu/index.js'
import { MiB } from '../../cpu/wire.js'
import { asIssue, EngineFault, err, issue, ok, type Result } from '../../result.js'
import { binaryCounts } from './binary.js'
export { binaryCounts } from './binary.js'

export type Ticket = {
  readonly values: Uint32Array
  readonly revision: number
  /** The provider must recheck both permission and the pinned revision. */
  check(): void
  release(): void
}
export type Candidate = {
  readonly id: string
  readonly revision: number
  readonly length: number
  readonly signal?: AbortSignal
  /** Optional owner check at publication, after other candidates finish and ticket release. */
  guard?(): void
  acquire(): Ticket | Promise<Ticket>
}
export type Placement = 'cpu' | 'worker' | 'remote' | 'wasm' | 'simd'
export type Measurement = ReturnType<typeof binaryCounts> & {
  executor: 'cpu' | 'worker' | 'cpu-retry'
  copyBytes: number
  transferBytes: number
  copyMs: number
  computeMs: number
  roundTripMs: number
  waitMs: number
}
export type Row = { id: string; revision: number; result: Result<Measurement> }
function fault(code: string): never {
  throw new EngineFault(
    issue('analysis.' + code, {
      kind: code === 'cancelled' ? 'cancelled' : 'rejection',
      path: ['batch'],
    }),
  )
}
const protocol = 'analysis.binary.v1'

/** Install as the execution handler on a trusted CPU worker. Receipts contain no input samples. */
export function worker(request: unknown) {
  if (
    !request ||
    typeof request !== 'object' ||
    !('protocol' in request) ||
    request.protocol !== protocol
  )
    fault('unsupported')
  if ('phase' in request && request.phase === 'install') return protocol
  if (
    !('bytes' in request) ||
    !(request.bytes instanceof ArrayBuffer) ||
    request.bytes.byteLength % 4 !== 0
  )
    fault('corrupt')
  const t = performance.now()
  const result = binaryCounts(new Uint32Array(request.bytes))
  return { ...result, computeMs: performance.now() - t }
}

function checked(reply: unknown, n: number) {
  const data = reply as ReturnType<typeof binaryCounts> & { computeMs: number }
  if (
    !data ||
    !Array.isArray(data.bins) ||
    data.bins.length !== 2 ||
    data.bins.some((x) => !Number.isSafeInteger(x) || x < 0) ||
    data.count !== data.bins[0] + data.bins[1] ||
    data.count > n ||
    !Number.isFinite(data.computeMs) ||
    data.computeMs < 0
  )
    fault('corrupt')
  return data
}

/** Peak payload reservation per pinned candidate. Includes a detached backup and the chunked wire copy. */
export function bytes(length: number, executor: Placement = 'cpu') {
  const n = length * 4
  if (!Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(n * 3)) fault('range')
  if (executor === 'cpu') return n
  if (executor !== 'worker' || n > 8 * MiB - 1024) fault('unsupported')
  return n * (n + 1024 > MiB ? 3 : 2)
}

/** Reserve the existing CPU pool for a bounded batch of independent binary spatial observations. */
export function prepare(options: {
  executor?: Placement
  pool?: CpuPool
  width?: number
  byteLimit: number
}) {
  const { executor = 'cpu', pool, width = pool?.size ?? 1, byteLimit } = options
  if ((executor !== 'cpu' && executor !== 'worker') || (executor === 'worker' && !pool))
    fault('unsupported')
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(byteLimit) || byteLimit < 0)
    fault('budget')
  let lease: CpuLease | undefined
  let running = false,
    closed = false,
    startMs = 0,
    peakBytes = 0,
    held = 0,
    releases = 0,
    retries = 0
  const slots = executor === 'cpu' ? 1 : width

  async function ensurePool() {
    if (executor === 'cpu' || lease) return
    const start = performance.now()
    lease = claimCpu(pool!, slots)
    try {
      await Promise.all(
        lease.slots.map(async (_, i) => {
          if ((await lease!.call(i, 'execution', { protocol, phase: 'install' })) !== protocol)
            fault('unsupported')
        }),
      )
      lease.installComplete()
      startMs += performance.now() - start
    } catch (error) {
      await lease.release()
      lease = undefined
      throw error
    }
  }

  async function compute(job: Candidate, slot: number): Promise<Measurement> {
    const start = performance.now()
    if (job.signal?.aborted) fault('cancelled')
    const ticket = await job.acquire()
    const reserved = bytes(job.length, executor)
    held += reserved
    peakBytes = Math.max(peakBytes, held)
    const check = () => {
      if (job.signal?.aborted) fault('cancelled')
      ticket.check()
      if (ticket.revision !== job.revision) fault('revisionConflict')
    }
    try {
      check()
      if (!(ticket.values instanceof Uint32Array) || ticket.values.length !== job.length)
        fault('corrupt')
      const acquired = performance.now()
      const local = new Uint32Array(ticket.values)
      const payload = lease ? local.slice().buffer : undefined
      const copied = performance.now()
      const cost = {
        copyBytes: local.byteLength * (lease ? 2 : 1),
        transferBytes: 0,
        copyMs: copied - acquired,
        waitMs: acquired - start,
        roundTripMs: 0,
      }
      if (lease && payload) {
        try {
          const reply = await lease.call(
            slot,
            'execution',
            { protocol, id: job.id, bytes: payload },
            { signal: job.signal, transfer: [payload] },
          )
          const result = checked(reply, job.length)
          check()
          return {
            ...result,
            ...cost,
            executor: 'worker',
            transferBytes: local.byteLength,
            roundTripMs: performance.now() - copied,
          }
        } catch (error) {
          cost.roundTripMs = performance.now() - copied
          cost.transferBytes = payload.byteLength === 0 ? local.byteLength : 0
          check()
          if (asIssue(error).code !== 'execution.workerExit') throw error
          retries++
        }
      }
      const t = performance.now()
      const result = binaryCounts(local)
      const computeMs = performance.now() - t
      check()
      return { ...result, ...cost, executor: lease ? 'cpu-retry' : 'cpu', computeMs }
    } finally {
      held -= reserved
      releases++
      ticket.release()
    }
  }

  /** Keep result order independent of worker completion. A failure is local to that candidate. */
  async function run(input: readonly Candidate[]) {
    if (closed || running) fault('busy')
    const jobs = input.map((job) => ({
      id: job.id,
      revision: job.revision,
      length: job.length,
      acquire: job.acquire.bind(job),
      guard: job.guard?.bind(job),
      signal: job.signal,
    }))
    if (
      jobs.some((j) => !j.id || !Number.isSafeInteger(j.revision) || j.revision < 0) ||
      new Set(jobs.map((j) => j.id)).size !== jobs.length
    )
      fault('invalidCandidate')
    const reserve = jobs
      .map((job) => bytes(job.length, executor))
      .sort((a, b) => b - a)
      .slice(0, slots)
      .reduce((a, b) => a + b, 0)
    if (reserve > byteLimit) fault('budget')
    if (!jobs.length) return []
    const output: Row[] = new Array(jobs.length)
    let next = 0
    running = true
    try {
      await ensurePool()
      const lane = async (slot: number) => {
        while (next < jobs.length) {
          const i = next++,
            job = jobs[i]
          let result: Result<Measurement>
          try {
            result = ok(await compute(job, slot))
          } catch (error) {
            result = err(asIssue(error, 'runtime', 'analysis.failed'))
          }
          output[i] = { id: job.id, revision: job.revision, result }
        }
      }
      await Promise.all(Array.from({ length: Math.min(jobs.length, slots) }, (_, i) => lane(i)))
    } finally {
      if (lease?.tainted) {
        await lease.release()
        lease = undefined
      }
      running = false
    }
    // A cancellation may arrive after a lane completes while another lane is still in flight.
    for (const [i, job] of jobs.entries()) {
      if (job.signal?.aborted) {
        output[i].result = err(issue('analysis.cancelled', { kind: 'cancelled', path: ['batch', i] }))
      } else if (output[i].result.ok) {
        try {
          job.guard?.()
        } catch (error) {
          output[i].result = err(asIssue(error, 'runtime', 'analysis.authority'))
        }
      }
    }
    return output
  }
  return {
    run,
    statistics: () => ({ startMs, peakBytes, held, releases, retries, slots }),
    async close() {
      if (running) fault('busy')
      closed = true
      await lease?.release()
      lease = undefined
    },
  }
}
