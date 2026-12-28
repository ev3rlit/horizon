import { wgsl } from '@everlight/rendering'
export const innerLeafRange = 3.35
export const outerLeafRange = 5.65
export const budShape = wgsl`
fn budWeight(root:vec3f,anchor:vec3f,sc:vec2f,h:f32,w:f32)->f32 {
  let p=root+vec3f((anchor.x*sc.x-anchor.z*sc.y)*w,(anchor.y-.02)*h,(anchor.z*sc.x+anchor.x*sc.y)*w);
  return 1.-smoothstep(${innerLeafRange},${outerLeafRange},length(p));
}
`
