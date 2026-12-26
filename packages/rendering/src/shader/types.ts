import type { Format, Id, Sampler, Slot, Module, Uniform, ValueType } from '../ir/types'
import { bufferTextureWidth } from './view'

/** Where a value sits in a uniform block. WGSL uniform layout and std140 agree for the
 * types that `ValueType` allows, so one layout serves every backend. */
export type LayoutField = Readonly<{ name: string; type: ValueType; offset: number; size: number }>
export type Layout = Readonly<{ size: number; fields: readonly LayoutField[] }>

export type Binding =
  | Readonly<{ kind: 'view' }>
  /** The uniforms of the pass and its modules, as the variable `u`. `layout` holds only the
   * fields the program uses. `values` covers the declared ones; the host adds the rest:
   * `part_origin` and `part_size` (vec3u, texels of an image pass to compute this frame;
   * z is the slice or layer, also when a fragment program draws just that one),
   * `target_size` (vec3u, rendered size of an image pass), `valid_<as>` (u32, 0 or 1),
   * `mix_<as>` and `scale_<as>` (f32). */
  | Readonly<{ kind: 'uniforms'; layout: Layout; values: Readonly<Record<string, Uniform>> }>
  /** `draw.index`, set again for every record of an indirect draw. */
  | Readonly<{ kind: 'draw' }>
  | Readonly<{
      kind: 'texture'
      name: string
      /** Index into `PlannedPass.reads`, and which copy of the resource it shows. */
      read: number
      copy: 'current' | 'previous' | 'next'
      shape: '2d' | '2d-array' | '3d' | 'cube'
      sample: 'float' | 'unfilterable' | 'uint' | 'depth' | 'compare'
    }>
  | Readonly<{ kind: 'sampler'; name: string; sampler: Sampler }>
  /** Read-only buffer. GLSL reads it from a texture of `words` u32 texels per element. */
  | Readonly<{ kind: 'buffer'; name: string; read: number; words: number }>
  | Readonly<{ kind: 'storageBuffer'; name: string; write: number }>
  | Readonly<{
      kind: 'storageTexture'
      name: string
      write: number
      format: Format
      shape: '2d' | '2d-array' | '3d'
    }>

export type SourceLine = Readonly<{ origin: Id; line: number }>

export type Source = Readonly<{
  code: string
  /** Origin of every line of `code`, so that a compiler message can name a module. */
  lines: readonly (SourceLine | null)[]
}>

/** A combined GLSL sampler and the texture and sampler bindings it stands for. A read-only
 * buffer is listed too: `texture` is the name of its binding and `sampler` is null. Without
 * a sampler only texels are fetched: use nearest filtering and no comparison. */
export type CombinedSampler = Readonly<{ uniform: string; texture: string; sampler: string | null }>

export type LinkedProgram = Readonly<{
  key: string
  label: string
  stages: readonly ('vertex' | 'fragment' | 'compute')[]
  /** `@binding` equals the index here, in `@group(0)`. Both languages use this list. */
  bindings: readonly Binding[]
  /** Module and slot ids that ended up in the program. */
  modules: readonly Id[]
  wgsl?: Readonly<{
    source: Source
    entries: Readonly<Partial<Record<'vertex' | 'fragment' | 'compute', string>>>
  }>
  glsl?: Readonly<{ vertex: Source; fragment: Source; samplers: readonly CombinedSampler[] }>
}>

/** What a device must know to run the GLSL of a `LinkedProgram`.
 * - Positions are flipped in the vertex shader, so triangles that are counter-clockwise in
 *   the document are clockwise in the framebuffer: set `frontFace(CW)`. `gl_FrontFacing`
 *   and culling then agree with WebGPU.
 * - Depth is remapped from [0,1] to [-1,1] unless the device replaces `depthRemap` by
 *   `depthDirect` in the vertex source, after `clipControlEXT(LOWER_LEFT, ZERO_TO_ONE)`.
 * - `@interpolate(flat)` takes the first vertex in WebGPU; GL needs
 *   `provokingVertexWEBGL(FIRST_VERTEX_CONVENTION)` for the same. */
export const glsl = {
  /** Names of the std140 uniform blocks. */
  viewBlock: 'ViewBlock',
  uniformsBlock: 'UniformsBlock',
  /** A plain `uint` uniform that stands for `draw.index`. */
  drawIndex: 'draw_index',
  /** Texels per row of the RGBA32UI texture that holds a buffer. Four u32 words per texel,
   * tightly packed: word w is in texel w >> 2. */
  bufferRow: bufferTextureWidth,
  depthRemap: '#define DEPTH_ZERO_TO_ONE 0',
  depthDirect: '#define DEPTH_ZERO_TO_ONE 1',
} as const

/** Shader text with everything it can call. Implemented by `linkProgram`. */
export type ProgramLibrary = Readonly<{ modules: readonly Module[]; slots: readonly Slot[] }>
