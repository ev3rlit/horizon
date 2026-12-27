import type { Device } from '@everlight/rendering/device'
import type { Clock } from './motion'

type Timing = { idleMs: number; submitMs: number; timing: Awaited<ReturnType<Clock['finish']>> }

/** Some immutable probes draw a cut and a stable frame inside one call.
 * Close each interval at its own idle before letting the probe draw again. */
export async function timedSequence<T>(
  device: Pick<Device, 'begin' | 'idle'>,
  timer: Pick<Clock, 'reset' | 'finish'>,
  count: number,
  run: () => Promise<T>,
  now = () => performance.now(),
) {
  if (!Number.isInteger(count) || count < 1) throw Error('A positive submission count is required')
  const { begin, idle } = device
  const intervals: Timing[] = []
  let start: number | undefined
  let finishing = false
  device.begin = (id) => {
    if (start !== undefined || intervals.length >= count)
      throw Error('Unexpected encoder in timed sequence')
    timer.reset()
    start = now()
    return begin.call(device, id)
  }
  device.idle = async () => {
    if (start === undefined && !intervals.length) return idle.call(device)
    if (start === undefined || finishing) throw Error('Unexpected wait in timed sequence')
    finishing = true
    const submitted = now()
    await idle.call(device)
    const done = now()
    if (!(start <= submitted && submitted <= done && done > start))
      throw Error('Invalid encoder interval')
    const idleMs = done - start
    const timing = await timer.finish(idleMs)
    intervals.push({ idleMs, submitMs: submitted - start, timing })
    start = undefined
    finishing = false
  }
  try {
    const result = await run()
    if (start !== undefined || intervals.length !== count) throw Error('Incomplete encoder sequence')
    return { result, intervals }
  } finally {
    device.begin = begin
    device.idle = idle
  }
}
export async function timedFrame<T>(
  device: Pick<Device, 'begin' | 'idle'>,
  timer: Pick<Clock, 'reset' | 'finish'>,
  run: () => Promise<T>,
  now = () => performance.now(),
) {
  const { result, intervals } = await timedSequence(device, timer, 1, run, now)
  return { result, ...intervals[0] }
}
