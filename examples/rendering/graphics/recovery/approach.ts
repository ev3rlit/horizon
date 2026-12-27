import { render } from '@everlight/rendering'
import type { Device, Pixels } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import {
  boxMesh,
  createRenderer,
  sceneData,
  sceneHost,
  type RenderWorld,
} from '@everlight/rendering/host'
import { groundTape, road, take } from '../ground'
import { packed, type Clock } from './motion'
import { resolveFloor } from './approach-choice'

export const floorModes = ['full', 'coarse', 'reprojected'] as const
export type FloorMode = (typeof floorModes)[number]
export const floorFrames = 168

// 48 warm-up, 24 stationary, 32 advancing, 16 stopped, 32 reversing,
// 16 stopped. The closest face is always beyond the sampled bed.
export const floorZ = (seq: number) => -52 - 0.75 * Math.max(0, Math.min(32, seq - 71, 151 - seq))
const camera = (seq: number) => ({
  position: [0, 1.35, floorZ(seq)] as const,
  rotation: [0, 0, 0, 1] as const,
  near: 0.04,
  fov: Math.PI / 3,
  aperture: 11,
  shutter: 1 / 125,
  iso: 100,
})
function patch(p: Pixels) {
  const small = p.width === 214
  if (small ? p.height !== 120 : p.width !== 320 || p.height !== 180)
    throw Error('Unexpected floor dimensions')
  const [x, y, width, height] = small ? [88, 83, 38, 20] : [136, 130, 48, 20]
  const { channels } = p
  const data = new Float32Array(channels * width * height)
  for (let i = 0; i < height; i++) {
    const k = ((y + i) * p.width + x) * channels
    data.set(p.data.subarray(k, k + width * channels), i * width * channels)
  }
  return { ...packed({ width, height, channels, data }), x, y }
}
export async function approach(device: Device, mode: FloorMode, clock?: Clock) {
  const temporal = mode === 'reprojected'
  const tape = groundTape()
  tape.advance(0, 0)
  const world: RenderWorld = {
    id: 'approach',
    revision: 1,
    meshes: [boxMesh('box')],
    textures: [],
    instances: [
      { id: 'pier', mesh: 'box', surface: 'granite', position: [0.65, 1, -83], scale: [1.4, 2, 1] },
      ...tape.gravel,
    ],
    surfaces: [
      {
        id: 'granite',
        program: 'standard',
        baseColor: [0.18, 0.17, 0.21, 1],
        roughness: 0.43,
        metallic: 0.05,
      },
    ],
    lights: [
      {
        id: 'day',
        kind: 'directional',
        direction: [0.63, -0.78, -0.28],
        color: [1, 0.94, 0.88],
        illuminance: 92000,
      },
    ],
    environment: { 'weather.wind': [3, 0, 2], 'weather.cloudCoverage': 0.45 },
  }
  const document = render.define(
    'approach',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.standardMaterial('standard'),
    ...road(),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.skyLighting({ aerialPrefixes: true }),
    f.ambientOcclusion(),
    temporal ? resolveFloor() : f.bilinearResolve(),
    f.colorGrading(),
    f.toneMapping(),
    f.present(),
  )
  const plan = take(f.checkFrame(document, device.capabilities))
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      f.cloudHost(),
      f.shadowHost({ changes: ['terrain.casters.changes'] }),
      f.fieldHost({ rasters: tape.rasters }),
      f.terrainHost({ material: 'soil' }),
    ],
  })
  let ground = tape.advance(floorZ(0), 1)
  try {
    const view = await renderer.view({
      id: 'floor',
      world,
      document,
      retain: true,
      size: [320, 180],
      jitter: temporal,
      scale: mode === 'full' ? [1, 1] : [2, 3],
      camera: camera(0),
      cycleBudget: 3,
      cycleOrder: 'dependency',
    })
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= floorFrames) throw Error('Unexpected approach sequence')
        if (seq && floorZ(seq - 1) !== floorZ(seq)) ground = tape.advance(floorZ(seq), seq + 1)
        if (seq) await view.update({ camera: camera(seq) })
        clock?.reset(true)
        view.render({ time: seq / 60, delta: seq ? 1 / 60 : 0 })
        await device.idle()
        const { execution, passes, renderSize, outputSize } = view.inspect()
        const ran = passes.filter((v) => v.state === 'ran' || v.state === 'part').map((v) => v.pass)
        for (const pass of [
          'geometry.draw',
          'terrain.draw',
          'atmosphere.aerialPrefixes',
          'lighting.direct',
          'volume.march',
          temporal ? 'temporal.accumulate' : 'resolve.bilinear',
          'toneMapping',
          'present.show',
        ]) {
          if (ran.filter((name) => name === pass).length !== 1)
            throw Error('Unexpected approach pass ' + pass + ' in ' + ran.join(','))
        }
        if (execution.warnings.length) throw Error('Approach warnings')
        const reads = execution
          .reads!.filter((r) => r.resource === 'cloud.shadowShare')
          .map(({ pass, valid, producer, copy, next, mix, revision }) => ({
            pass,
            valid,
            producer,
            copy,
            next,
            mix,
            revision,
          }))
        const cycles = execution.cycles.map(({ id, completed, charged }) => [id, completed, charged])
        const captures: Record<string, ReturnType<typeof patch>> = {}
        let rgb = ''
        if (clock && seq >= 48) {
          const display = await view.capture('display.color')
          const pixels = new Uint8Array(320 * 180 * 3)
          let j = 0
          for (let k = 0; k < display.data.length; k++) {
            const v = display.data[k],
              c = Math.round(v * 255)
            if (!(v >= 0 && v <= 1 && Math.abs(v - c / 255) < 1e-6))
              throw Error('Unexpected display data')
            if (k % 4 !== 3) pixels[j++] = c
            else if (c !== 255) throw Error('Unexpected alpha')
          }
          rgb = pixels.toBase64()
          captures['display.color'] = patch(display)
          for (const id of [
            'scene.depth',
            'scene.color',
            'scene.resolved',
            ...(temporal
              ? ['temporal.color', 'temporal.surface', 'temporal.marks', 'temporal.moving']
              : []),
          ]) {
            captures[id] = patch(await view.capture(id))
          }
        }
        return {
          seq,
          z: floorZ(seq),
          ...ground,
          inner: renderSize,
          output: outputSize,
          hash: plan.hash,
          cycles,
          reads,
          rgb,
          captures,
        }
      },
      close() {
        renderer.dispose()
      },
    }
  } catch (e) {
    renderer.dispose()
    throw e
  }
}
