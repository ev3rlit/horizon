import { tiles } from 'everlight-engine/field'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import { render } from '../../src/render'
import { createRenderer, sceneData, sceneHost, inspectRender } from '../../src/host'
import { tiledBandPass, type TiledBandOptions } from '../../src/radiance/device-scale'

async function run(backend: 'webgpu' | 'webgl2', options: TiledBandOptions) {
  const scope = { id: 'Room', generation: 1 }
  const unit = 'W/(m^2*sr)'
  const pages = Array.from({ length: 256 }, (_, i) => ({
    index: [i % 16, (i >> 4) % 4, i >> 6] as const,
    values: Array.from({ length: 512 }, (_, j) => 1 + ((i * 512 + j) % 7)),
  }))
  const start = performance.now()
  const initial = tiles(
    {
      scope,
      revision: 1,
      at: 1,
      originRevision: 0,
      origin: [0, 0, 0],
      counts: [16, 4, 4],
      side: 8,
      cellM: 1,
      unit,
      missing: 'unknown',
    },
    pages,
  )
  if (!initial.ok) throw Error(initial.error.code)
  const pass = tiledBandPass(initial.value, 'visible.500-600nm.v1', options)
  const setupMs = performance.now() - start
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
      { category: 'debug', description: 'Show the mean.' },
      render.pass.image('lab.signal', {
        reads: [render.read(pass.output, { as: 'observed' })],
        writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
        program: render.wgsl`
          fn kernel(id:vec3u) -> Out {
            let mean=textureLoad(observed,vec2i(0),0).x;
            return Out(vec4f(vec3f(mean),1.0));
          }
        `,
      }),
    )
    const view = await renderer.view({
      id: 'scale',
      size: [1920, 1080],
      retain: true,
      document: render.define(
        'tiles',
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
    const edits: (Parameters<typeof pass.edit>[0]['pages'] | null)[] = [
      null,
      { start: [0, 0, 0], size: [1, 1, 1], values: new Float32Array([9]) },
      [{ index: [1, 0, 0], values: Array(512).fill(0) }],
      null,
      pages.map((p) => ({ ...p, values: Array(512).fill(0) })),
      pages,
    ]
    for (const [step, change] of edits.entries()) {
      const begin = performance.now()
      const snapshot = change
        ? pass.edit({
            scope,
            at: step + 1,
            baseRevision: pass.field.spec.revision,
            unit,
            pages: change,
          })
        : pass.field
      const prepMs = performance.now() - begin
      const refBegin = performance.now()
      let total = 0
      for (const page of snapshot.pages) for (const value of page.values) total += value
      const cpu = total / 131072
      const referenceMs = performance.now() - refBegin
      const before = performance.now()
      view.render({ time: step / 60, delta: 1 / 60 })
      const result = await view.capture(pass.output)
      pass.guard(snapshot)
      const readbackMs = performance.now() - before
      const { timings, memory } = inspectRender(view)
      frames.push({
        cpu,
        gpu: result.data[0],
        prepMs,
        referenceMs,
        readbackMs,
        cpuMs: timings.cpu,
        gpuMs: timings.gpu,
        frame: timings.frame,
        gpuFrame: timings.gpuFrame,
        upload: timings.metrics['render.field.uploaded'] ?? 0,
        reused: timings.metrics['render.field.reused'] ?? 0,
        estimatedBytes: memory.estimatedBytes,
      })
    }
    return { backend, mode: pass.mode, requested: options.mode, setupMs, bytes: pass.bytes, frames }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
export type Scope = { tileMean: typeof run }
;(globalThis as unknown as Scope).tileMean = run
