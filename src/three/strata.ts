import type * as T from 'three/webgpu'
import {dot,int,texture,vec2,vec3} from 'three/tsl'

type V3=T.Node<'vec3'>

// Each packed sample has a linear tangent-plane slope in RG and the
// square root of relative luminance in B. Accumulate gradients, not normals.
export function strata(map: T.Texture, p: V3, weights: V3, layer?: number) {
  const sample = (coord: T.Node<'vec2'>) => {
    const field = texture(map, coord)
    return layer === undefined ? field : field.depth(int(layer))
  }
  const side = sample(p.zy)
  const cap = sample(vec2(p.x, p.z.negate()))
  const face = sample(p.xy)
  const gradient = vec3(0, side.g.sub(0.5), side.r.sub(0.5))
    .mul(weights.x)
    .add(vec3(cap.r.sub(0.5), 0, cap.g.oneMinus().sub(0.5)).mul(weights.y))
    .add(vec3(face.r.sub(0.5), face.g.sub(0.5), 0).mul(weights.z))
  const value = dot(vec3(side.b, cap.b, face.b), weights)
  return { gradient, value }
}
export function plane(map: T.Texture, p: V3) {
  const tile = texture(map, vec2(p.x, p.z.negate()))
  return { gradient: vec3(tile.r.sub(0.5), 0, tile.g.oneMinus().sub(0.5)), value: tile.b }
}
