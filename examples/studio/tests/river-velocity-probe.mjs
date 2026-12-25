import * as T from 'three/webgpu'
import { outputStruct, screenUV, uniform, vec2, vec4 } from 'three/tsl'
import { noiseTile } from '../../../packages/engine/src/terrain.ts'
import { riverFlow, obstacle, currentSlopes } from '../../../src/three/river-flow.ts'
import { renderTo } from '../../../src/three/render-state.ts'

// Read the shader's actual velocity and wake rather than inferring motion
// from surface color. One pixel corresponds to one 25 cm simulation cell.
export async function probeVelocity(gpu) {
  const flow = riverFlow({
    render: { passes: { riverFlow: true } },
    terrain: {
      elevation: {
        focus: [0, 0],
        channelOffset: 0,
        alpine: { bench: { course: { heading: 90, width: 14 } } },
      },
    },
    water: { level: 0 },
  })
  const rock = new T.BoxGeometry(2, 2, 2)
  const bed = {
    positions: new Float32Array([-150, -1, -150, 150, -1, -150, -150, -1, 150, 150, -1, 150]),
  }
  const noise = new T.DataTexture(noiseTile(17), 512, 512)
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.minFilter = noise.magFilter = T.LinearFilter
  noise.needsUpdate = true
  const width = 128,
    height = 64
  const film = new T.NodeMaterial()
  film.depthTest = film.depthWrite = false
  const target = new T.RenderTarget(width, height, { count: 2, type: T.FloatType, depthBuffer: false })
  const quad = new T.QuadMesh(film)
  try {
    await flow.prepare(bed, [obstacle(rock, new T.Matrix4())])
    const t = uniform(0),
      speed = uniform(1),
      axis = uniform(new T.Vector2(-1, 0))
    const right = vec2(axis.y.negate(), axis.x)
    const p = screenUV.sub(0.5).mul(vec2(width / 4, height / 4))
    const { advection, wake, influence } = flow.sample(p, axis, right, speed)
    const slopes = currentSlopes(noise, p.negate(), advection, speed, t, wake)
    film.fragmentNode = outputStruct(vec4(advection, wake, influence), vec4(slopes, 0, 1))
    async function read(seconds, attachment = 0) {
      t.value = seconds
      renderTo(gpu, target, () => quad.render(gpu))
      return gpu.readRenderTargetPixelsAsync(target, 0, 0, width, height, attachment)
    }
    const sample = (data, x, y = 0) => {
      const row = gpu.coordinateSystem === T.WebGPUCoordinateSystem ? height / 2 + y : height / 2 - 1 - y
      const offset = 4 * (width * row + width / 2 + x)
      return Array.from(data.subarray(offset, offset + 4))
    }
    const difference = (a, b) => {
      let mean = 0,
        max = 0
      for (let i = 0; i < a.length; i += 4)
        for (let j = 0; j < 2; j++) {
          const d = Math.abs(a[i + j] - b[i + j])
          max = Math.max(max, d)
          mean += d
        }
      return { mean: mean / (width * height * 2), max }
    }
    const forward = await read(0)
    const start = await read(0, 1)
    const period = await read(0.82, 1)
    const step = await read(0.82 + 1 / 60, 1)
    const near = await read(0.82001, 1)
    const repeat = await read(0, 1)
    axis.value.set(1, 0)
    const reverse = await read(0)
    axis.value.set(0, 1)
    const across = await read(0)
    axis.value.set(-1, 0)
    speed.value = 0
    const still = await read(0)
    const stopped = difference(await read(0, 1), await read(1.63, 1))
    return {
      ...flow.stats,
      upstream: sample(forward, -5),
      downstream: sample(forward, 4),
      open: sample(forward, -52),
      dry: sample(forward, 0),
      top: sample(forward, -6, -4),
      bottom: sample(forward, -6, 3),
      back: [sample(reverse, -5), sample(reverse, 4)],
      across: sample(across, 4),
      still: sample(still, 4),
      stopped,
      period: difference(start, period),
      step: difference(period, step),
      smallStep: difference(period, near),
      repeat: difference(start, repeat),
    }
  } finally {
    flow.dispose()
    target.dispose()
    film.dispose()
    noise.dispose()
    rock.dispose()
  }
}
