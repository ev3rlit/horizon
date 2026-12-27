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
import { camera, route } from '../route'
import { packed, type Clock } from './motion'
import { skyResolve } from './sky-choice'

export const skyFrames = 54
async function patch(p: Pixels) {
  // Includes an extra border for the four neighbour test and all taps for
  // the jittered reference. Retain depth everywhere to verify the silhouettes.
  const [x, y, width, height] =
    p.channels === 1
      ? [0, 0, p.width, p.height]
      : p.width === 320
        ? [94, 2, 132, 44]
        : p.width === 160
          ? [44, 0, 72, 25]
          : [52, 0, 85, 29]
  const { channels } = p
  const data = new Float32Array(width * height * channels)
  for (let i = 0; i < height; i++) {
    const k = channels * ((y + i) * p.width + x)
    data.set(p.data.subarray(k, k + width * channels), i * width * channels)
  }
  const bytes = Float32Array.from(p.data)
  if (!bytes.every(Number.isFinite)) throw Error('Invalid sky pixels')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
  return { ...packed({ width, height, channels, data }), x, y, hash }
}
export async function sky(device: Device, clock?: Clock) {
  const world: RenderWorld = {
    id: 'stationary',
    revision: 1,
    textures: [],
    meshes: [boxMesh('box')],
    surfaces: [{ id: 'rock', program: 'standard', baseColor: [0.53, 0.21, 0.09, 1], roughness: 0.33 }],
    instances: [
      { id: 'field', mesh: 'box', surface: 'rock', position: [0, -0.5, -65], scale: [100, 1, 100] },
      ...[-1, 1].flatMap((sign, i) =>
        [0, 1].map((j) => ({
          id: 'post' + i + j,
          mesh: 'box',
          surface: 'rock',
          position: [sign * (4.4 + 0.6 * j), 2.7, -61.5] as const,
          scale: [j ? 0.08 : 0.28, 5.4, 0.4] as const,
        })),
      ),
    ],
    lights: [
      {
        id: 'day',
        kind: 'directional',
        color: [1, 0.94, 0.88],
        direction: [0.63, -0.78, -0.28],
        illuminance: 92000,
      },
    ],
    environment: { 'weather.wind': route.wind, 'weather.cloudCoverage': 0.45 },
  }
  const document = render.define(
    'stationarySky',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.terrainSlots(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.standardMaterial('standard'),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.skyLighting({ aerialPrefixes: true }),
    f.ambientOcclusion(),
    skyResolve(),
    f.colorGrading(),
    f.toneMapping(),
    f.present(),
  )
  const renderer = createRenderer({ device, modules: [sceneHost(), f.cloudHost(), f.shadowHost()] })
  try {
    const view = await renderer.view({
      id: 'sky',
      document,
      world,
      size: [320, 180],
      jitter: true,
      retain: true,
      camera: { ...camera(0), position: [0, 1.6, -54.5] },
      scale: [1, 2],
      cycleBudget: 3,
      cycleOrder: 'dependency',
    })
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= skyFrames) throw Error('Invalid sky sequence')
        if (seq === 24)
          await view.update({
            world: {
              ...world,
              revision: 2,
              environment: { 'weather.wind': route.gust, 'weather.cloudCoverage': 0.73 },
            },
          })
        if (seq === 30) await view.update({ scale: [10, 17] })
        clock?.reset(true)
        const cut = seq === 18
        view.render({ time: seq / 60, cut, delta: seq && !cut ? 1 / 60 : 0 })
        await device.idle()
        const { execution, passes, renderSize: inner, outputSize: output } = view.inspect()
        if (execution.warnings.length) throw Error(execution.warnings.join(','))
        const cycles = execution.cycles.map(({ id, completed, charged }) => [id, completed, charged])
        const reads = execution.reads!.filter((v) => v.resource === 'cloud.shadowShare')
        const ran = passes.filter((p) => p.state === 'ran' || p.state === 'part').map((p) => p.pass)
        const captures: Record<string, Awaited<ReturnType<typeof patch>>> = {}
        let rgb = ''
        if (clock) {
          for (const id of [
            'scene.depth',
            'cloud.picture',
            'cloud.pictureDistance',
            'scene.color',
            'temporal.marks',
            'temporal.color',
            'temporal.surface',
            'scene.resolved',
          ]) {
            const p = await view.capture(id)
            const [w, h] = ['temporal.color', 'temporal.surface', 'scene.resolved'].includes(id)
              ? output
              : inner
            if (p.width !== w || p.height !== h || p.channels !== (id === 'scene.depth' ? 1 : 4))
              throw Error('Bad sky plane ' + id)
            captures[id] = await patch(p)
          }
          const p = await view.capture('display.color')
          if (p.width !== 320 || p.height !== 180 || p.channels !== 4) throw Error('Sky screen size')
          rgb = Uint8Array.from(p.data, (v, i) => {
            const code = Math.round(255 * v)
            if (!(v >= 0 && v <= 1 && Math.abs(v - code / 255) < 1e-6) || (i % 4 === 3 && code !== 255))
              throw Error('Bad display value')
            return code
          }).toBase64()
        }
        return { seq, inner, output, cycles, reads, ran, captures, rgb }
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
