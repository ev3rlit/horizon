import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces, standardMaterial } from '../../src/features'
import { render } from '../../src/render'
import { createRenderer, sceneData, sceneHost, inspectRender } from '../../src/host'
import { bindReceiverSource } from '../../src/lighting/receivers'
import { compileFieldScene } from '../../src/radiance/field-program'
import { indirectReceiver } from '../../src/radiance/transport-gi'
import { opticalScreenPass } from '../../src/radiance/device-screen-medium'
import type { OpticalMedium } from '../../src/radiance/transport-medium'
import { planeScreenPass, type ScreenExposure } from '../../src/radiance/device-screen'
import type { RenderWorld } from '../../src/scene/types'
import { retireCanvas } from '../../../../examples/rendering/radiance-band/canvas'

const band = '500-600nm',
  unit = 'W/(m^2*sr)',
  basis = 'rect.v1',
  owner = 'lighting',
  scope = 'lab'
const world: RenderWorld = {
  id: scope,
  revision: 1,
  environment: {},
  lights: [],
  textures: [],
  meshes: [
    {
      id: 'wall',
      positions: new Float32Array([-10, -10, 8, -10, 30, 8, 30, -10, 8]),
      normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
      indices: new Uint32Array([0, 1, 2]),
    },
  ],
  instances: [{ id: 'front', mesh: 'wall', surface: 'lime', position: [0, 0, 0] }],
  surfaces: [{ id: 'lime', program: 'stone' }],
}
const levels = Array.from({ length: 32 }, (_, i) => (i === 25 ? 28 : 1 + ((i * 17 + 703) % 13)))
const hits = levels.map(
  (_, i) =>
    ({
      position: [(i % 8) - 3.5, Math.floor(i / 8) - 1.5, 8],
      normal: [0, 0, -1],
      instance: 0,
      face: 0,
      area: 1,
      tile: 1,
      group: 0,
    }) as const,
)
export function lab({ air = false, lampDepth = 6, blocked = false, nonuniform = false } = {}) {
  const program = compileFieldScene({
    layout: {
      band,
      blockers: blocked ? [{ minimum: [0, 0, 1], maximum: [1, 1, 2] }] : [],
      panels: [
        {
          id: 'lamp',
          group: 'exterior',
          position: [5, 0, lampDepth],
          direction: [0, 0, 1],
          right: [1, 0, 0],
          width: 0.75,
          height: 1.5,
        },
      ],
    },
    basis,
    fields: [
      field.define('lamp', {
        owner,
        domain: { space: scope, clock: 'game', axes: 'xyz', boundary: 'reject', unit: 'm' },
        value: { quantity: 'radiance', shape: 'scalar', support: 'point', unit, basis, band },
      }),
    ],
    emission: { lamp: 'lamp' },
  })

  const tiles = field.tiles(
    {
      scope: { id: scope, generation: 1 },
      revision: 1,
      at: 1,
      originRevision: 0,
      origin: [0, 0, 0],
      counts: [8, 4, 1],
      side: 16,
      cellM: 1,
      unit,
      missing: 'unknown',
    },
    levels.map((level, i) => ({
      index: [i % 8, Math.floor(i / 8), 0],
      values: nonuniform && i === 0 ? [level + 1, ...Array(4095).fill(level)] : Array(4096).fill(level),
    })),
  )
  if (!tiles.ok) throw Error(JSON.stringify(tiles.error))
  const values = {
    lamp: 100,
    ...(air ? { haze: Math.LN2, fog: Math.LN2 } : {}),
    geometry: { world: scope, revision: 1 },
    samples: { count: 32 },
    tiles: tiles.value.reference,
  }
  const grant = observation.authorize({
    id: 'screen',
    scope,
    generation: 1,
    span: [1, 2],
    fields: Object.keys(values),
  })
  const pin = observation.pin(
    { scope, generation: 1, revision: 1, at: 1, committedThrough: 1, source: 'live', values },
    grant,
  )
  if (!pin.ok || !bindReceiverSource(pin.value, world)) throw Error('GI source')
  const source = program.open({ observation: pin.value, providers: { lamp: { owner } } })
  const screen = {
    world,
    hits,
    spacing: 1,
    depth: 8,
    reflectance: 0.5,
    width: 1920,
    height: 1080,
    metres: 6.4,
    halfBlocker: 0.28,
    channel: 'tiles',
    band,
  }
  return { source, tiles: tiles.value, screen, grant }
}
export function pose(tick: number): ScreenExposure {
  return {
    revision: tick + 1,
    shift: 0.513 * Math.sin(tick * 0.009),
    shutter: 3.8 * Math.sin(tick * 0.013) + 0.0017,
    gain: tick >= 420 && tick < 450 ? 0 : 1,
    gi: tick < 180 || tick >= 210,
    reverse: tick >= 300 && tick < 540,
  }
}
async function openScreen(
  api: 'webgpu' | 'webgl2',
  diagnostic = false,
  mode: 'full' | 'summaries' = 'full',
  atmosphere?: readonly OpticalMedium[],
) {
  const { source, tiles, screen, grant } = lab({ air: !!atmosphere })
  const pass = atmosphere
    ? opticalScreenPass(source, tiles, { ...screen, mode }, atmosphere)
    : planeScreenPass(source, tiles, { ...screen, mode })
  const canvas = document.createElement('canvas')
  canvas.width = screen.width
  canvas.height = screen.height
  document.body.replaceChildren(canvas)
  let device: Awaited<ReturnType<typeof createWebGPUDevice | typeof createWebGL2Device>>
  let renderer: ReturnType<typeof createRenderer>
  let closed = false
  function dispose() {
    if (closed) return
    closed = true
    try {
      source.release()
      grant.revoke()
      renderer?.dispose()
      device?.dispose()
    } finally {
      retireCanvas(canvas, api)
      canvas.remove()
    }
  }
  try {
    device =
      api === 'webgpu'
        ? await createWebGPUDevice({ canvas, debug: diagnostic })
        : await createWebGL2Device({ canvas, debug: diagnostic })
    renderer = createRenderer({ device, modules: [sceneHost(), pass.host] })
    const preview = render.feature(
      'lab.preview',
      { category: 'debug', description: 'Full-screen band.' },
      render.pass.image('lab.signal', {
        reads: [render.read(pass.output, { as: 'signal' })],
        writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
        program: render.wgsl`
 fn kernel(id:vec3u)->Out{
 let l=textureLoad(signal,vec2i(id.xy),0).w;
 return Out(vec4f(vec3f(l),1.0));
 }`,
      }),
    )
    const view = await renderer.view({
      id: 'screen',
      size: [screen.width, screen.height],
      retain: diagnostic,
      document: render.define(
        'lab',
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
      // Fixed display gain for the normalized diagnostic, independent of the linear readback.
      camera: {
        aperture: 2,
        shutter: 0.5,
        iso: 120,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        fov: 1,
        near: 0.1,
      },
    })
    let current: ScreenExposure | undefined
    function draw(tick: number, override?: Partial<Omit<ScreenExposure, 'revision'>>) {
      if (current?.revision !== tick + 1 || override)
        current = pass.expose({ ...pose(tick), ...override })
      view.render({ time: tick / 60, delta: 1 / 60 })
      const { timings, memory } = inspectRender(view)
      return {
        revision: current.revision,
        cpuMs: timings.cpu,
        gpuMs: timings.gpu,
        gpuFrame: timings.gpuFrame,
        frame: timings.frame,
        estimatedBytes: memory.estimatedBytes,
        uploadBytes: timings.metrics['render.field.uploadBytes'] ?? 0,
      }
    }
    let last: Uint8Array | undefined
    function chunk(start: number) {
      if (!last) throw Error('Missing readback')
      let text = ''
      for (let i = start; i < Math.min(start + 1024 * 1024, last.length); i += 16384)
        text += String.fromCharCode(...last.subarray(i, i + 16384))
      return btoa(text)
    }
    async function capture(ids: number[]) {
      if (!current || !diagnostic || atmosphere) throw Error('Missing clear exposure')
      const submitted = current
      const { data } = await view.capture(pass.output)
      pass.guard(submitted)
      const { shift, shutter, gi, gain, reverse } = submitted
      if (!(data instanceof Float32Array)) throw Error('Expected float readback')
      last = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      const { read } = source.snapshot()
      const bounce = hits.map((hit) => {
        const table = indirectReceiver(read, world, hit, 1, 1)
        const cells = Object.fromEntries(
          table.addresses.map(({ key, anchor: position, normal }) => [
            key,
            source.evaluate({ kind: 'wall', position, normal }).value,
          ]),
        )
        const received = table.publish({
          version: source.version,
          band,
          path: 'indirect.diffuse',
          unit: 'W/m^2',
          cells,
        })
        return (received.value * 0.5 * gain) / Math.PI
      })
      const input = {
        shift,
        shutter,
        gi,
        bounce,
        levels: levels.map((_, i) => gain * levels[reverse ? i + 7 - 2 * (i % 8) : i]),
      }
      const sums = [0, 0, 0, 0]
      let error = 0
      if (data.length !== 1920 * 1080 * 4) throw Error('Wrong FHD size')
      for (let i = 0; i < data.length; i += 4) {
        for (let j = 0; j < 4; j++) {
          if (!(data[i + j] >= 0 && Number.isFinite(data[i + j]))) throw Error('Invalid linear value')
          sums[j] += data[i + j]
        }
        error = Math.max(error, Math.abs(data[i] + data[i + 1] + data[i + 2] - data[i + 3]))
      }
      return {
        input,
        pixels: ids.flatMap((i) => Array.from(data.slice(4 * i, 4 * i + 4))),
        sums,
        error,
        addresses: pass.addresses,
        bytes: pass.bytes,
      }
    }
    /** Read an unfiltered native scanline for temporal diagnostics only. */
    async function scanline(y: number, includePatches: boolean) {
      if (!current || !diagnostic || atmosphere) throw Error('Missing clear exposure')
      const submitted = current
      const line = await view.capture(pass.output, { region: { x: 0, y, width: 1920, height: 1 } })
      const plane = includePatches ? Array.from((await view.capture(pass.patches)).data) : null
      pass.guard(submitted)
      if (line.data.length !== 1920 * 4) throw Error('Invalid scanline')
      const values: number[] = []
      for (let x = 6; x < 1920; x += 12) {
        for (let c = 0; c < 4; c++) values.push(line.data[4 * x + c])
      }
      return { values, plane }
    }
    async function transfer() {
      if (!current || !diagnostic || !('clear' in pass)) throw Error('No optical exposure')
      const submitted = current
      const region = { x: 585, y: 315, width: 1, height: 1 }
      const clear = await view.capture(pass.clear, { region })
      const medium = await view.capture(pass.output, { region })
      pass.guard(submitted)
      return { clear: Array.from(clear.data), medium: Array.from(medium.data) }
    }
    return { draw, capture, chunk, scanline, transfer, dispose }
  } catch (e) {
    dispose()
    throw e
  }
}
export type ScreenHost = { openScreen: typeof openScreen }
;(globalThis as unknown as ScreenHost).openScreen = openScreen
