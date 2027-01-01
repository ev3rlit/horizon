import { claimCpu } from '../cpu/internal.js'
import type { CpuPool } from '../cpu/index.js'
import { cpuTransfer } from '../cpu/endpoint.js'
import { limit } from '../cpu/wire.js'
import { attempt, EngineFault, issue, asIssue, err, ok, type Result } from '../result.js'
import { periodicX } from './transport.js'

type Chunk = { start: number; revision: number; width: number; courant: number; data: ArrayBuffer }
function invalid(): never {
  throw new EngineFault(issue('field.worker', { kind: 'rejection' }))
}

// Compare complete rows before reusing any snapshot storage. The periodic
// seam is the only cell where the signed displacement differs from ±1.
function verifyRows(
  source: Float64Array,
  start: number,
  output: Float64Array,
  width: number,
  courant: number,
) {
  const offset = courant >= 0 ? 1 : -1
  const seam = offset > 0 ? width - 1 : 0
  const wrap = courant * (1 - width)
  for (let row = 0; row < output.length; row += width) {
    let before = 0,
      after = 0,
      moment = 0,
      expected = 0
    for (let x = 0; x < width; x++) {
      const m = source[start + row + x],
        n = output[row + x]
      if (!Number.isFinite(m) || m < 0 || !Number.isFinite(n) || n < 0) invalid()
      before += m
      after += n
      moment += n * x
      expected += m * (x + (x === seam ? wrap : courant))
    }
    if (
      !Number.isFinite(before) ||
      !Number.isFinite(after) ||
      !Number.isFinite(moment) ||
      !Number.isFinite(expected) ||
      Math.abs(before - after) > 1e-9 * Math.max(1, before) ||
      Math.abs(moment - expected) > 1e-9 * Math.max(1, expected)
    )
      invalid()
  }
}
/** Handler for an execution slot in an application-owned CPU worker. */
export function transportWorker(input: unknown, slot: number) {
  const { start, revision, width, courant, data } = input as Chunk
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !(data instanceof ArrayBuffer) ||
    data.byteLength % 8
  )
    invalid()
  const result = periodicX(new Float64Array(data), width, courant)
  if (!result.ok) throw new EngineFault(result.error)
  const buffer = result.value.buffer as ArrayBuffer
  return cpuTransfer({ slot, start, revision, data: buffer }, [buffer])
}

export type SectionResult = Readonly<{
  output: Float64Array
  workers: number
  fallbacks: number
  transferBytes: number
  revision: number
}>
export type TransportSession = Readonly<{
  step(
    source: Float64Array,
    width: number,
    courant: number,
    revision: number,
  ): Promise<Result<SectionResult>>
  close(): Promise<void>
}>

/** Partition whole periodic rows over a borrowed CPU pool. Replies never mutate the source. */
export function partition(pool: CpuPool, workers: number, maxCells: number): Result<TransportSession> {
  return attempt(() => {
    if (
      !Number.isSafeInteger(workers) ||
      workers < 1 ||
      !Number.isSafeInteger(maxCells) ||
      maxCells < workers ||
      maxCells > Math.floor((64 * 1024 * 1024) / 8)
    )
      invalid()
    const lease = claimCpu(pool, workers, maxCells * 24)
    // Only private, already merged replies can become outgoing buffers.
    // Never detach a caller's input or a previously published result.
    const staging = new Array<Float64Array | undefined>(workers)
    let busy = false,
      closed = false
    return Object.freeze({
      async step(
        source: Float64Array,
        width: number,
        courant: number,
        revision: number,
      ): Promise<Result<SectionResult>> {
        if (busy || closed) return err(issue('field.conflict'))
        if (
          !Number.isSafeInteger(revision) ||
          revision < 0 ||
          !Number.isSafeInteger(width) ||
          width < 1 ||
          source.length % width ||
          source.length > maxCells ||
          source.length / width < workers
        )
          return err(issue('field.capacity'))
        if (!Number.isFinite(courant) || Math.abs(courant) > 1) return err(issue('field.cfl'))
        busy = true
        try {
          const rows = source.length / width
          // Keep this immutable until every check and fallback has settled.
          const snapshot = new Float64Array(source)
          const boundary = (slot: number) => Math.floor((rows * slot) / workers) * width
          let transferBytes = 0,
            fallbacks = 0
          const replies = await Promise.allSettled(
            Array.from({ length: workers }, async (_, i) => {
              const start = boundary(i),
                end = boundary(i + 1)
              const receipt: { bytes?: number; sentBytes?: number } = {}
              try {
                // The pool checks the exact encoded size including metadata.
                if (dataLength(end - start) >= limit('run')) invalid()
                const reusable = staging[i]
                staging[i] = undefined
                const chunk = reusable?.length === end - start ? reusable : new Float64Array(end - start)
                chunk.set(snapshot.subarray(start, end))
                const data = chunk.buffer as ArrayBuffer
                const request: Chunk = { start, width, courant, revision, data }
                const reply = (await lease.call(i, 'execution', request, {
                  transfer: [data],
                  timeoutMs: 5000,
                  receipt,
                })) as { slot: number; start: number; revision: number; data: ArrayBuffer }
                if (
                  reply.start !== start ||
                  reply.revision !== revision ||
                  reply.slot !== lease.slots[i] ||
                  !(reply.data instanceof ArrayBuffer) ||
                  reply.data.byteLength !== dataLength(end - start)
                )
                  invalid()
                const output = new Float64Array(reply.data)
                verifyRows(snapshot, start, output, width, courant)
                return output
              } catch {
                fallbacks++
                const local = periodicX(snapshot.subarray(start, end), width, courant)
                if (!local.ok) throw new EngineFault(local.error)
                return local.value
              } finally {
                transferBytes += (receipt.sentBytes ?? 0) + (receipt.bytes ?? 0)
              }
            }),
          )
          if (closed || !lease.active) return err(issue('field.stale'))
          const output = snapshot
          replies.forEach((part, i) => {
            if (part.status === 'rejected') throw part.reason
            output.set(part.value, boundary(i))
            staging[i] = part.value
          })
          return ok({ output, workers: workers - fallbacks, fallbacks, transferBytes, revision })
        } catch (error) {
          return err(asIssue(error, 'runtime', 'field.worker'))
        } finally {
          busy = false
        }
      },
      async close() {
        closed = true
        staging.fill(undefined)
        await lease.release()
      },
    })
  })
}
function dataLength(elements: number) {
  return elements * Float64Array.BYTES_PER_ELEMENT
}
