import { boxMesh, createRenderer, sceneHost, type RenderWorld } from '@everlight/rendering/host'
import type { Device, Pixels } from '@everlight/rendering/device'
import { packed, plates, type Clock } from './motion'

export const paths = ['reference', 'taa', 'taaFresh', 'up', 'upFresh'] as const
export type PathMode = (typeof paths)[number]
export const turnFrames = 300
const cube = boxMesh('unit', 1)
const size = [320, 180] as const
const light = [1, 0.018]
const depth = 4
const step = depth / 90

/** Four nonoverlapping lanes. Each object reverses direction three times.
 * Vertical and diagonal silhouettes test both motion axes and the corners. */
export function lanes(seq: number): RenderWorld {
  const run = Math.min(120, Math.max(0, seq - 119))
  const t = 1 - Math.abs((run % 60) - 30) / 15
  const rects = [
    [79.2 + 33.3 * t, 44.3, 22.6, 47.2],
    [239.7, 44.4 + 19.3 * t, 62.5, 18.8],
    [79.1 + 32.4 * t, 134.6 + 16.4 * t, 32.2, 24.4],
    [240.4 - 30.5 * t, 134.1 + 17.8 * t, 26.8, 27.2],
  ]
  return {
    id: 'reversals',
    revision: seq + 1,
    meshes: [cube],
    textures: [],
    lights: [],
    environment: {},
    surfaces: light.map((v, i) => ({
      id: 'paint' + i,
      program: 'grey',
      baseColor: [0.18, 0.18, 0.18, 1],
      roughness: 0.55,
      metallic: 0,
      emissive: [v, v, v],
    })),
    instances: [
      {
        id: 'backdrop',
        mesh: 'unit',
        surface: 'paint0',
        position: [0, 0, -8.03125],
        scale: [30, 17, 0.0625],
      },
      ...rects.map(([x, y, sx, sy], i) => ({
        id: 'block' + i,
        mesh: 'unit',
        surface: 'paint1',
        position: [(x - 160) * step, (90 - y) * step, -depth - 0.03125] as const,
        scale: [sx * step, sy * step, 0.0625] as const,
      })),
    ],
  }
}

async function hash(p: Pixels) {
  const values = Float32Array.from(p.data)
  if (!values.every(Number.isFinite)) throw Error('Non-finite history')
  return new Uint8Array(await crypto.subtle.digest('SHA-256', values)).toBase64()
}
export async function turn(device: Device, mode: PathMode, clock?: Clock) {
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  const temporal = mode !== 'reference'
  try {
    const view = await renderer.view({
      id: 'turn',
      world: lanes(0),
      document: plates(mode),
      size,
      retain: true,
      scale: mode.startsWith('up') ? [2, 3] : [1, 1],
      jitter: temporal,
      camera: {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        near: 0.04,
        fov: Math.PI / 2,
        aperture: 1,
        shutter: 1 / 120,
        iso: 14400,
      },
    })
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= turnFrames) throw Error('Reversal sequence')
        if (seq) await view.update({ world: lanes(seq) })
        clock?.reset(true)
        view.render({ time: seq / 60, delta: seq ? 1 / 60 : 0 })
        await device.idle()
        const report = view.inspect()
        if (report.execution.warnings.length) throw Error('Unexpected warning')
        const captures: Record<string, ReturnType<typeof packed>> = {}
        let history: string[] | null = null
        if (clock && seq >= 60) {
          for (const key of ['scene.depth', 'scene.resolved', 'display.color'])
            captures[key] = packed(await view.capture(key))
          if (temporal)
            history = [
              await hash(await view.capture('temporal.color')),
              await hash(await view.capture('temporal.surface')),
            ]
        }
        return { seq, inner: report.renderSize, output: report.outputSize, history, captures }
      },
      close() {
        renderer.dispose()
      },
    }
  } catch (error) {
    renderer.dispose()
    throw error
  }
}
