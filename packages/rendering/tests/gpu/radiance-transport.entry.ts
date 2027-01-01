import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { render } from '../../src/render'
import { createRenderer, sceneData, sceneHost, inspectRender } from '../../src/host'
import { transportPass } from '../../src/radiance/device-transport'
import { compileFieldScene } from '../../src/radiance/field-program'
import { fieldTransport } from '../../src/radiance/field-transport'
import type { BandObservation, BandLayout } from '../../src/radiance/band'

const band = '500-600nm',
  basis = 'rect.v1'
const layout: BandLayout = {
  band,
  panels: ['glass', 'window'].map((id, i) => ({
    id,
    group: 'room',
    position: [0, 0, i + 1],
    direction: [0, 0, -1],
    right: [1, 0, 0],
    width: 2,
    height: 2,
  })),
}
const program = compileFieldScene({
  basis,
  layout,
  occlusion: 'shutter',
  emission: { window: 'window', glass: 'glass' },
  fields: layout.panels.map(({ id }) =>
    field.define(id, {
      owner: 'room',
      domain: { space: 'Room', clock: 'game', axes: 'xyz', unit: 'm', boundary: 'reject' },
      value: {
        quantity: 'radiance',
        unit: 'W/(m^2*sr)',
        support: 'point',
        shape: 'scalar',
        band,
        basis,
      },
    }),
  ),
})
export const queries: BandObservation[] = [
  { kind: 'pixel', position: [0, 0, 0], samples: [{ direction: [0, 0, 1], weight: 1 }] },
  { kind: 'mirror', position: [0, 0, 0], normal: [0, 0, 1], eye: [0, 0, 2] },
]
const states = [
  { glass: 1, power: 10, incident: 4 },
  { glass: 0.25, power: 10, incident: 0 },
  { glass: 0.25, power: 10, incident: 4 },
  { glass: 0, power: 10, incident: 4 },
  { glass: 1, power: 10, incident: 4, blocked: true },
  { glass: 1, power: 0, incident: 0 },
  { glass: 1, power: 10, incident: 0, front: 2 },
  { glass: 1, power: 10, incident: 4 },
]
export function observe(step: number) {
  const state = states[step],
    scope = 'Room',
    generation = 1,
    at = step + 1
  const values = {
    glass: state.front ?? 0,
    window: state.power,
    mist: Math.LN2 / 2,
    shutter: state.blocked ? [{ minimum: [-1, -1, 0.5], maximum: [1, 1, 0.6] }] : [],
  }
  const grant = observation.authorize({
    id: 'read',
    scope,
    generation,
    span: [at, at + 1],
    fields: Object.keys(values),
  })
  const pin = observation.pin(
    { source: 'live', scope, generation, at, revision: at, committedThrough: at, values },
    grant,
  )
  if (!pin.ok) throw Error(pin.error.code)
  return {
    frame: program.open({
      observation: pin.value,
      providers: { glass: { owner: 'room' }, window: { owner: 'room' } },
    }),
    settings: {
      transmission: { glass: state.glass },
      medium: {
        source: 'mist',
        owner: 'weather',
        distance: 4,
        steps: 2,
        albedo: 0.5,
        incident: state.incident,
      },
    },
  }
}
async function run(backend: 'webgpu' | 'webgl2') {
  let active = observe(0)
  const pass = transportPass(active.frame, queries, active.settings)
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
      id: 'paths',
      size: [1920, 1080],
      retain: true,
      document: render.define(
        'glass',
        sceneData({ textureSize: 64 }),
        frame(),
        surfaces(),
        pass.document,
        preview,
        simpleToneMap(),
        present(),
      ),
      world: {
        id: 'Room',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        lights: [],
        environment: {},
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
    })
    const frames = []
    for (let step = 0; step < states.length; step++) {
      if (step) {
        const next = observe(step)
        pass.update(next.frame, next.settings)
        active.frame.release()
        active = next
      }
      const solver = fieldTransport(active.frame)
      const cpu = queries.map((q) => {
        const result = solver.evaluate(q, active.settings)
        return [result.value, result.direct, result.scattered]
      })
      view.render({ time: step / 60, delta: 1 / 60 })
      const shot = await view.capture(pass.output)
      pass.guard(active.frame)
      const gpu = queries.map((_, i) =>
        [0, 1, 2].map((channel) => Number(shot.data[i * shot.channels + channel])),
      )
      const { timings } = inspectRender(view)
      frames.push({
        cpu,
        gpu,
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
export type Scope = { transfer: typeof run }
;(globalThis as unknown as Scope).transfer = run
