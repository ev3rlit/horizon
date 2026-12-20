import * as T from 'three/webgpu'
import {
  Fn,
  float,
  instanceIndex,
  screenUV,
  texture,
  textureStore,
  uint,
  uvec2,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'

type S = T.Node<'float'>
type V2 = T.Node<'vec2'>
type V3 = T.Node<'vec3'>

// The key is the intersection of a solar ray with the cloud base. One
// projection works for the whole glacial basin, including the mirror and
// the fog. A rational map keeps fine texels around the survey and covers
// the outer ridges without either a repeating shadow or a hard tile edge.
export function cloudShadow(
  gpu: T.WebGPURenderer | undefined,
  focus: [number, number],
  base: number,
  top: number,
  sun: V3,
  extinction: number,
  sample: (q: V3, footprint: S) => S,
) {
  const side = 384
  const span = top - base
  const center = vec2(...focus)
  const slope = sun.xz.div(sun.y.max(0.12))
  const scale = 6540
  const stride = float(span / 8).div(sun.y.max(0.12))
  function columns(uv: V2) {
    const delta = uv.mul(2).sub(1)
    const entry = center.add(delta.mul(scale).div(delta.abs().oneMinus().max(0.0001)))
    const q = vec3(entry.x, base, entry.y)
    const footprint = stride.mul(0.38)
    const section = (index: number) => {
      const tap = (t: number) => sample(q.add(sun.mul(stride.mul(t))), footprint)
      return tap(index + 0.5)
        .add(tap(index + 1.5))
        .mul(stride)
        .mul(extinction)
    }
    // Local optical thickness of four slabs, stored bottom to top.
    return vec4(section(0), section(2), section(4), section(6))
  }
  const field = gpu ? new T.StorageTexture(side, side) : undefined
  if (field) {
    field.type = T.HalfFloatType
    field.magFilter = field.minFilter = T.LinearFilter
    field.name = 'Cloud optical depth'
  }
  const quad = field ? undefined : new T.RTTNode(columns(screenUV), side, side, { depthBuffer: false })
  const program = field
    ? Fn(() => {
        const pixel = uvec2(instanceIndex.mod(uint(side)), instanceIndex.div(uint(side)))
        textureStore(field, pixel, columns(vec2(pixel).add(0.5).div(side)))
      })()
        .compute(side * side)
        .setName('Cloud optical depth')
    : undefined
  let previous: readonly number[] | undefined
  return {
    depth(q: V3) {
      const xz = q.xz.add(slope.mul(float(base).sub(q.y))).sub(center)
      const uv = xz.div(xz.abs().add(scale)).mul(0.5).add(0.5)
      const column = field ? texture(field, uv).level(float(0)) : quad!.sample(uv).level(float(0))
      const h = q.y.sub(base).mul(4 / span)
      const weight = vec4(1, 2, 3, 4).sub(h).saturate()
      return column.dot(weight)
    },
    update(inputs: readonly number[]) {
      if (!gpu || !program || previous?.every((v, i) => v === inputs[i])) return
      previous = undefined
      gpu.compute(program)
      previous = inputs
    },
    dispose() {
      program?.dispose()
      field?.dispose()
      quad?.dispose()
    },
  }
}
