import type { FrameTiming, TimingObservation } from '../types'
import { observeTiming, timingCapacity } from '../observe'
import { measuredFrame, unmeasuredFrame } from '../shared'
import { bufferUsage, mapRead } from './flags'

export type Stamps = Readonly<{
  querySet: GPUQuerySet
  beginningOfPassWriteIndex: number
  endOfPassWriteIndex: number
}>

/** Measures the passes of one frame at a time. A few result buffers go around, and a frame
 * that finds none of them free is not measured rather than waited for. */
export function createTimer(
  device: GPUDevice,
  enabled: boolean,
  {
    passes = 1024,
    buffers = timingCapacity(),
    onTiming,
  }: Readonly<{
    passes?: number
    buffers?: number
    onTiming?: (observation: TimingObservation) => void
  }> = {},
) {
  const notify = observeTiming(onTiming)
  const pending = new Map<GPUBuffer, number>()
  const bytes = passes * 16
  const querySet = enabled
    ? device.createQuerySet({ label: 'pass times', type: 'timestamp', count: passes * 2 })
    : null
  const resolved = enabled
    ? device.createBuffer({
        label: 'pass times',
        size: bytes,
        usage: bufferUsage.queryResolve | bufferUsage.copySource,
      })
    : null
  const free = enabled
    ? Array.from({ length: buffers }, (_, i) =>
        device.createBuffer({
          label: `pass times ${i}`,
          size: bytes,
          usage: bufferUsage.copyTarget | bufferUsage.mapRead,
        }),
      )
    : []
  let frame = 0
  let labels: string[] = []
  let empty = new Set<number>()
  let result: GPUBuffer | undefined
  let submitted: number | undefined
  let latest: FrameTiming | null = null
  let dropped = 0

  return {
    lost() {
      for (const at of pending.values()) notify.missing(at, 'lost')
      pending.clear()
    },
    get latest() {
      return latest
    },
    /** Frames whose readings could not be true. */
    get dropped() {
      return dropped
    },
    /** Whether the current frame has a pass to measure. */
    get started() {
      return labels.length > 0
    },
    begin(next: number) {
      if (result) free.push(result)
      result = free.pop()
      frame = next
      labels = []
      empty = new Set()
      submitted = undefined
    },
    /** `draws` is false for a pass without a single draw, for which Metal writes no end. */
    pass(label: string, draws = true): Stamps | undefined {
      labels.push(label)
      const at = labels.length - 1
      if (!draws) empty.add(at)
      if (!querySet || !result || at >= passes || !draws) return
      return { querySet, beginningOfPassWriteIndex: at * 2, endOfPassWriteIndex: at * 2 + 1 }
    },
    /** Marks the earliest moment the GPU can have started on the frame. */
    submitting() {
      submitted ??= performance.now()
    },
    /** Encodes the transfer of the readings. */
    resolve(encoder: GPUCommandEncoder) {
      const count = Math.min(labels.length, passes)
      if (!querySet || !result || !count) return
      encoder.resolveQuerySet(querySet, 0, count * 2, resolved!, 0)
      encoder.copyBufferToBuffer(resolved!, 0, result, 0, count * 16)
    },
    /** Collects the readings after the last submission of the frame. */
    async collect(): Promise<void> {
      const [at, names, buffer, start, idle] = [frame, labels, result, submitted!, empty]
      result = undefined
      const count = Math.min(names.length, passes)
      // A frame that only moved data says nothing about passes and keeps the last report.
      if (!count) {
        if (buffer) free.push(buffer)
        return
      }
      if (!querySet) {
        latest = unmeasuredFrame(at, names)
        return notify.missing(at, 'unsupported')
      }
      if (!buffer) return notify.missing(at, 'saturated')
      pending.set(buffer, at)
      try {
        await buffer.mapAsync(mapRead, 0, count * 16)
        if (!pending.has(buffer)) return
        const wall = performance.now() - start
        const stamps = new BigUint64Array(buffer.getMappedRange(0, count * 16))
        const measured = measuredFrame(at, names, stamps, wall, undefined, idle)
        if (!measured) {
          dropped++
          const complete = measuredFrame(at, names, stamps, Number.MAX_VALUE, undefined, idle)
          notify.missing(at, complete?.gpu != null ? 'range' : 'incomplete')
        } else {
          if (!latest || at >= latest.frame) latest = measured
          if (measured.gpu === null) notify.missing(at, 'incomplete')
          else if (onTiming) {
            // Passes in measuredFrame are relative to the earliest nonempty
            // interval. Export its origin before unmapping the readback.
            let origin: bigint | undefined
            for (let i = 0; i < count; i++) {
              const startNs = stamps[2 * i]
              if (!idle.has(i) && (origin === undefined || startNs < origin)) origin = startNs
            }
            const observation: TimingObservation = {
              ...measured,
              originNs: origin?.toString(),
              collectionMs: wall,
            }
            notify.measured(observation)
          }
        }
      } catch {
        if (pending.has(buffer)) notify.missing(at, 'incomplete')
      } finally {
        pending.delete(buffer)
        buffer.unmap()
        free.push(buffer)
      }
    },
  }
}
