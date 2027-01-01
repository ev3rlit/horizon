/** What a package needs to add a graphics backend: the interface of a device, the programs and
 * commands it gets, the checks and helpers that all devices share, and a device that only records.
 *
 * A backend implements `Device` and is handed to `createRenderer`. It picks the shader language it
 * is given with `Device.language`. The linker prints WGSL and GLSL ES 3.00; another language is an
 * addition to the shader package, because it has to translate the checked program.
 * @module
 */
export * from './device/shared'
export {
  createRecordingDevice,
  recordingCapabilities,
  type RecordedBinding,
  type RecordedCommand,
  type RecordedDraw,
  type RecordedTarget,
  type RecordingDevice,
  type RecordingOptions,
} from './device/recording'
export type * from './device/types'
export type * from './shader/types'
export { packUniforms, viewLayout, type PackValue } from './shader/layout'
export { spatialCounter, type CounterAccess, type CountOptions } from './device/spatial-analysis'

export {
  displayTrace,
  timingBook,
  type DisplayTrace,
  type DisplayCost,
  type TimingBook,
} from './device/display'
