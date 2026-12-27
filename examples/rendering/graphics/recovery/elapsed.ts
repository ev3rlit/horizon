import type { Device } from '@everlight/rendering/device'
import type { Clock } from './motion'

/** Run the immutable floor scene without its readback clock. The frame
 * prepares the camera before begin() and inspects the view after idle().
 * Measure neither of those, and preserve the metered device's own methods. */
export async function timedFrame<T>(
  device: Pick<Device, 'begin' | 'idle'>,
  timer: Pick<Clock, 'reset' | 'finish'>,
  run: () => Promise<T>,
  now = () => performance.now(),
) {
  const { begin, idle } = device
  let start: number | undefined, submitted: number | undefined, done: number | undefined
  device.begin = (id) => {
    if (start !== undefined) throw Error('More than one encoder in the timed frame')
    timer.reset()
    start = now()
    return begin.call(device, id)
  }
  device.idle = async () => {
    if (start === undefined) return idle.call(device)
    if (submitted !== undefined) throw Error('More than one wait in the timed frame')
    submitted = now()
    await idle.call(device)
    done = now()
  }
  try {
    const result = await run()
    if (done === undefined || start === undefined || submitted === undefined || done <= start)
      throw Error('Incomplete encoder interval')
    const idleMs = done - start
    const timing = await timer.finish(idleMs)
    return { result, idleMs, submitMs: submitted - start, timing }
  } finally {
    device.begin = begin
    device.idle = idle
  }
}
