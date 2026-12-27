import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import {
  boxMesh,
  createRenderer,
  lookAt,
  sceneData,
  sceneHost,
  type RenderWorld,
} from '@everlight/rendering/host'
import { packed, type Clock } from './motion'

export const airModes = ['airFull', 'airPrefix'] as const
export type AirMode = (typeof airModes)[number]
export const airCount = 41

// In addition to final RGB, retain all 32 slices across an initial frame,
// interpolation, wind reversal and a later publication.
export async function air(device: Device, mode: AirMode, clock?: Clock) {
  const reuse = mode === 'airPrefix'
  const document = render.define(
    'lightSample',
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
    f.skyLighting({ aerialPrefixes: reuse }),
    f.ambientOcclusion(),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
  const world: RenderWorld = {
    id: 'sunlight',
    revision: 1,
    meshes: [boxMesh('box', 1)],
    textures: [],
    instances: [
      { id: 'column', mesh: 'box', surface: 'stone', position: [0, 1, 0], scale: [1.5, 2, 1.5] },
      { id: 'ground', mesh: 'box', surface: 'stone', position: [0, -0.5, 0], scale: [100, 1, 100] },
    ],
    surfaces: [{ id: 'stone', program: 'standard', baseColor: [0.38, 0.32, 0.25, 1], roughness: 0.33 }],
    environment: { 'weather.wind': [3, 0, 2], 'weather.cloudCoverage': 0.47 },
    lights: [
      {
        id: 'sun',
        kind: 'directional',
        direction: [0.63, -0.78, -0.28],
        color: [1, 0.94, 0.88],
        illuminance: 92000,
      },
    ],
  }
  const renderer = createRenderer({ device, modules: [sceneHost(), f.cloudHost(), f.shadowHost()] })
  try {
    const view = await renderer.view({
      id: 'radiance',
      document,
      world,
      retain: true,
      size: [160, 90],
      camera: {
        position: [0, 2, 5],
        rotation: lookAt([0, 2, 5], [0, 1, 0]),
        near: 0.04,
        fov: 1,
        iso: 100,
        aperture: 11,
        shutter: 1 / 125,
      },
      cycleOrder: 'dependency',
      cycleBudget: 3,
    })
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= airCount) throw Error('Light sample sequence')
        if (seq === 16)
          await view.update({
            world: {
              ...world,
              revision: 2,
              environment: { 'weather.wind': [-8, 0, 6], 'weather.cloudCoverage': 0.73 },
            },
          })
        clock?.reset(true)
        view.render({ time: seq / 60, delta: seq ? 1 / 60 : 0 })
        await device.idle()
        const report = view.inspect()
        const { execution, passes } = report
        const ran = passes.filter((p) => p.state === 'ran' || p.state === 'part').map((p) => p.pass)
        for (const id of [
          'atmosphere.aerial',
          'lighting.direct',
          'volume.march',
          'lighting.occlusion',
          'toneMapping.simple',
          'present.show',
          ...(reuse ? ['atmosphere.aerialPrefixes'] : []),
        ])
          if (ran.filter((k) => k === id).length !== 1)
            throw Error('Light pass missing or repeated ' + id)
        const shadowReads = execution
          .reads!.filter((v) => v.resource === 'cloud.shadowShare')
          .map(({ pass, valid, producer, copy, next, mix, revision }) => ({
            pass,
            valid,
            producer,
            copy,
            next,
            mix,
            revision,
          }))
        const { copy, next: following, mix, revision } = shadowReads[0]
        const cycles = execution.cycles.map(({ id, completed, charged }) => ({ id, completed, charged }))
        if (execution.warnings.length || cycles.reduce((v, c) => v + c.charged, 0) > 3)
          throw Error('Light schedule')
        const captures: Record<string, ReturnType<typeof packed>> = {}
        if (clock && [0, 7, 12, 23, 31, 40].includes(seq)) {
          for (let layer = 0; layer < 32; layer++)
            captures['slice' + layer] = packed(await view.capture('atmosphere.aerial', { layer }))
          for (const id of ['scene.resolved', 'lighting.shadow', 'display.color'])
            captures[id] = packed(await view.capture(id))
          if (reuse)
            for (const id of ['atmosphere.partialLight', 'atmosphere.partialThrough'])
              captures[id] = packed(await view.capture(id))
        }
        return {
          seq,
          shadowReads,
          light: [copy, following, mix, revision],
          cycles,
          bytes: report.metrics['render.resource.allocated.bytes'],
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
