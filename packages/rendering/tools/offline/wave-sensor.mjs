// A measurement surface bound to the authored clock and actual spatial slot.
// Pixel readback, with no CPU value supplied to the shader.
import { render } from '@everlight/rendering'
import { surface, field, color } from '@everlight/rendering/material'
import { captureFrame, physicalMaterial } from '@everlight/rendering/offline'
import { input, pass, texture, wgsl, write } from '../../src/ir/build.ts'
import { defineFeature } from '../../src/ir/feature.ts'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { recompose } from './recompose.mjs'

const screen = physicalMaterial(
  'detector',
  surface.with(surface.of({ color: [0, 0, 0], roughness: 1 }), {
    emissive: color.scale([1, 1, 1], field.slot('survey.front')),
  }),
  { doubleSided: true },
)
export function sensor(index, edit, reopen = false) {
  const radius = [64, 80, 64][edit],
    weight = [0.66, 1, 0.66][edit]
  const original = scanFrame(index, { radius, weight })
  const { scene } = captureFrame(reopen ? recompose(original) : original)
  const { environment } = scene.world
  delete environment['time.seconds']
  const mesh = {
    id: 'receiver',
    positions: Float32Array.of(-1024, -1024, 0, 1024, -1024, 0, 0, 1024, 0),
    indices: Uint32Array.of(0, 1, 2),
    normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
    uvs: Float32Array.of(0, 0, 1, 0, 0.5, 1),
  }
  const document = render.define('sensor', scene.document, screen)
  const world = {
    id: 'receiver',
    revision: 1,
    environment,
    meshes: [mesh],
    surfaces: [{ id: 'photocell', program: 'detector' }],
    instances: [{ id: 'strip', mesh: mesh.id, surface: 'photocell', position: [0, 0, index ? 0 : -60] }],
    lights: [],
    textures: [],
  }
  const reach = index ? radius : 108 / weight
  return { world, document, reach, original }
}

export function halfMax(read, left, right, peak) {
  const h = peak / 2
  for (let k = left; k < right; k++) {
    const a = read(k),
      b = read(k + 1)
    if ((a <= h && b > h) || (a > h && b <= h)) return k + (h - a) / (b - a)
  }
  throw Error('Missing half maximum')
}
const grid = [256, 128]
const step = 0.0055
function detector(index) {
  const axis = index ? 'vec3f(d,0.0,0.0)' : 'vec3f(0.0,72.0+d,-60.0)'
  return defineFeature({
    id: 'field.photometer',
    category: 'geometry',
    parameters: {},
    description: 'Read the emitted wave along a 180 m straight line at a fixed pitch.',
    build: () => [
      texture('sensor.value', {
        format: 'rgba32float',
        description: 'Unedited linear sample and its world coordinate.',
      }),
      pass.raster('sensor.read', {
        materials: 'opaque',
        effect: true,
        cull: 'none',
        description: 'Sweep a sensor through the material field.',
        indices: 'scene.indices',
        draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
        writes: [write('sensor.value', { clear: [0, 0, 0, 0] })],
        program: {
          uses: [
            'field.values',
            'scene.transforms',
            'surface.types',
            'surface.input',
            'material.surface',
          ],
          code: wgsl`
          @vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
            return vec4f(f32(i & 1u)*4.0-1.0,f32(i >> 1u)*4.0-1.0,0.5,1.0);
          }
          @fragment fn fragment(@builtin(position) at:vec4f)->@location(0) vec4f{
            let d = (floor(at.x)+floor(at.y)*256.0)*0.0055;
            let p = ${axis}-vec3f(0.0,0.0,2.0);
            let test=SurfaceInput(p,vec3f(0.0,1.0,0.0),vec4f(1.0,0.0,0.0,1.0),
              vec2f(0.0),vec4f(1.0),scene_instances[0].surface,0u,true,
              vec2f(0.0005,0.0),vec2f(0.0,0.0005),0.0005);
            let response = material_surface(test);
            return vec4f(response.emissive.x,d,0.0,1.0);
          }`,
        },
      }),
    ],
  })()
}

export async function readWave(renderer, index, extra) {
  const rows = []
  const timeline = Array.from({ length: 288 }, (_, n) => n)
  for (const edit of [0, 1, 2]) {
    const { original, document, world, reach } = sensor(index, edit, extra === 'reopen')
    const view = await renderer.view({
      id: 'meter.' + edit,
      document: render.define('readout', document, detector(index)),
      world,
      size: grid,
      camera: { position: [0, 0, 2], rotation: [0, 0, 0, 1], near: 0.01, fov: 0.4 },
      jitter: false,
      retain: true,
    })
    try {
      async function scan(time) {
        view.render({ time, delta: 0, cut: true })
        const { data, width, height } = await view.capture('sensor.value')
        if (width !== grid[0] || height !== grid[1]) throw Error('Unexpected grid')
        const read = (i) => data[4 * i]
        let peak = 0,
          top = 0
        for (let i = 0; i < width * height; i++) {
          if (!(
            Number.isFinite(read(i)) &&
            Math.abs(data[i * 4 + 1] - i * step) < 0.00005 &&
            data[4 * i + 3] === 1
          ))
            throw Error('Invalid sensor ' + [i, data[4 * i + 1], data[4 * i + 3]])
          if (read(i) > peak) {
            peak = read(i)
            top = i
          }
        }
        if (time === 0 && peak === 0) return null
        const left = halfMax(read, 0, top, peak)
        const right = halfMax(read, top, width * height - 1, peak)
        return (left + right) * 0.5 * step
      }
      const values = []
      for (const n of timeline) values.push(await scan(n / 24))
      for (const n of [...timeline.toReversed(), 0, 72, 144, 184, 216, 287]) {
        if ((await scan(n / 24)) !== values[n]) throw Error('History affected field at ' + n)
      }
      rows.push({ original, reach, base: await scan(7.68), values })
    } finally {
      view.dispose()
    }
  }
  return rows
}
