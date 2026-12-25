// Tiny linear floating-point render target. Read the scalar used by the
// actual sunlight() node before shadow, BRDF, exposure or display mapping.
import * as T from 'three/webgpu'
import { float, textureLoad, ivec2, screenCoordinate, vec2, vec3, vec4 } from 'three/tsl'
import { noiseTile } from '../../../packages/engine/src/terrain'
import { diagnostics } from '../../../src/three/diagnostics'
import { highlandWeather } from '../../../src/three/weather'

export async function measure(samples, gl) {
  const gpu = new T.WebGPURenderer({ forceWebGL: gl })
  await gpu.init()
  try {
    const device = diagnostics(gpu, gl)
    const results = []
    for (const { world, points, sun, drift } of samples) {
      const data = new Float32Array(points.flatMap((p) => [...p, 1]))
      const position = new T.DataTexture(data, points.length, 1, T.RGBAFormat, T.FloatType)
      position.needsUpdate = true
      const noise = new T.DataTexture(noiseTile(world.seed), 512, 512)
      noise.wrapS = noise.wrapT = T.RepeatWrapping
      noise.magFilter = T.LinearFilter
      noise.minFilter = T.LinearMipmapLinearFilter
      noise.generateMipmaps = true
      noise.needsUpdate = true
      const q = textureLoad(position, ivec2(screenCoordinate.xy)).xyz
      const weather = highlandWeather(
        world,
        noise,
        vec3(0),
        q,
        vec3(0, 0, -1),
        float(1),
        vec3(...sun),
        float(1),
        vec2(drift, drift * 0.3),
        float(world.environment.clouds),
        float(world.environment.haze),
        vec3(0),
      )
      const target = new T.RenderTarget(points.length, 1, {
        type: T.FloatType,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: false,
      })
      const mat = new T.NodeMaterial()
      mat.fragmentNode = vec4(weather.sunlight(q), q.x, q.y, 1)
      try {
        gpu.setRenderTarget(target)
        new T.QuadMesh(mat).render(gpu)
        const a = await gpu.readRenderTargetPixelsAsync(target, 0, 0, points.length, 1)
        if (!(a instanceof Float32Array)) throw Error('Float32 readback required')
        results.push(
          points.map(([x, y], i) => {
            if (a[4 * i + 1] !== Math.fround(x) || a[4 * i + 2] !== Math.fround(y))
              throw Error('Position readback mismatch')
            return a[4 * i]
          }),
        )
      } finally {
        gpu.setRenderTarget(null)
        target.dispose()
        weather.dispose()
        position.dispose()
        noise.dispose()
        mat.dispose()
      }
    }
    return { device, results }
  } finally {
    await gpu.dispose()
  }
}
