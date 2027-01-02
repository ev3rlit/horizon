import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import { render } from '@everlight/rendering'
import { frame, present, simpleToneMap, surfaces } from '@everlight/rendering/features'
import { sceneData, inspectRender } from '@everlight/rendering/host'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import {
  compileFieldScene,
  bandPass,
  openFieldView,
  type BandLayout,
  type BandObservation,
} from '@everlight/rendering/radiance'

const band = '500-600nm',
  basis = 'rect.v1'
const layout: BandLayout = {
  band,
  panels: [-1, 1].map((x, i) => ({
    id: i ? 'right' : 'left',
    group: 'room',
    position: [x, 0, 4],
    direction: [0, 0, -1],
    right: [1, 0, 0],
    width: 2,
    height: 4,
  })),
}
const room = compileFieldScene({
  layout,
  basis,
  occlusion: 'shutter',
  emission: { left: 'left', right: 'right' },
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
const wall = { kind: 'wall' as const, position: [0, 0, 0] as const, normal: [0, 0, 1] as const }
const pixel = (directions: number[]): BandObservation => ({
  kind: 'pixel',
  position: wall.position,
  samples: directions.map((i) => ({ direction: layout.panels[i].position, weight: 1 })),
})
export const queries: BandObservation[] = [
  pixel([0]),
  pixel([1]),
  pixel([0, 1]),
  wall,
  { ...wall, kind: 'mirror', eye: [1, 0, 4] },
]
export type Edit = { left: number; right: number; blocked: boolean }

export function observe({ left, right, blocked }: Edit, tick: number, generation = 1) {
  const scope = 'Room'
  const values = {
    left,
    right,
    shutter: blocked ? [{ minimum: [-2, -3, 1.8], maximum: [0, 3, 2] }] : [],
  }
  const grant = observation.authorize({
    id: 'read',
    scope,
    generation,
    fields: Object.keys(values),
    span: [tick, tick + 1],
  })
  const pin = observation.pin(
    { source: 'live', scope, generation, revision: tick, at: tick, committedThrough: tick, values },
    grant,
  )
  if (!pin.ok) throw Error(pin.error.code)
  return room.open({
    observation: pin.value,
    providers: { left: { owner: 'room' }, right: { owner: 'room' } },
  })
}

/** Each column is a separate measurement. The display scales only the bars.
 * The output texture and the DOM readouts retain the original linear units. */
export async function openScene(canvas: HTMLCanvasElement, backend: 'webgpu' | 'webgl2', initial: Edit) {
  const width = canvas.width,
    height = canvas.height
  const opened = performance.now()
  let active = observe(initial, 1)
  const band = bandPass(active, queries)
  const initialPrepMs = performance.now() - opened
  const preview = render.feature(
    'lab.preview',
    { category: 'debug', description: 'Display five linear observations as normalised bars.' },
    render.pass.image('lab.readings', {
      reads: [render.read(band.output, { as: 'signal_values' })],
      writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
      program: render.wgsl`
        fn kernel(id:vec3u) -> Out {
          let p=(vec2f(id.xy)+0.5)/vec2f(u.target_size.xy);
          let column=i32(p.x*5.0);
          let signal=textureLoad(signal_values,vec2i(column,0),0).x;
          let height=1.0-p.y;
          let x=abs(fract(p.x*5.0)-0.5);
          var rgb=vec3f(0.005,0.009,0.019);
          if(x<0.4){
            rgb=vec3f(0.016,0.029,0.051);
            if(height<signal/10.0){
              let tint=select(vec3f(1.8,0.89,0.34),vec3f(0.21,1.3,1.06),column>=2);
              rgb=tint*(0.28+height*0.72);
            }
          }
          return Out(vec4f(rgb,1.0));
        }
      `,
    }),
  )
  const document = render.define(
    'lab',
    sceneData({ textureSize: 64 }),
    frame(),
    surfaces(),
    band.document,
    preview,
    simpleToneMap(),
    present(),
  )
  const open = () =>
    backend === 'webgpu'
      ? createWebGPUDevice({ canvas, debug: true })
      : createWebGL2Device({ canvas, debug: true })
  const session = await openFieldView(
    open,
    {
      id: 'lab',
      document,
      size: [width, height],
      retain: true,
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
      // Fixed display gain for the normalized diagnostic, independent of the linear readback.
      camera: {
        aperture: 1,
        shutter: 1,
        iso: 120,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        fov: 1,
        near: 0.1,
      },
    },
    band,
  ).catch((error) => {
    active.release()
    throw error
  })
  let done = false
  function dispose() {
    if (done) return
    done = true
    active.release()
    session.dispose()
  }
  async function draw(edit?: Edit) {
    if (done) throw Error('Session closed')
    const prepare = performance.now()
    if (edit) {
      const next = observe(edit, active.version.at + 1)
      band.update(next)
      active.release()
      active = next
    }
    const submitted = active
    const start = performance.now()
    const readback = await session.capture(
      submitted,
      { time: submitted.version.at / 60, delta: 1 / 60 },
      { replay: true },
    )
    readback.guard()
    const shot = readback.pixels
    const view = session.view
    const duration = performance.now() - start
    const gpu = queries.map((_, i) => Number(shot.data[i * shot.channels]))
    const { timings, memory } = inspectRender(view)
    const report = view.inspect()
    return {
      gpu,
      cpu: queries.map((query) => submitted.evaluate(query).value),
      units: band.units,
      version: submitted.version,
      bandBytes: band.bytes,
      backend: session.device.capabilities.backend,
      generation: readback.generation,
      size: report.renderSize,
      submission: report.submission,
      frame: report.frame,
      gpuFrame: timings.gpuFrame,
      prepMs: edit ? start - prepare : initialPrepMs,
      bandGpuMs: timings.passes.find((p) => p.id === 'radiance.band.integrate')?.gpu ?? null,
      estimate: memory.estimatedBytes,
      readbackMs: duration,
      upload: timings.metrics['render.field.uploaded'] ?? 0,
      reused: timings.metrics['render.field.reused'] ?? 0,
      gpuMs: timings.gpu,
      cpuMs: timings.cpu,
    }
  }
  return { dispose, draw }
}
