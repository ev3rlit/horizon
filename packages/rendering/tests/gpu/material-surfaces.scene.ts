/** Neutral test surfaces on tiles of a square metre, seen straight from above. What each tile
 * has to show follows from its numbers, which the test computes on its own. */
import {
  bilinearResolve,
  environmentSlots,
  frame,
  geometry,
  present,
  simpleToneMap,
  surfaces,
} from '../../src/features'
import {
  planeMesh,
  sceneData,
  sceneHost,
  type RenderScene,
  type Quaternion,
  type TextureData,
  type Vec3,
} from '../../src/host'
import { feature, module, render, wgsl } from '../../src/index'
import type { Material } from '../../src/index'
import {
  color,
  defineMaterial,
  field,
  layer,
  mapping,
  mask,
  point,
  shading,
  slope,
  standardMaterial,
  surface,
  texture,
  type Mapping,
  type Surface,
} from '../../src/features/material'

/** Pixels per metre. */
export const resolution = 64
export const columns = 8
/** Puts the border between two cells of the world into the middle of the seventh column. */
export const middle: Vec3 = [1021.5, 0, 0]
export const height = 20

const own = point.object({ shared: true })
const x = field.coordinate('x', own)
const z = field.coordinate('z', own)

export const plain = {
  color: [0.2, 0.4, 0.6],
  roughness: 0.4,
  occlusion: 0.8,
  relief: 0.3,
  depth: 0.1,
} as const
export const other = {
  color: [0.8, 0.3, 0.1],
  roughness: 0.8,
  metallic: 1,
  occlusion: 0.4,
  relief: 0.6,
  depth: 0.05,
} as const
const base = surface.of(plain)
const top = surface.of({ ...other, emissive: [100, 200, 300] })
/** Rises by 0.3 m per metre along x, and by 0.5 along z. */
const alongX = surface.of({ ...plain, relief: field.add(0.5, field.multiply(x, 0.3)), depth: 1 })
const alongZ = slope.of(z, 0.5)

/** Shows where a mapping samples: u as roughness and v as metallic. */
const readout = (at: Mapping) =>
  surface.of({
    roughness: texture.channel('metallicRoughness', 'g', at),
    metallic: texture.channel('metallicRoughness', 'b', at),
    slope: texture.slope(at),
  })
const planar = mapping.planar({ size: 2 })
const triplanar = mapping.triplanar({ size: 2, sharpness: 64 })

type Tile = Readonly<{
  surface?: Surface
  material?: Material
  turn?: Quaternion
  row?: Partial<RenderScene['world']['surfaces'][number]>
}>
const about = (axis: 'x' | 'y' | 'z', degrees: number): Quaternion => {
  const half = (degrees * Math.PI) / 360
  const s = Math.sin(half)
  return [axis === 'x' ? s : 0, axis === 'y' ? s : 0, axis === 'z' ? s : 0, Math.cos(half)]
}
const ramps = { textures: { metallicRoughness: 'ramps', normal: 'tilted', height: 'half' } }
export const amounts = { wetness: 0.25, snow: 1 } as const

export const tiles: Readonly<Record<string, Tile>> = {
  base: { surface: base },
  top: { surface: top },
  none: { surface: surface.layers(base, layer(top, 0)) },
  whole: { surface: surface.layers(base, layer(top, 1)) },
  half: { surface: surface.layers(base, layer(top, 0.5, { softness: 0.5, follow: 0.25 })) },
  low: {
    // Only where the surface below is low, which it is not here.
    surface: surface.layers(base, layer(top, field.smooth(surface.relief(surface.below()), 0.2, 0.1))),
  },
  nested: {
    surface: surface.layers(
      surface.layers(base, layer(top, 1)),
      layer(surface.layers(top, layer(base, 1)), 1, { follow: 0 }),
    ),
  },
  sloped: { surface: alongX },
  turned: { surface: alongX, turn: about('y', 90) },
  detail: { surface: surface.detail(alongX, alongZ) },
  added: { surface: surface.of({ ...plain, slope: slope.add(slope.of(x, 0.3), alongZ) }) },
  followed: { surface: surface.layers(alongX, layer(surface.of({ slope: alongZ }), 1, { follow: 1 })) },
  buried: { surface: surface.layers(alongX, layer(surface.of({ slope: alongZ }), 1, { follow: 0 })) },
  damp: { surface: surface.wet(base, mask.slot('environment.wetness'), { porosity: 0.8 }) },
  flooded: { surface: surface.wet(alongX, 1) },
  settled: { surface: surface.settle(alongX, top, mask.slot('environment.snow')) },
  steep: { surface: surface.settle(base, top, 1), turn: about('z', 70) },
  bare: { surface: surface.settle(base, top, 0) },
  coat: { surface: surface.with(base, { shading: shading.clearCoat(0.6, 0.2) }) },
  grooves: {
    surface: surface.with(base, { shading: shading.anisotropic(0.75, { axis: 'x', at: own }) }),
  },
  scatter: { surface: surface.with(base, { shading: shading.subsurface(0.45) }) },
  thin: { surface: surface.with(base, { shading: shading.thin(0.72) }) },
  reactive: { surface: surface.with(base, { reactive: 0.5, roughness: 0.9, metallic: 0.3 }) },
  cut: { surface: surface.with(base, { alpha: 0.4 }) },
  kept: { surface: surface.with(base, { alpha: 0.6 }) },
  clear: {
    material: defineMaterial('clear', surface.with(base, { alpha: 0.6 }), { transparent: true }),
  },
  table: {
    material: standardMaterial('table'),
    row: {
      baseColor: [0.5, 0.25, 0.125, 1],
      roughness: 0.6,
      metallic: 0.25,
      normalScale: 0.5,
      ...ramps,
    },
  },
  composed: {
    surface: surface.standard(),
    row: {
      baseColor: [0.5, 0.25, 0.125, 1],
      roughness: 0.6,
      metallic: 0.25,
      normalScale: 0.5,
      ...ramps,
    },
  },
  lit: { material: standardMaterial('lit', { emissive: true }), row: { emissive: [10, 20, 40] } },
  extra: {
    surface: surface.of({ roughness: field.extra(1), metallic: field.extra(6), color: color.surface() }),
    row: { extra: [0, 0.35, 0, 0, 0, 0, 0.65, 0], baseColor: [0.1, 0.2, 0.3, 1] },
  },
  planar: { surface: readout(planar), row: ramps },
  uv: { surface: readout(mapping.uv({ scale: 0.8, offset: [0.1, 0.05] })), row: ramps },
  up: { surface: readout(triplanar), row: ramps },
  east: { surface: readout(triplanar), row: ramps, turn: about('z', -55) },
  west: { surface: readout(triplanar), row: ramps, turn: about('z', 55) },
  south: { surface: readout(triplanar), row: ramps, turn: about('x', 55) },
  north: { surface: readout(triplanar), row: ramps, turn: about('x', -55) },
  repeated: {
    surface: readout(mapping.planar({ size: 0.5 })),
    row: { textures: { metallicRoughness: 'waves' } },
  },
  scattered: {
    surface: readout(mapping.stochastic(mapping.planar({ size: 0.5 }), { patches: 1, turning: 1 })),
    row: { textures: { metallicRoughness: 'waves' } },
  },
  parallax: {
    surface: readout(mapping.parallax(mapping.uv({ scale: 0.6, offset: [0.2, 0.2] }), { depth: 0.2 })),
    row: ramps,
  },
  slanted: {
    surface: readout(
      mapping.parallax(mapping.uv({ scale: 0.6, offset: [0.2, 0.2] }), { depth: 0.2, steps: 64 }),
    ),
    row: { textures: { ...ramps.textures, height: 'ramps' } },
  },
  unresolved: {
    surface: surface.of({
      roughness: 0.3,
      relief: field.remap(field.noise({ at: own, size: 0.002 }), [-1, 1]),
      depth: 0.0004,
    }),
  },
}
export const names = Object.keys(tiles)
export const rows = Math.ceil(names.length / columns)
/** Where the middle of a tile lies, seen from the middle of them all, m. */
export const placeOf = (name: string): readonly [x: number, z: number] => {
  const i = names.indexOf(name)
  return [((i % columns) - columns / 2 + 0.5) * 1, (Math.floor(i / columns) - rows / 2 + 0.5) * 1]
}

const side = 256
const image = (id: string, f: (u: number, v: number) => readonly number[]): TextureData => ({
  id,
  width: side,
  height: side,
  encoding: 'data',
  pixels: Uint8Array.from({ length: side * side * 4 }, (_, i) => {
    const [px, py] = [(i >> 2) % side, Math.floor((i >> 2) / side)]
    return Math.round(255 * (f((px + 0.5) / side, (py + 0.5) / side)[i & 3] ?? 1))
  }),
})
const turn = 2 * Math.PI
/** The normal map: a tilt of 0.3 towards growing u. */
export const tilt = 0.3
const long = Math.hypot(tilt, 1)

export default {
  document: render.define(
    'material.surfaces',
    sceneData({ textureSize: side }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    feature(
      'test.weather',
      { category: 'environment', description: 'Fixed amounts.' },
      ...Object.entries(amounts).map(([what, amount]) =>
        module(`test.${what}`, {
          description: 'A fixed amount.',
          fills: `environment.${what}`,
          code: wgsl`fn environment_${what}(p: vec3f) -> f32 { return ${amount.toFixed(3)}; }`,
        }),
      ),
    ),
    ...names.map((name) => tiles[name].material ?? defineMaterial(name, tiles[name].surface!)),
  ),
  world: {
    id: 'surfaces',
    revision: 1,
    meshes: [planeMesh('tile', { width: 0.94, depth: 0.94 })],
    textures: [
      image('ramps', (u, v) => [u, u, v, 1]),
      image('tilted', () => [0.5 + (0.5 * tilt) / long, 0.5, 0.5 + 0.5 / long, 1]),
      image('half', () => [0.5, 0.5, 0.5, 1]),
      image('waves', (u, v) => [1, 0.5 + 0.4 * Math.sin(turn * u) * Math.cos(turn * v), 0.5, 1]),
    ],
    surfaces: names.map((name) => ({ id: name, program: name, ...tiles[name].row })),
    instances: names.map((name) => {
      const [px, pz] = placeOf(name)
      return {
        id: name,
        mesh: 'tile',
        surface: name,
        position: [middle[0] + px, middle[1], middle[2] + pz] as Vec3,
        rotation: tiles[name].turn ?? [0, 0, 0, 1],
      }
    }),
    lights: [],
    environment: {},
  },
  camera: {
    position: [middle[0], height, middle[2]],
    // Down, with x to the right and z to the bottom of the picture.
    rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    fov: 2 * Math.atan(rows / 2 / height),
    near: 0.1,
  },
  size: [columns * resolution, rows * resolution],
  modules: [sceneHost()],
} satisfies RenderScene
