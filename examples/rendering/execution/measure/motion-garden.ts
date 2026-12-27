import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import { characterGeometry, deformWorld, type DeformationSample } from '@everlight/rendering/integration'
import {
  createRenderer,
  sceneHost,
  sceneData,
  lookAt,
  deformationUsage,
} from '@everlight/rendering/host'
import * as f from '@everlight/rendering/features'

type Placement = {
  sample: DeformationSample
  x: number
  speed: number
  angle: number
  hits: { face: string; i: number; j: number; depth: number }[]
}
export type GardenFrames = Placement[][]

/** Compare procedural surface ray hits with the rasterizer on the same pixel centres. */
export async function gardenFrames(device: Device, frames: GardenFrames, read: boolean) {
  const renderer = createRenderer({ device, deformationRetention: {}, modules: [sceneHost()] })
  function world(placements: Placement[], tick: number) {
    const keys = ['west', 'east']
    return deformWorld(
      {
        id: 'grove',
        revision: tick,
        lights: [],
        environment: {},
        meshes: [],
        textures: [],
        surfaces: [{ id: 'leaf', program: 'standard' }],
        instances: placements.map(({ x }, i) => ({
          id: keys[i],
          mesh: keys[i],
          surface: 'leaf',
          position: [x, 0, 0] as const,
        })),
      },
      {
        scope: 'garden',
        generation: 0,
        at: tick,
        tick,
        path: 'cpu',
        instances: placements.map(({ sample }, i) => ({
          instance: keys[i],
          generation: 0,
          mappingRevision: sample.topology,
          bindingRevision: sample.revision,
          sample,
        })),
      },
    )
  }
  const checks = []
  try {
    const view = await renderer.view({
      id: 'garden',
      document: render.define(
        'garden',
        sceneData({ textureSize: 4 }),
        f.frame(),
        f.environmentSlots(),
        f.surfaces(),
        f.standardMaterial(),
        characterGeometry({ prepass: true, occlusion: false }, 'cpu'),
        f.lightingSlots(),
        f.surfaceShading(),
        f.deferredLighting(),
        f.bilinearResolve(),
        f.simpleToneMap(),
        f.present(),
      ),
      world: world(frames[0], 1),
      camera: {
        position: [0, 0.8, 5],
        rotation: lookAt([0, 0.8, 5], [0, 0.8, 0]),
        near: 0.04,
        fov: 2 * Math.atan(45 / 125),
      },
      retain: true,
      jitter: false,
      size: [160, 90],
    })
    for (const [index, pair] of frames.entries()) {
      if (index) await view.update({ world: world(pair, index + 1) })
      view.render({ time: index / 60, delta: 1 / 60 })
      await device.idle()
      if (!read) continue
      const depth = await view.capture('scene.depth')
      const covered = [0, 0]
      for (let i = 0; i < 160 * 90; i++) if (depth.data[i] > 0) covered[Number(i % 160 >= 80)]++
      const hits = pair.map((p) =>
        p.hits.map(({ face, i, j, depth: expected }) => {
          const actual = depth.data[160 * j + i]
          if (!(Math.abs(actual - expected) < 1e-6))
            throw Error('Garden selection ' + JSON.stringify({ index, face, i, j, expected, actual }))
          return { face, i, j, expected, actual }
        }),
      )
      checks.push({
        angle: pair[1].angle,
        speed: pair[1].speed,
        revision: pair[1].sample.revision,
        hits,
        covered,
      })
    }
  } finally {
    renderer.dispose()
    await device.idle()
  }
  if (Object.values(deformationUsage(device)).some((n) => n !== 0)) throw Error('Unreleased garden')
  return checks
}
