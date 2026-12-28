/** Runs render plans on WebGL 2.
 * @module
 */
import { attempt, type Result } from '../../engine'
import { createCanvas, openContext, probe, type WebGL2Options } from './context'
import { timingCapacity } from '../observe'
import { Backend, type WebGL2Device } from './device'

export { DeviceFault, type ProgramMessage } from '../shared/fault'
export type { WebGL2Options } from './context'
export type { WebGL2Device, WebGL2Statistics } from './device'

/** Opens a graphics device on WebGL 2 that reports only what this browser was seen to do.
 * Rejects with a `DeviceFault` when the browser or the machine has none. */
export async function createWebGL2Device(options: WebGL2Options = {}): Promise<WebGL2Device> {
  const { canvas = createCanvas(), powerPreference = 'high-performance', debug = false } = options
  const pendingTimings = timingCapacity(options.timingCapacity)
  const gl = await openContext(canvas, powerPreference)
  return new Backend({
    gl,
    canvas,
    owned: !options.canvas,
    debug,
    onTiming: options.onTiming,
    timingCapacity: pendingTimings,
    ...probe(gl, options),
  })
}

/** Opens a graphics device on WebGL 2 and returns the fault as data instead of throwing it. */
export async function createWebGL2DeviceResult(
  options: WebGL2Options = {},
): Promise<Result<WebGL2Device>> {
  try {
    const device = await createWebGL2Device(options)
    return attempt(() => device)
  } catch (error) {
    return attempt((): WebGL2Device => {
      throw error
    })
  }
}
