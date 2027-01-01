import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces, standardMaterial } from '../../src/features'
import { render } from '../../src/render'
import { createRenderer, sceneData, sceneHost, inspectRender } from '../../src/host'
import { receiverPass } from '../../src/radiance/device-receiver'
import { compileFieldScene } from '../../src/radiance/field-program'
import { fieldTransport } from '../../src/radiance/field-transport'
import { indirectReceiver } from '../../src/radiance/transport-gi'
import { bindReceiverSource } from '../../src/lighting/receivers'
import type { RenderWorld } from '../../src/scene/types'
const band = '500-600nm'
const source = {
  id: 'window',
  group: 'office',
  position: [0.5, 0.5, 2],
  direction: [0, 0, -1],
  right: [1, 0, 0],
  width: 2,
  height: 2,
} as const
export const wall = { kind: 'wall', position: [0.5, 0.5, 0], normal: [0, 0, 1] } as const
export const world: RenderWorld = {
  id: 'room',
  revision: 7,
  environment: {},
  textures: [],
  lights: [],
  meshes: [
    {
      id: 'wall',
      positions: new Float32Array([0, 0, 0, 5, 0, 0, 0, 5, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  ],
  instances: [{ id: 'front', mesh: 'wall', surface: 'lime', position: [0, 0, 0] }],
  surfaces: [{ id: 'lime', program: 'stone' }],
}
const lamp = { ...source, id: 'lamp', position: [2, 0.5, 0] as const, direction: [0, 0, 1] as const }
const domain = { space: 'room', clock: 'game', axes: 'xyz', boundary: 'reject', unit: 'm' } as const
const basis = 'rect.v1'
const value = {
  quantity: 'radiance',
  shape: 'scalar',
  support: 'point',
  unit: 'W/(m^2*sr)',
  basis,
  band,
} as const
const owner = 'lighting'
const program = compileFieldScene({
  layout: { band, panels: [source, lamp] },
  basis,
  fields: ['window', 'lamp'].map((id) => field.define(id, { owner, domain, value })),
  emission: { window: 'window', lamp: 'lamp' },
})
export const hit = {
  position: wall.position,
  normal: wall.normal,
  instance: 0,
  face: 0,
  area: 42,
  tile: 1,
  group: 0,
}

const states = [
  { lamp: 10, window: 0, ratio: 0.5 },
  { lamp: 10, window: 0, ratio: 0.25 },
  { lamp: 10, window: 0, ratio: 0.5, mode: 'capture' },
  { lamp: 10, window: 3, ratio: 0.5 },
  { lamp: 10, window: 3, ratio: 0.5, mode: 'off' },
  { lamp: 10, window: 3, ratio: 0.5 },
  { lamp: 0, window: 0, ratio: 0.5 },
  { lamp: 10, window: 3, ratio: 0.5 },
  { lamp: 10, window: 3, ratio: 0.5, mode: 'mixed' },
  { lamp: 10, window: 3, ratio: 0.5, mode: 'missing' },
  { lamp: 10, window: 0, ratio: 0.5 },
]
export function observe(step: number) {
  const { lamp, window, ratio, mode } = states[step]
  const values = {
    lamp,
    window,
    geometry: { world: world.id, revision: world.revision },
    samples: { count: 1 },
  }
  const scope = world.id,
    generation = 2,
    at = step + 1
  const grant = observation.authorize({
    id: 'pin',
    scope,
    generation,
    span: [at, at + 1],
    fields: Object.keys(values),
  })
  const pin = observation.pin(
    { scope, generation, revision: world.revision, at, committedThrough: at, source: 'live', values },
    grant,
  )
  if (!pin.ok) throw Error(pin.error.code)
  const read = pin.value
  if (!bindReceiverSource(read, world)) throw Error('GI source')
  const open = () =>
    program.open({ observation: read, providers: { window: { owner }, lamp: { owner } } })
  const frame = open(),
    solver = fieldTransport(frame)
  const target = { world, hit, spacing: 1, levels: 1, bounce: { window: ratio } }
  const table = indirectReceiver(read, world, hit, 1, 1)
  const addresses = table.addresses.map((x) => x.key)
  const partial = mode === 'mixed' || mode === 'missing'
  const gi = partial
    ? table.publish({
        version: frame.version,
        band,
        unit: 'W/m^2',
        path: 'indirect.diffuse',
        cells: mode === 'mixed' ? Object.fromEntries([4, 8, 12].map((v, i) => [addresses[i], v])) : {},
        sky: 2,
        ...(mode === 'mixed' ? { screen: { weight: 0.25, value: 20 } } : {}),
      })
    : solver.capture(world, hit, 1, target.bounce, 1)
  const input = mode === 'off' ? null : mode === 'capture' || partial ? { gi } : target
  const result = solver.evaluate(wall, input ? { gi } : {})
  const cpu = [result.value, result.direct, result.indirect, result.support ?? 0]
  return { frame, input, gi, target, table, addresses, grant, cpu, open }
}
async function run(backend: 'webgpu' | 'webgl2') {
  let active = observe(0)
  const pass = receiverPass(active.frame, wall, active.input)
  const canvas = document.createElement('canvas')
  canvas.width = 1920
  canvas.height = 1080
  document.body.replaceChildren(canvas)
  const device =
    backend === 'webgpu'
      ? await createWebGPUDevice({ canvas, debug: true })
      : await createWebGL2Device({ canvas, debug: true })
  const renderer = createRenderer({ device, modules: [sceneHost(), pass.host] })
  try {
    const preview = render.feature(
      'lab.preview',
      { category: 'debug', description: 'Preview radiance.' },
      render.pass.image('lab.signal', {
        reads: [render.read(pass.output, { as: 'observed' })],
        writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
        program: render.wgsl`
          fn kernel(id:vec3u) -> Out {
            let value=textureLoad(observed,vec2i(0),0).x;
            return Out(vec4f(vec3f(value),1.0));
          }
        `,
      }),
    )
    const view = await renderer.view({
      id: 'receiver',
      size: [1920, 1080],
      retain: true,
      document: render.define(
        'receiver',
        sceneData({ textureSize: 64 }),
        frame(),
        surfaces(),
        standardMaterial('stone'),
        pass.document,
        preview,
        simpleToneMap(),
        present(),
      ),
      world,
      camera: { position: [0.5, 0.5, 2], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
    })
    const frames = []
    for (let step = 0; step < states.length; step++) {
      if (step) {
        const next = observe(step)
        pass.update(next.frame, next.input)
        active.frame.release()
        active = next
      }

      view.render({ time: step / 60, delta: 1 / 60 })
      const shot = await view.capture(pass.output)
      pass.guard(active.frame)
      const gpu = Array.from(shot.data.slice(0, 4))
      const { timings } = inspectRender(view)
      frames.push({
        cpu: active.cpu,
        gpu,
        addresses: active.addresses.length,
        gpuMs: timings.gpu,
        cpuMs: timings.cpu,
        upload: timings.metrics['render.field.uploaded'],
      })
    }
    return { backend, bytes: pass.bytes, frames }
  } finally {
    active.frame.release()
    renderer.dispose()
    device.dispose()
  }
}
export type Scope = { receive: typeof run }
;(globalThis as unknown as Scope).receive = run
