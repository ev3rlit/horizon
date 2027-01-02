import { extent, feature, lifetime, pass, read, render, texture, write } from '@everlight/rendering'
import { frame, present, simpleToneMap, fieldHost, rasterFeature } from '@everlight/rendering/features'
import { sceneData, sceneHost, type RenderScene } from '@everlight/rendering/host'
import {
  createMaterialGraph,
  materialPalette,
  materialPrimitives,
  materialTransferSampler,
  materialTransferPass,
  materialTransferPixel,
  materialTransferMaps,
} from '@everlight/rendering/material'
import { catalogEntries, catalogVariants, openCatalogEntry } from '../../../../libraries/materials/catalog/index'

export const width = 32
// Rows are independent material states. The background is invariant along Y,
// so a vertical tap never reads the light or transmission of another sample.
export const rows = catalogEntries
  .filter((entry) => entry.family.startsWith('X'))
  .flatMap((entry) =>
    catalogVariants(entry.id).map((state) => {
      const file = openCatalogEntry(entry.id, state)
      const g = createMaterialGraph({
        functions: materialPrimitives,
        palette: materialPalette,
        source: file,
      })
      const spec = file.catalog!.optics!
      const sample = g.inspect('material', 'value', { width: 1, height: 1, extentM: entry.extentM! })
      if (!sample.ok) throw new Error(JSON.stringify(sample.error))
      const sampleAt = materialTransferSampler(spec, sample.value)
      const tilted =
        spec.regions.length === 1 &&
        spec.regions[0].shape.kind === 'slab' &&
        !spec.regions[0].material.extinction
      const tangent = tilted ? 0.31 : 0
      const { paths, roughness, coverage } = sampleAt(0, {
        originM: [-tangent, 0, 1],
        direction: [tangent, 0, -1],

        incident: [1, 1, 1],
      })
      const texel = materialTransferPixel(paths, {
        backgroundZM: -1,
        pixelM: 0.002,
        incidentXYM: [tangent, 0],
        roughness,
        coverage,
        reflection: [0.64, 0.7, 0.78],
        diffusion: [paths[0].scattered * 0.17, paths[1].scattered * 0.12, paths[2].scattered * 0.1],
      })
      const channel = texel.channel.map(([x, y, w, r]) => [
        Math.round(x),
        Math.round(-y),
        w,
        Math.round(r),
      ])
      return { id: entry.id, state, texel, channel, light: texel.light }
    }),
  )
const channels = ['transfer.red', 'transfer.green', 'transfer.blue'] as const
const lighting = 'transfer.lighting',
  background = 'transfer.grid',
  result = 'transfer.resolved'
const keys = [...channels, lighting]
const maps = materialTransferMaps(
  width,
  rows.length,
  rows.flatMap(({ texel }) => Array.from({ length: width }, () => texel)),
)
const rasters = Object.fromEntries(keys.map((key, i) => [key, maps[i]]))
const image = feature(
  'transfer.test',
  { category: 'test', description: 'Resolve optical light paths against a striped background.' },
  ...[background, result].map((id) =>
    texture(id, { format: 'rgba16float', size: extent.output(), lifetime: lifetime.frame() }),
  ),
  pass.image('transfer.lines', {
    writes: [write(background, { as: 'stripes' })],
    program: 'fn kernel(id: vec3u) -> Out {return Out(vec4f(f32((id.x / 2u) % 2u)));}',
  }),
  materialTransferPass('transfer.resolve', { channels, light: lighting, background, output: result }),
  pass.image('transfer.show', {
    reads: [read(result, { as: 'resolved' })],
    writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
    program: 'fn kernel(id: vec3u) -> Out {return Out(textureLoad(resolved, vec2i(id.xy), 0));}',
  }),
)

export default {
  document: render.define(
    'test.transfer',
    sceneData({ textureSize: 4 }),
    frame(),
    ...keys.map((key) => rasterFeature(key, { size: [width, rows.length], channels: 4 })),
    image,
    simpleToneMap(),
    present(),
  ),
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [width, rows.length],
  modules: [sceneHost(), fieldHost({ rasters })],
} satisfies RenderScene
