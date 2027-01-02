import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { standardMaterial } from '../../src/features'
import { boxMesh, type Light } from '../../src/host'
import { render, type Document } from '../../src/index'
import * as lighting from '../../src/lighting'
import { freezeFrame } from '../../src/offline/frame'
import * as radiance from '../../src/radiance/renderer'
import { lit } from './lighting.world'

// A white wall and a lit sign face the camera. A second wall behind the eye
// returns light from the same sign. Black sky isolates its indirect contribution.
const sign = radiance.panel({
  id: 'sign',
  position: [1.4, 0.65, -3.9],
  direction: [0, 0, 1],
  right: [1, 0, 0],
  width: 0.6,
  height: 0.5,
  range: 12,
  luminance: [160, 48, 24],
})
const steady: Extract<Light, { kind: 'point' }> = {
  id: 'steady',
  kind: 'point',
  position: [0, 0, -1],
  color: [1, 1, 1],
  range: 12,
  candela: 80,
}
const size = [96, 96] as const
const frame = () =>
  freezeFrame(
    {
      document: lit('wall', standardMaterial('glow', { emissive: true })),
      world: {
        id: 'lab',
        revision: 1,
        environment: {},
        textures: [],
        meshes: [boxMesh('box')],
        surfaces: [
          {
            id: 'wall',
            program: 'standard',
            baseColor: [0.85, 0.85, 0.85, 1],
            roughness: 0.7,
            metallic: 0,
          },
          {
            id: 'glow',
            program: 'glow',
            baseColor: [0, 0, 0, 1],
            roughness: 1,
            metallic: 0,
            emissive: sign.emissive,
          },
        ],
        instances: [
          { id: 'front', surface: 'wall', mesh: 'box', position: [0, 0, -4.25], scale: [10, 10, 0.5] },
          { id: 'back', surface: 'wall', mesh: 'box', position: [0, 0, 1.75], scale: [12, 12, 0.5] },
          {
            id: 'sign',
            surface: 'glow',
            mesh: 'box',
            position: [1.4, 0.65, -3.91],
            scale: [0.6, 0.5, 0.02],
          },
        ],
        lights: [steady, sign.light],
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 },
      size,
    },
    { time: 0 },
  )

function delta(a: Float32Array, b: Float32Array) {
  let maximum = 0
  for (let i = 0; i < a.length; i++) maximum = Math.max(maximum, Math.abs(a[i] - b[i]))
  return maximum
}
async function run(backend: 'webgpu' | 'webgl2') {
  const canvas = document.querySelector('canvas')!
  canvas.width = size[0]
  canvas.height = size[1]
  const device =
    backend === 'webgpu'
      ? await createWebGPUDevice({ canvas, debug: true })
      : await createWebGL2Device({ canvas, debug: true })
  const session = radiance.session(device, { retain: true })
  try {
    const f = frame()
    const direct = render.define('foreground', radiance.policy(), lighting.layers())
    const field = render.define(
      'field',
      radiance.policy({ gi: true }),
      lighting.layers({ hybrid: true, virtual: true }),
    )
    const lights = radiance.bindings([steady, sign.light])
    const draw = async (policy: Document, bindings = lights) => {
      const result = await session.draw(f, policy, bindings)
      await result.done
      await session.projection.controller.residency(device).flush()
      await new Promise((resolve) => setTimeout(resolve, 0))
      return result
    }
    await draw(direct)
    const base = await lighting.readLayers(session.view!)
    const cold = await draw(field)
    const initial = await lighting.readLayers(session.view!)
    const passes = new Set<string>()
    let count = 0
    let state = cold
    for (; count < 150 && !state.cache?.cells.length; count++) {
      state = await draw(field)
      for (const pass of state.report.passes) {
        if (
          pass.state === 'ran' &&
          /^(probes\.face|lighting\.(partial|reduce|publish|hit|filter))/.test(pass.pass)
        )
          passes.add(pass.pass)
      }
    }
    const { budget, virtual, published } = state.cache!
    const used = await lighting.readLayers(session.view!)
    const confidence = await lighting.readConfidence(session.view!)
    const rows = new Set(state.cache!.cells.map(({ value }) => value.row))
    let supported = 0,
      litPixels = 0,
      wrongOwner = 0,
      closure = 0,
      peak = 0
    for (let i = 0; i < confidence.surface.length; i++) {
      if (confidence.confidence[i] > 0) {
        supported++
        if (!rows.has(confidence.row[i])) wrongOwner++
        if (used.indirect[3 * i] > 0) litPixels++
      }
      for (let c = 0; c < 3; c++) {
        const j = i * 3 + c
        peak = Math.max(peak, used.indirect[j])
        closure = Math.max(
          closure,
          Math.abs(used.total[j] - used.emission[j] - used.direct[j] - used.indirect[j]),
        )
      }
    }
    const dark = await draw(field, radiance.bindings([{ ...steady, candela: 0 }, sign.light]))
    const blackout = await lighting.readConfidence(session.view!)
    await draw(direct)
    const restored = await lighting.readLayers(session.view!)
    const reattached = await draw(field)
    return {
      size,
      draws: count,
      acquired: state.selected,
      published,
      completed: virtual?.completed,
      passes: [...passes],
      observed: virtual?.observed,
      candidates: virtual?.candidates,
      reason: budget?.reason,
      supported,
      litPixels,
      wrongOwner,
      closure,
      peak,
      emission: Math.max(...base.emission),
      direct: Math.max(...base.direct),
      firstContribution: Math.max(...initial.indirect),
      emissionDelta: delta(base.emission, used.emission),
      directDelta: delta(initial.direct, used.direct),
      unlinkedDelta: delta(base.total, restored.total),
      restoredCold: reattached.cache?.cells.length,
      changedRows: dark.cache?.cells.length,
      changedSupport: Math.max(...blackout.confidence),
    }
  } finally {
    session.dispose()
  }
}
export type Scope = { radianceGI: typeof run }
;(globalThis as unknown as Scope).radianceGI = run
