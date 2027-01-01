import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { boxMesh, type Light } from '../../src/host'
import { render, type Document } from '../../src/index'
import * as lighting from '../../src/lighting'
import { freezeFrame } from '../../src/offline/frame'
import * as radiance from '../../src/radiance/renderer'
import { lit } from './lighting.world'

// An exact visibility fixture isolates the per-light shortcut from depth bias,
// atlas resolution and tile scheduling. Only the point light reaches the wall.
const shutter = render.feature(
  'test.shutter',
  {
    category: 'debug',
    description: 'Opaque between the panel and the receiver.',
  },
  render.module('test.shutter', {
    fills: 'light.visibility',
    uses: ['scene.lightSamples'],
    description: 'Hide the rectangle only.',
    code: render.wgsl`
    fn light_visibility(light: u32, p: vec3f, n: vec3f) -> f32 {
      return select(1.0, 0.0, scene_lights[light].category == 3u);
    }
  `,
  }),
)

const steady: Light = {
  id: 'steady',
  kind: 'point',
  position: [0, 0, 0],
  color: [1, 1, 1],
  range: 100,
  candela: 160,
}
function split(n: number) {
  const pitch = 0.08 / n
  return Array.from(
    { length: n * n },
    (_, i) =>
      radiance.panel({
        id: 'piece.' + i,
        position: [((i % n) + 0.5) * pitch - 0.04, (Math.floor(i / n) + 0.5) * pitch - 0.04, 0],
        width: pitch,
        height: pitch,
        direction: [0, 0, -1],
        right: [1, 0, 0],
        range: 100,
        luminance: [3125, 3125, 3125],
      }).light,
  )
}

async function run(backend: 'webgpu' | 'webgl2') {
  const canvas = document.querySelector('canvas')!
  canvas.width = canvas.height = 65
  const device =
    backend === 'webgpu'
      ? await createWebGPUDevice({ canvas, debug: true })
      : await createWebGL2Device({ canvas, debug: true })
  const session = radiance.session(device, { retain: true })
  try {
    const frame = freezeFrame(
      {
        document: lit('shutter'),
        world: {
          id: 'lab',
          revision: 1,
          environment: {},
          textures: [],
          meshes: [boxMesh('box')],
          surfaces: [
            { id: 'wall', program: 'standard', baseColor: [1, 1, 1, 1], roughness: 1, metallic: 0 },
          ],
          instances: [
            { id: 'wall', surface: 'wall', mesh: 'box', position: [0, 0, -4.25], scale: [6, 6, 0.5] },
          ],
          lights: [steady],
        },
        camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 },
        size: [65, 65],
      },
      { time: 0 },
    )
    const sample = async (policy: Document, lights: readonly Light[]) => {
      const { done, report } = await session.draw(frame, policy, radiance.bindings(lights))
      await done
      const { width, height, channels, data } = await session.view!.capture('scene.color')
      if (width !== 65 || height !== 65) throw Error('Non-native readback')
      return {
        value: data[(32 * width + 32) * channels],
        missing: report.metrics['render.shadow.lights.unavailable'],
      }
    }
    const direct = radiance.policy()
    const masked = render.define('field', direct, shutter)
    const previous = render.define('original', lighting.direct(), shutter)
    const lights = [steady, ...split(8)]
    const reference = (await sample(direct, [steady])).value
    const open = (await sample(direct, lights)).value / reference
    const control = (await sample(previous, lights)).value / reference
    const blocked: number[] = []
    for (const n of [1, 2, 8]) {
      const rows = [steady, ...split(n)]
      for (const ordered of [rows, rows.slice().reverse()])
        blocked.push((await sample(masked, ordered)).value / reference)
    }
    const fallback = await sample(radiance.policy({ shadows: 1 }), lights)
    return {
      reference,
      open,
      control,
      blocked,
      missing: fallback.missing,
      fallback: fallback.value / reference,
    }
  } finally {
    session.dispose()
  }
}
export type Scope = { radianceVisibility: typeof run }
;(globalThis as unknown as Scope).radianceVisibility = run
