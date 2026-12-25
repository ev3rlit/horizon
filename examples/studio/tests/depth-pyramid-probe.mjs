import * as T from 'three/webgpu'
import { depthReduction, lastDepthLevel } from '../../../src/three/depth-pyramid.ts'
import { diagnostics } from '../../../src/three/diagnostics.ts'

// A CPU oracle scans each original footprint independently. This catches both
// lost edge texels and errors that would otherwise propagate between levels.
export async function depthProbe(forceWebGL) {
  const gpu = new T.WebGPURenderer({ canvas: document.querySelector('canvas'), forceWebGL })
  await gpu.init()
  const device = diagnostics(gpu, forceWebGL)
  const results = []
  try {
    for (const reversed of [false, true]) {
      for (const [w, h] of [
        [1, 1],
        [1, 17],
        [19, 1],
        [2, 2],
        [7, 5],
        [16, 12],
        [65, 33],
        [128, 47],
      ]) {
        const pixels = Float32Array.from({ length: w * h }, (_, i) => (((i * 43 + 17) % 251) + 1) / 256)
        // A clear pixel in the last footprint must survive every reduction.
        pixels[pixels.length - 1] = reversed ? 0 : 1
        const source = new T.DataTexture(pixels, w, h, T.RedFormat, T.FloatType)
        source.needsUpdate = true
        const steps = []
        let checked = 0
        try {
          let texture = source
          for (let level = 1; level <= lastDepthLevel(w, h); level++) {
            const step = depthReduction(texture, reversed, level)
            steps.push(step)
            step.draw(gpu)
            const { width, height } = step.target
            const block = 2 ** level
            if (width !== Math.ceil(w / block) || height !== Math.ceil(h / block))
              throw Error('depth extent')
            const actual = await gpu.readRenderTargetPixelsAsync(step.target, 0, 0, width, height)
            if (actual.length !== width * height)
              throw Error('depth channels ' + actual.length + ' vs ' + width * height)
            for (let y = 0; y < height; y++)
              for (let x = 0; x < width; x++) {
                let far = reversed ? 1 : 0
                for (let j = y * block; j < Math.min((y + 1) * block, h); j++)
                  for (let i = x * block; i < Math.min((x + 1) * block, w); i++)
                    far = (reversed ? Math.min : Math.max)(far, pixels[j * w + i])
                const index = (device.api === 'WebGL 2' ? height - 1 - y : y) * width + x
                if (actual[index] !== far)
                  throw Error(
                    `${device.api} ${w}×${h} reverse=${reversed} z${level} at ${x},${y}: ${actual[index]} != ${far}`,
                  )
                checked++
              }
            texture = step.target.texture
          }
          if (texture.width !== 1 || texture.height !== 1) throw Error('missing terminal level')
          results.push({ w, h, reversed, levels: steps.length, checked })
        } finally {
          for (const step of steps) step.dispose()
          source.dispose()
        }
      }
    }
    return { device, results }
  } finally {
    await gpu.dispose()
  }
}
