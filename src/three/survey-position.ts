import {
  cameraProjectionMatrixInverse,
  cameraWorldMatrix,
  expression,
  float,
  Fn,
  positionWorld,
  screenUV,
  vec2,
  vec4,
} from 'three/tsl'
import type { Node, NodeBuilder } from 'three/webgpu'

// On long, almost edge-on facets, tiny differences in three independently
// interpolated world components can move a material boundary between draws.
// Use the pixel centre for the ray, and only the rasterizer's reciprocal W
// for depth. This does not sample a depth map or depend on the previous frame.
//
// r187 exposes fragment XY in TSL but omits W. Request the same builtin
// from the active backend so the WGSL and GLSL paths use the same maths.
export const surveyPosition = Fn((builder: NodeBuilder) => {
  // A visibility resolve draws a bounding box. Its reciprocal W belongs
  // to the box, while Three supplies the actual triangle in positionWorld.
  if ((builder.context as { getTextureGradient?: unknown }).getTextureGradient) return positionWorld
  const xy = (builder as NodeBuilder & { getFragCoord?: () => string }).getFragCoord?.()
  if (!xy?.endsWith('.xy')) return positionWorld
  const inverseW = expression(xy.slice(0, -2) + 'w', 'float') as unknown as Node<'float'>
  const ndc = screenUV.mul(vec2(2, -2)).add(vec2(-1, 1))
  const through = cameraProjectionMatrixInverse.mul(vec4(ndc, 0.5, 1))
  const eyeDepth = float(1).div(inverseW)
  const view = through.xyz.mul(eyeDepth.div(through.z.negate()))
  return cameraWorldMatrix.mul(vec4(view, 1)).xyz
})
