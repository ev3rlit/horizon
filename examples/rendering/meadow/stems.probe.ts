// Test-only vertex readback. Keep the production placement, bending and fading
// functions. Replace only projection of the result so every individual endpoint,
// including an occluded one, has its own slot in a float attachment.
import { createRenderer, type HostModule } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import {
  buffer,
  extent,
  feature,
  input,
  lifetime,
  pass,
  read,
  render,
  sampler,
  texture,
  vec4f,
  wgsl,
  write,
} from '@everlight/rendering'
import { farSurface } from '@everlight/rendering/features'
import { common, landFunctions } from './air'
import { grass } from './growth'
import { drawBands, extended, meadow, type Band } from './planting'

function measure(b: Band) {
  const source = grass(b)
  const end = source.indexOf('\n}', source.indexOf('@vertex'))
  const body = source
    .slice(0, end + 2)
    .replace(/@vertex\s+fn vertex\(/, 'fn place(')
    .replace('@builtin(vertex_index) ', '')
    .replace('@builtin(instance_index) ', '')
  if (end < 0 || !body.includes('fn place(')) throw Error('Missing placement function ' + b.id)
  return (
    farSurface.farSurfaceShader('wgsl') +
    common +
    landFunctions +
    wgsl`
    fn project(rel:vec3f)->vec4f{return vec4f(rel,2.);}
    ${body}
    struct Pin{
      @builtin(position) position:vec4f,
      @location(0) @interpolate(flat) sample:vec4f,
    }
    @vertex fn vertex(@builtin(vertex_index) i:u32)->Pin{
      let point=i/6u;
      let corner=i%6u;
      let dx=select(0.,1.,corner==1u||corner==4u||corner==5u);
      let dy=select(0.,1.,corner==2u||corner==3u||corner==5u);
      let origin=vec2f(f32(point%16u),f32(point/16u));
      let uv=(origin+vec2f(dx,dy))/vec2f(16.,32.);
      let index=select(0u,${b.vertices - 2}u,point>=256u);
      let a=place(index,point%256u);
      let c=place(index+1u,point%256u);
      let pos=(a.rel+c.rel)*.5+u.eye.xyz;
      let id=select(-1.,f32(point+1u),a.position.w==2.&&c.position.w==2.);
      return Pin(vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),.5,1.),vec4f(pos,id));
    }
    @fragment fn fragment(i:Pin)->Out{return Out(i.sample);}
  `
  )
}

export async function traceStems(api: 'webgpu' | 'webgl2', height: number) {
  const canvas = document.createElement('canvas')
  const width = (height * 16) / 9
  canvas.width = width
  canvas.height = height
  const device = await (api === 'webgpu'
    ? createWebGPUDevice({ canvas, debug: true })
    : createWebGL2Device({ canvas, debug: true }))
  const bands = drawBands(extended(2)).filter((b) =>
    ['blades', 'detail', 'ears', 'tufts'].includes(b.id),
  )
  let eye = [0, 0.35, 0, 0]
  const single = render.define(
    'bladeProbe',
    feature(
      'stems',
      { category: 'test', description: 'Per-root coordinates before shading or occlusion.' },
      buffer('clusters', {
        struct: 'Patch',
        fields: { origin: 'vec4f' },
        count: 1,
        usage: ['storage'],
        lifetime: lifetime.external(),
      }),
      texture('surveyMap', {
        size: extent.fixed(1, 1),
        format: 'rgba16float',
        lifetime: lifetime.external(),
      }),
      pass.host('plant', {
        operation: 'instrument.seed',
        writes: [write('clusters'), write('surveyMap')],
      }),
      ...bands.flatMap((b) => [
        texture(b.id, { format: 'rgba32float', size: extent.fixed(16, 32), lifetime: lifetime.frame() }),
        pass.raster('probe.' + b.id, {
          effect: true,
          reads: [read('surveyMap'), read('clusters')],
          writes: [write(b.id, { as: 'trace' })],
          samplers: { tiled: sampler({ address: 'repeat', filter: 'linear' }) },
          cull: 'none',
          uniforms: {
            eye: vec4f(input('instrument.eye')),
            facing: vec4f([1, 0, 0, 0]),
            heights: vec4f([0.69, 0.76, 0.87, 0.55]),
          },
          draw: { kind: 'vertices', count: 6 * 512 },
          program: measure(b),
        }),
      ]),
    ),
  )
  const fixture: HostModule = {
    id: 'fixture',
    inputs: { 'instrument.eye': () => eye },
    operations: {
      'instrument.seed': (ctx) => {
        ctx.writeBuffer('clusters', 0, new Float32Array([-8, 0, 0, 0]))
        ctx.writeTexture(
          'surveyMap',
          { x: 0, y: 0, width: 1, height: 1 },
          new Uint16Array([0, 0x3c00, 0x3800, 0]),
        )
      },
    },
  }
  const renderer = createRenderer({
    device,
    modules: [fixture],
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
  })
  try {
    const view = await renderer.view({
      id: 'trace',
      retain: true,
      size: [width, height],
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.028, fov: meadow.fov },
      document: single,
      world: {
        id: 'flat',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        lights: [],
        environment: {},
      },
    })
    const shots = []
    for (const altitude of [0.35, 1.63]) {
      for (const distance of [
        3.2, 2.81, 2.8, 2.79, 2.4, 2, 1.5, 1, 0.75, 0.6, 0.5, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05,
        0,
      ]) {
        eye = [0, altitude, -distance, 1.875]
        view.render({ time: 1.875, delta: 0 })
        const samples: Record<string, number[]> = {}
        for (const b of bands) {
          const pixels = await view.capture(b.id)
          if (pixels.width !== 16 || pixels.height !== 32 || pixels.channels !== 4)
            throw Error('Probe readback size')
          const points: number[] = []
          for (let k = 0; k < 512; k++) {
            const id = pixels.data[k * 4 + 3] - 1
            if (!(id >= 0 && id < 512) || points[3 * id] !== undefined)
              throw Error('Missing or duplicate ' + [b.id, altitude, distance, k, id])
            for (let c = 0; c < 3; c++) points[3 * id + c] = pixels.data[k * 4 + c]
          }
          samples[b.id] = points
        }
        shots.push({ altitude, distance, samples })
      }
    }
    return {
      renderSize: view.inspect().renderSize,
      vertices: bands.map((b) => [b.id, b.vertices]),
      shots,
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
