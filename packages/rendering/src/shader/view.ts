import type { ValueType } from '../ir/types'

/** Every program sees `view`. World positions reach shaders relative to `view.cell` and
 * `view.origin`, so 32-bit floats stay exact however far the camera travels:
 * `vec3f(cell - view.cell) * 1024.0 + (local - view.origin)`. The camera itself is at 0.
 * Matrices are column major, right handed, y up, and look down -z. */
export const viewFields = [
  ['viewProjection', 'mat4x4f', 'relative world -> clip, with jitter'],
  ['inverseViewProjection', 'mat4x4f', 'clip -> relative world, with jitter'],
  ['stableViewProjection', 'mat4x4f', 'relative world -> clip, without jitter'],
  ['previousViewProjection', 'mat4x4f', 'current relative world -> previous clip, without jitter'],
  ['view', 'mat4x4f', 'relative world -> view'],
  ['projection', 'mat4x4f', 'view -> clip, with jitter'],
  ['cell', 'vec3i', 'grid cell of the camera; one cell is 1024 m'],
  ['frame', 'u32', 'frames since the view was made'],
  ['origin', 'vec3f', 'camera position inside its cell, m'],
  ['time', 'f32', 'view time, s, wrapped at 3600'],
  ['forward', 'vec3f', 'unit view direction'],
  ['delta', 'f32', 'time since the previous frame, s'],
  ['previousOffset', 'vec3f', 'camera movement since the previous frame, m'],
  ['near', 'f32', 'near plane in m, finite far for orthographic views'],
  ['renderSize', 'vec2f', 'rendered pixels'],
  ['outputSize', 'vec2f', 'shown pixels'],
  ['jitter', 'vec2f', 'offset of this frame in UV'],
  ['previousJitter', 'vec2f', 'offset of the previous frame in UV'],
  ['exposure', 'f32', 'multiplies scene radiance before tone mapping'],
  ['pixelAngle', 'f32', 'metres per rendered pixel at 1 m, constant for orthographic views'],
  ['historyValid', 'u32', '0 on the first frame and after a cut'],
  ['seed', 'u32', 'changes every frame; equal in equal captures'],
] as const satisfies readonly (readonly [string, ValueType, string])[]

/** Size of a world cell in metres. A power of two keeps `local` exact. */
export const cellSize = 1024

/** Texels per row of the RGBA32UI texture that stands for a read-only buffer in GLSL.
 * u32 word `w` of the buffer is component `w & 3` of texel `t = w >> 2`, at
 * `ivec2(t % bufferTextureWidth, t / bufferTextureWidth)`. Elements are not padded. */
export const bufferTextureWidth = 2048
