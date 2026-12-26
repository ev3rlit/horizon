import { extent, feature, lifetime, pass, render, texture, wgsl, write } from '@everlight/rendering'
import type { Device, Pixels } from '@everlight/rendering/device'
import { frame, present, simpleToneMap, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'

const names = ['nearest', 'next', 'edge'] as const
type Output = (typeof names)[number]
const tolerance = 1e-5

// With zero jitter the centre of this cell is nearest. Since |x| > |y| > |z|
// relative to that centre, the second point is exactly one step along x.
function reference(i: number) {
  const x = ((i % 4) * 2 - 3) / 8
  const y = i & 4 ? 1 / 16 : -1 / 16
  const z = i & 8 ? 1 / 32 : -1 / 32
  const other = x - Math.sign(x)
  const a = Math.hypot(x, y, z)
  const b = Math.hypot(other, y, z)
  return {
    nearest: [x, y, z, a],
    next: [other, y, z, b],
    edge: [(other / b - x / a) / 2, (y / b - y / a) / 2, (z / b - z / a) / 2, (b - a) / 2],
  }
}

function probe(outputs: readonly Output[]) {
  const values = { nearest: 'c.nearest', next: 'c.next', edge: 'vec4f(e.gradient, e.value)' }
  return pass.image('cells.read.' + outputs[0], {
    effect: true,
    writes: outputs.map((name) => write('cells.' + name, { as: 'out_' + name })),
    program: {
      uses: ['field.noise'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let f = vec3f(0.125 + 0.25 * f32(id.x),
            0.4375 + 0.125 * f32(id.y % 2u), 0.46875 + 0.0625 * f32(id.y / 2u));
          let at = Point(vec3i(0), f, vec3f(1.0),
            mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0), 0.0001, 0u);
          let c = cells_find(at, 1.0, 0.0, 5u);
          let e = cells_edge(c);
          return Out(${outputs.map((name) => values[name]).join(', ')});
        }
      `,
    },
  })
}

function compare(name: Output, pixels: Pixels | null) {
  const expected = Array.from({ length: 16 }, (_, i) => reference(i)[name])
  if (!pixels) return { expected, actual: null, error: null }
  if (pixels.width !== 4 || pixels.height !== 4 || pixels.channels !== 4 || pixels.data.length !== 64)
    throw Error('Wrong cell readback size for ' + name)
  let error = 0
  const actual = expected.map((row, i) =>
    row.map((value, j) => {
      const read = pixels.data[4 * i + j]
      if (!Number.isFinite(read)) throw Error('Non-finite cell readback for ' + name)
      error = Math.max(error, Math.abs(read - value))
      return read
    }),
  )
  return { expected, actual, error }
}

/** Read both ranked candidates and their half-distance difference at 16 non-tied positions. */
export async function cells(device: Device, capture: boolean) {
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  try {
    // Three rgba32float targets use 48 bytes. Default 32-byte raster devices need two passes.
    const { colorBytes, colorAttachments } = device.capabilities.limits
    const groups =
      colorBytes >= 48 && colorAttachments >= 3 ? [names] : [names.slice(0, 2), names.slice(2)]
    const document = render.define(
      'cells',
      sceneData({ textureSize: 4 }),
      frame(),
      surfaces(),
      feature(
        'cells.probe',
        { category: 'debug', description: 'Compare lattice distances and the edge gradient.' },
        names.map((name) =>
          texture('cells.' + name, {
            format: 'rgba32float',
            size: extent.fixed(4, 4),
            lifetime: lifetime.frame(),
          }),
        ),
        groups.map(probe),
        pass.image('cells.black', {
          writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
          program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(0.0)); }',
        }),
      ),
      simpleToneMap(),
      present(),
    )
    const view = await renderer.view({
      id: 'cells',
      document,
      world: {
        id: 'empty',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        lights: [],
        environment: {},
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
      size: [4, 4],
    })
    view.render({ time: 0, delta: 0 })
    await device.idle()
    const read = async (name: Output) =>
      compare(name, capture ? await view.capture('cells.' + name) : null)
    const nearest = await read('nearest')
    const next = await read('next')
    const edge = await read('edge')
    const passed = capture ? [nearest, next, edge].every((v) => v.error! <= tolerance) : null
    return { tolerance, samples: 16, targets: groups.map((g) => g.length), passed, nearest, next, edge }
  } finally {
    renderer.dispose()
  }
}
