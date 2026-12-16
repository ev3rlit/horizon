import * as T from 'three/webgpu'
import { ivec2, max, min, screenCoordinate, texture, uniform, vec2, vec4 } from 'three/tsl'
import { renderTo } from './render-state'

export function lastDepthLevel(width: number, height: number) {
  return Math.ceil(Math.log2(Math.max(width, height)))
}

// Occlusion requires the farthest value in each footprint. A single clear
// sample (sky) must prevent the block from occluding a visible object. Never
// average depth, or drop the last row/column of an odd-sized source.
export function depthReduction(source: T.Texture, reversed: boolean, level: number) {
  const input = texture(source)
  const limit = uniform(new T.Vector2())
  const base = screenCoordinate.floor().mul(2)
  const tap = (x: number, y: number) => input.load(ivec2(min(base.add(vec2(x, y)), limit))).r
  const far = reversed ? min : max
  const reduced = far(far(tap(0, 0), tap(1, 0)), far(tap(0, 1), tap(1, 1)))
  const material = new T.NodeMaterial()
  material.depthWrite = false
  material.depthTest = false
  material.fragmentNode = vec4(reduced, 0, 0, 1)
  const quad = new T.QuadMesh(material)
  const target = new T.RenderTarget(1, 1, {
    format: T.RedFormat,
    type: T.FloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer: false,
  })
  target.texture.name = 'depth-' + level
  return {
    target,
    draw(gpu: T.WebGPURenderer) {
      limit.value.set(source.width - 1, source.height - 1)
      target.setSize(Math.ceil(source.width / 2), Math.ceil(source.height / 2))
      renderTo(gpu, target, () => quad.render(gpu))
    },
    dispose() {
      material.dispose()
      target.dispose()
    },
  }
}
