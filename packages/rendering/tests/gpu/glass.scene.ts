import { render } from '../../src/index'
import {
  bilinearResolve,
  frame,
  geometry,
  glassParameters,
  layeredGlass,
  lightingSlots,
  present,
  simpleToneMap,
  standardMaterial,
  surfaces,
} from '../../src/features'
import { sceneData, type Instance, type RenderScene, type Renderer, type Surface } from '../../src/host'

const panel = (id: string, reflection: number, transmission: number): Surface => ({
  id,
  program: 'pane',
  baseColor: [1, 1, 1, 1],
  metallic: 0,
  roughness: 0.1,
  emissive: [reflection, reflection, reflection],
  extra: glassParameters({ transmission, thickness: 0, ior: 1, absorption: [0, 0, 0] }),
})
// A narrow frustum and unit refractive index isolate transport from angle-dependent
// reflection. The light in each sheet is prescribed independently of its transmittance.
const columns: readonly (readonly [number, ...number[]])[] = [
  [0.2, 0.8, 0.6], // A over B
  [0.2, 0.8, 0.6], // same positions, reverse submission
  [0.2, 0.5, 0.6], // B over A
  [0.7, 0.8, 0.6], // A alone
  [0.9, 0.8, 0.6], // opaque
  [0.2, 0.8, 0.8], // ambiguous
  [0.2, 0.8, 0.7, 0.6, 0.5, 0.4], // one too many
]
const near = 0.1
const half = 0.01
const cells = columns.flatMap((depths, column) => {
  const items = depths.map((z, layer): Instance => {
    const d = near / z
    return {
      id: 'sheet' + column + '_' + layer,
      mesh: 'quad',
      surface: !layer ? 'wall' : layer === 1 ? 'a' : 'b',
      position: [(2 * column + 1 - columns.length) * half * d, 0, -d],
      scale: [half * d * 0.85, half * d * 0.85, 1],
    }
  })
  return column === 1 ? items.reverse() : items
})

export const glassScene = (inspect = true): RenderScene => ({
  document: render.define(
    'glass.probe',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    geometry({ occlusion: false, minimumPixels: 0, counters: false, transition: 0, displacement: 0 }),
    standardMaterial('wall', { emissive: true }),
    standardMaterial('pane', { transparent: true, doubleSided: true }),
    lightingSlots(),
    layeredGlass({ inspect }),
    bilinearResolve(),
    simpleToneMap(),
    present(),
  ),
  world: {
    id: 'glass.probe',
    revision: 0,
    textures: [],
    meshes: [
      {
        id: 'quad',
        positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      },
    ],
    surfaces: [
      { id: 'wall', program: 'wall', emissive: [0.4, 0.4, 0.4] },
      panel('a', 0.1, 0.8),
      panel('b', 0.3, 0.5),
    ],
    instances: cells,
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near, fov: 2 * Math.atan(half) },
  size: [32 * columns.length, 32],
})

/** Checks the actual two render targets of one small view without starting another device. */
export async function checkGlass(renderer: Renderer) {
  const view = await renderer.view({
    id: 'glassInspection',
    ...glassScene(),
    size: [224, 32],
    retain: true,
    jitter: false,
  })
  try {
    view.render({ time: 0, delta: 1 / 60 })
    const hdr = await view.capture('scene.color')
    const report = await view.capture('glass.inspection')
    const samples = columns.map((_, i) => {
      const start = (16 * hdr.width + 32 * i + 16) * 4
      const rgb = Array.from(hdr.data.slice(start, start + 3))
      const [first, count, issue, offender] = report.data.slice(start, start + 4)
      return { column: i, rgb, first, count, issue, offender }
    })
    verifyGlassSamples(samples)
    return samples
  } finally {
    view.dispose()
  }
}
/** Replay the same probe checks on a saved report without a renderer or a device. */
export function verifyGlassSamples(samples: Awaited<ReturnType<typeof checkGlass>>) {
  const values = [0.5, 0.5, 0.51, 0.42, 0.4]
  if (!Array.isArray(samples) || samples.length !== columns.length) throw Error('Missing glass probes')
  for (const [i, measured] of samples.entries()) {
    const { column, first, count, issue, offender, rgb } = measured
    const expected = values[i]
    const wanted = [2, 2, 2, 1, 0, 1, 5][i]
    const problem = i === 5 ? 1 : i === 6 ? 2 : 0
    const id = (layer: number) => cells.findIndex((x) => x.id === 'sheet' + i + '_' + layer) + 1
    const owner = i === 4 ? 0 : id(i === 2 ? 2 : 1)
    const invalidTie =
      i === 5 && !((first === id(1) && offender === id(2)) || (first === id(2) && offender === id(1)))
    if (
      column !== i ||
      !Array.isArray(rgb) ||
      rgb.length !== 3 ||
      !rgb.every(Number.isFinite) ||
      issue !== problem ||
      count !== wanted ||
      (i !== 5 && first !== owner) ||
      invalidTie ||
      (i !== 5 && offender !== (i === 6 ? id(5) : 0)) ||
      (expected !== undefined && !rgb.every((value) => Math.abs(value - expected) <= 0.002))
    ) {
      throw Error(
        'Glass probe failed: ' + JSON.stringify({ measured, expected, wanted, problem, owner }),
      )
    }
  }
}
export default glassScene()
