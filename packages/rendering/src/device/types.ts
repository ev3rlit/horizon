import type { Blend, Capabilities, Format, RasterPass, Sampler } from '../ir/types'
import type { LinkedProgram } from '../shader/types'

/** The whole surface a graphics backend has to offer. The host decides what runs and
 * when; a device only allocates, encodes and reports. Rows start at the top and depth is
 * 1 at the near plane on every device. */

export type TextureDescription = Readonly<{
  label: string
  format: Format
  shape: '2d' | '2d-array' | '3d' | 'cube'
  width: number
  height: number
  depth: number
  mips: number
  /** Image passes may write it from a compute shader. */
  store: boolean
  render: boolean
}>
export type BufferDescription = Readonly<{
  label: string
  bytes: number
  /** Elements and u32 words per element, for devices that read buffers from textures. */
  words: number
  usage: readonly ('vertex' | 'index' | 'indirect' | 'storage')[]
}>
export interface DeviceTexture {
  readonly description: TextureDescription
  readonly bytes: number
}
export interface DeviceBuffer {
  readonly description: BufferDescription
}

export type PipelineDescription = Readonly<{
  program: LinkedProgram
  /** Colour formats in the order of `Out`. */
  targets: readonly Readonly<{ format: Format; blend?: Blend }>[]
  raster?: Readonly<{
    depth?: Readonly<{ format: Format }> &
      Pick<NonNullable<RasterPass['depth']>, 'write' | 'compare' | 'bias'>
    cull: 'back' | 'front' | 'none'
    topology: NonNullable<RasterPass['topology']>
    /** Strides and offsets in bytes, already resolved from the buffer layouts. */
    vertices: readonly Readonly<{
      stride: number
      step: 'vertex' | 'instance'
      attributes: readonly Readonly<{ location: number; offset: number; type: string }>[]
    }>[]
  }>
}>
export interface DevicePipeline {
  readonly description: PipelineDescription
}

/** One mip, or one layer or slice, of a texture. */
export type Target = Readonly<{ texture: DeviceTexture; mip: number; layer: number }>
export type Bound =
  | Readonly<{ kind: 'uniform'; bytes: Uint8Array }>
  | Readonly<{ kind: 'texture'; texture: DeviceTexture; mip?: number }>
  | Readonly<{ kind: 'sampler'; sampler: Sampler }>
  | Readonly<{ kind: 'buffer'; buffer: DeviceBuffer }>
  | Readonly<{ kind: 'storageTexture'; target: Target }>
export type Rect = Readonly<{ x: number; y: number; width: number; height: number }>

/** Index buffers hold u32. A record of an indirect draw has five words when it is indexed and
 * four otherwise. `draw.index` is the position in `args`, so it starts at `first`. */
export type DeviceDraw =
  | Readonly<{ kind: 'vertices'; count: number; instances: number }>
  | Readonly<{ kind: 'indexed'; count: number; first: number; instances: number }>
  | Readonly<{ kind: 'indirect'; args: DeviceBuffer; first: number; count: number; indexed: boolean }>

export type RasterWork = Readonly<{
  label: string
  colors: readonly (Target &
    Readonly<{ load: 'clear' | 'load' | 'discard'; clear?: readonly number[] }>)[]
  depth?: Target & Readonly<{ load: 'clear' | 'load'; clear: number; write: boolean }>
  viewport: Rect
  /** Limits a pass to one part of its target, for work spread over frames. `discard` keeps
   * the rest of the target, `clear` does not. */
  scissor?: Rect
  batches: readonly Readonly<{
    pipeline: DevicePipeline
    /** Same length and order as `program.bindings`. The device fills in `draw` itself. */
    bindings: readonly (Bound | null)[]
    vertices: readonly DeviceBuffer[]
    indices?: DeviceBuffer
    draw: DeviceDraw
  }>[]
}>
export type ComputeWork = Readonly<{
  label: string
  pipeline: DevicePipeline
  bindings: readonly (Bound | null)[]
  workgroups: readonly [number, number, number] | Readonly<{ buffer: DeviceBuffer; offset: number }>
}>

export interface Encoder {
  raster(work: RasterWork): void
  compute(work: ComputeWork): void
  copyTexture(from: Target, to: Target, width: number, height: number, layers?: number): void
  copyBuffer(from: DeviceBuffer, to: DeviceBuffer, bytes: number): void
  /** Resolves some frames later without stalling the GPU. Colours are decoded as a shader
   * reads them, so sRGB becomes linear. A buffer is read as a whole. */
  read(from: Target | DeviceBuffer, region?: Rect): Promise<Pixels>
  /** Draws a texture onto the canvas of the device. Values are display encoded already. With
   * `to` it covers only that part of the canvas and keeps what the same task drew elsewhere. */
  present(from: DeviceTexture, to?: Rect): void
  /** Submit earlier commands without closing the logical frame or resolving its timers. */
  submitPending?(): void
  submit(): void
}
export type Pixels = Readonly<{
  width: number
  height: number
  /** Four channels per texel for colour, one for depth, raw words for a buffer. */
  channels: number
  data: Float32Array | Uint32Array
}>

export type PassTiming = Readonly<{
  label: string
  /** Null when the device cannot measure passes. Never a CPU time in disguise. */
  milliseconds: number | null
  /** Passes may overlap on tiled GPUs, so these must be merged and not added up. */
  begin: number
  end: number
}>
export type FrameTiming = Readonly<{
  frame: number
  /** Union of all passes, or null without a GPU timer. */
  gpu: number | null
  passes: readonly PassTiming[]
}>

/** A single submission's GPU measurement, reported with the number passed to
 * `Device.begin`. A missing measurement has a null GPU time and a reason.
 * Reports may arrive out of order, including after a later frame was measured. */
export type TimingObservation = FrameTiming &
  Readonly<{
    missing?: 'unsupported' | 'saturated' | 'disjoint' | 'lost' | 'incomplete' | 'range'
    /** Raw WebGL elapsed query and host interval through collection. Diagnostic only, even when rejected. */
    elapsed?: Readonly<{ nanoseconds: number; collectionMs: number; passCount?: number }>
    /** First measured pass time on this WebGPU queue. Decimal ns preserve the full u64
     * across JSON boundaries. Never compare origins from different devices or generations. */
    originNs?: string
    /** Host interval from WebGPU submission to mapping the query readback. */
    collectionMs?: number
  }>

export interface Device {
  readonly capabilities: Capabilities
  readonly language: 'wgsl' | 'glsl'
  createTexture(description: TextureDescription): DeviceTexture
  /** `data` is tightly packed, rows from the top. */
  writeTexture(to: Target, region: Rect, data: ArrayBufferView): void
  createBuffer(description: BufferDescription): DeviceBuffer
  /** Uploads during a frame are seen by the passes encoded after them and by no other. */
  writeBuffer(buffer: DeviceBuffer, offset: number, data: ArrayBufferView): void
  /** Rejects with a `DeviceFault` that names the module and line at fault. */
  createPipeline(description: PipelineDescription): Promise<DevicePipeline>
  release(resource: DeviceTexture | DeviceBuffer | DevicePipeline): void
  /** Sets the size of the canvas. Does nothing on a device without one. */
  resize(width: number, height: number): void
  /** Starts a frame. An earlier frame that was not submitted is dropped. Throws GPU errors
   * that were reported since the last frame. */
  begin(frame: number): Encoder
  /** Single elapsed query over synchronous submissions on backends without a queue clock. */
  measureGroup?<T>(draw: () => T): { value: T; query: number }
  /** The newest finished measurement, or null. */
  timing(): FrameTiming | null
  /** Resolves when all submitted work is done. */
  idle(): Promise<void>
  /** Resolves with the reason when the device is gone. All its handles are dead then. */
  readonly lost: Promise<string>
  dispose(): void
}
