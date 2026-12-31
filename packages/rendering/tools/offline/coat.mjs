// Reuse the actual material modules. Only the source points are supplied by the test.
// The camera is shifted two metres so the centre sample at (0,0,0) has a finite footprint.
import { render } from '@everlight/rendering'
import { field, point, surface } from '@everlight/rendering/material'
import { physicalMaterial } from '@everlight/rendering/offline'
import { input, pass, texture, wgsl, write } from '../../src/ir/build.ts'
import { defineFeature } from '../../src/ir/feature.ts'
import { linkMaterials } from '../../src/offline/material.ts'
import { dataOf, linkFrame } from '../../src/offline/frame.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'

const spot = physicalMaterial(
  'gradient',
  surface.of({
    roughness: field.remap(field.coordinate('z', point.world()), [-1, 1]),
  }),
  { doubleSided: true },
)
export const points = [
  ...[-0.5, 0, 0.5].map((z) => [0, 0, z, 0.125]),
  ...Array.from({ length: 61 }, (_, i) => [
    ((i % 8) - 4) / 16,
    (Math.floor(i / 8) - 3) / 8,
    ((i % 5) - 2) / 8,
    [0, 0.003, 0.007, 0.01, 0.015, 0.1][i % 6],
  ]),
]
const channels = points.map((a) => 'vec4f(' + a.map((n) => n.toFixed(7)).join(',') + ')').join(',\n')
const measure = defineFeature({
  id: 'coat.read',
  category: 'geometry',
  parameters: {},
  description: 'Evaluate a registered surface program at known world and rest points.',
  build: () => [
    texture('coat.rgb', { description: 'Linear base and roughness.', format: 'rgba32float' }),
    texture('coat.metal', { description: 'Metal and filter width.', format: 'rgba32float' }),
    pass.raster('coat.inspect', {
      description: 'Unlit material readback.',
      materials: 'opaque',
      effect: true,
      indices: 'scene.indices',
      cull: 'none',
      draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
      writes: [write('coat.rgb', { clear: [0, 0, 0, 0] }), write('coat.metal', { clear: [0, 0, 0, 0] })],
      program: {
        uses: ['field.values', 'scene.transforms', 'surface.types', 'surface.input', 'material.surface'],
        code: wgsl`
        @vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
          return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.5, 1.0);
        }
        struct Reading {
          @location(0) rgb: vec4f,
          @location(1) info: vec4f,
        }
        @fragment fn fragment(@builtin(position) at: vec4f) -> Reading {
          let samples = array<vec4f,${points.length}>(${channels});
          // Neighbour derivatives must not see an unrelated probe point.
          let src = samples[u32(at.x) >> 1u];
          let p = src.xyz - vec3f(0.0,0.0,2.0);
          let short_axis = view.pixelAngle * length(p);
          let sample_at = SurfaceInput(p, vec3f(0.0,1.0,0.0),vec4f(1.0,0.0,0.0,1.0),
            vec2f(0.0),vec4f(src.w,1.0,1.0,1.0),scene_instances[0].surface,0u,true,
            vec2f(0.0005,0.0),vec2f(0.0,0.0005),0.0005 * 0.0005 / short_axis);
          let data = material_surface(sample_at);
          return Reading(vec4f(data.albedo,data.roughness),vec4f(data.metallic,field_pixel(sample_at),src.w,1.0));
        }
      `,
      },
    }),
  ],
})
const width = 0.0005
export async function readCoat(renderer, index, reopen = (x) => x) {
  const type = ['steel', 'obsidian'][index]
  const rows = []
  for (const [i, dust] of [0.18, 0.6, 0.18].entries()) {
    const frame = reopen(scanFrame(index, { dust }))
    const { scene } = dataOf(frame)
    const link = linkFrame(frame)
    for (const name of i === 0 ? [type, 'gradient'] : [type]) {
      const test = name === 'gradient'
      const mesh = {
        id: 'triangle',
        positions: Float32Array.of(-1, -1, 0, 3, -1, 0, -1, 3, 0),
        normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
        indices: Uint32Array.of(0, 1, 2),
      }
      const environment = { ...scene.world.environment }
      delete environment['time.seconds']
      const world = {
        ...scene.world,
        environment,
        id: 'probes',
        revision: i + 1,
        meshes: [mesh],
        instances: [
          {
            id: 'sample',
            position: [0, 0, 0],
            mesh: mesh.id,
            surface: name,
          },
        ],
        surfaces: test
          ? [{ id: name, program: name }]
          : scene.world.surfaces.filter((s) => s.id === name),
      }
      const document = render.define('coat', scene.document, spot, measure())
      const camera = { ...scene.camera, position: [0, 0, 2], rotation: [0, 0, 0, 1], fov: 0.002 }
      const view = await renderer.view({
        id: 'coat.' + i + '.' + name,
        world,
        camera,
        size: [points.length * 2, 32],
        jitter: false,
        retain: true,
        document,
      })
      try {
        view.render({ time: frame.time, delta: 0, cut: true })
        const a = await view.capture('coat.rgb'),
          b = await view.capture('coat.metal')
        if (!(a.data instanceof Float32Array && b.data instanceof Float32Array))
          throw Error('Expected float surfaces')
        const gpu = points
          .slice(0, test ? 3 : points.length)
          .map((_, k) => [...a.data.slice(k * 8, k * 8 + 4), ...b.data.slice(k * 8, k * 8 + 4)])
        const shader = test ? linkMaterials(document, world, [], false) : link
        const cpu = points.slice(0, test ? 3 : points.length).map(([x, y, z, edgeM]) => {
          const p = [x, y, z]
          const s = shader.shade(
            { surface: world.surfaces[0], position: p, rest: p, edgeM, normal: [0, 1, 0], uv: [0, 0] },
            width,
          )
          return [...s.base, s.roughness, s.metallic]
        })
        rows.push({ name, dust, source: frame.sourceKey, cpu, gpu })
      } finally {
        view.dispose()
      }
    }
  }
  return { width, points, rows }
}
