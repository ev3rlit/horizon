import * as T from 'three/webgpu'
import { textureLoad, ivec2, screenCoordinate, vec4 } from 'three/tsl'
import { mistPath } from '../../../src/three/mist'
import { diagnostics } from '../../../src/three/diagnostics'

// Evaluate the same TSL expressions as the weather shader. The 1D target
// contains no color mapping or geometry. Each column is one finite ray.
export async function exercise(rays, gl) {
  const gpu = new T.WebGPURenderer({ forceWebGL: gl })
  await gpu.init()
  const n = rays.length
  const data = new Float32Array(rays.flatMap(([a, b]) => [a, b, 0, 1]))
  const source = new T.DataTexture(data, n, 1, T.RGBAFormat, T.FloatType)
  source.needsUpdate = true
  const ends = textureLoad(source, ivec2(screenCoordinate.xy))
  const path = mistPath(ends.r, ends.g)
  const out = new T.RenderTarget(n, 1, {
    type: T.FloatType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
    depthBuffer: false,
  })
  const read = async (node) => {
    const mat = new T.NodeMaterial()
    mat.fragmentNode = node
    const quad = new T.QuadMesh(mat)
    try {
      gpu.setRenderTarget(out)
      quad.render(gpu)
      const result = await gpu.readRenderTargetPixelsAsync(out, 0, 0, n, 1)
      if (!(result instanceof Float32Array)) throw new Error('Float32 readback required')
      return Array.from(result)
    } finally {
      mat.dispose()
    }
  }
  try {
    const weights = await read(vec4(path.weight, ends.r, ends.g, 1))
    const taps = await read(vec4(...[0.125, 0.375, 0.625, 0.875].map(path.sample)))
    return {
      device: diagnostics(gpu, gl),
      traces: rays.map((_, i) => ({
        a: weights[4 * i + 1],
        b: weights[4 * i + 2],
        weight: weights[4 * i],
        taps: taps.slice(4 * i, 4 * i + 4),
      })),
    }
  } finally {
    gpu.setRenderTarget(null)
    out.dispose()
    source.dispose()
    await gpu.dispose()
  }
}
