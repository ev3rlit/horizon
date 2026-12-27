/** Ground from a raster of heights: drawing, shadows, queries, and operators that shape it. */
import {
  cycle,
  debugView,
  extent,
  input,
  lever,
  pass,
  read,
  texture,
  update,
  wgsl,
  write,
  f32,
} from '../../ir/build'
import { define, feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { defineFeature, parameter } from '../../ir/feature'
import type { Document, Material } from '../../ir/types'
import { declareField, fields, rasterFeature, type SpatialField } from '../field'
import { rasterModuleId } from '../field/operators'
import {
  drawDepth,
  drawTerrain,
  gridParts,
  inspectTerrain,
  normalModule,
  patchList,
  shapeModule,
} from './draw'
import { heightsId, terrainSlots } from './resources'
import { checkWindow, detailField, detailId, type GroundWindow } from './window'

export { terrainSlots, type TerrainFilter } from './resources'
export {
  planGround,
  moveGroundWindow,
  type GroundWindow,
  type GroundCut,
  type GroundInputs,
} from './window'
export { terrainHost, type TerrainHostOptions } from './host'
export * from './query'
export * from './flow'
export * from './erosion'
export { projectedTerrainMaterial } from './projected'

const surface = defineFeature({
  id: 'terrain',
  category: 'terrain',
  description: 'Draws a height field with levels of detail that slide into each other.',
  parameters: {
    columns: parameter.integer(2049, 'Most samples along x: a multiple of `quads`, plus 1.', {
      minimum: 9,
      maximum: 8193,
    }),
    rows: parameter.integer(2049, 'Most samples along z: a multiple of `quads`, plus 1.', {
      minimum: 9,
      maximum: 8193,
    }),
    quads: parameter.choice(32, [8, 16, 32, 64], 'Squares along the edge of a patch.'),
    detailCells: parameter.integer(
      0,
      'Cells across a moving detail field or zero for ordinary terrain.',
      { minimum: 0 },
    ),
    detailStep: parameter.number(0, 'Spacing in a moving detail field.', { minimum: 0, unit: 'm' }),
    detailSpace: parameter.text('world', 'The space of both fields of a moving detail window.'),
    protectedRadius: parameter.number(0, 'Radius of the area kept at full detail.', {
      minimum: 0,
      unit: 'm',
    }),
    filter: parameter.choice(
      'cubic',
      ['linear', 'cubic'],
      'Height interpolation between ground samples. Match the filter of groundOf.',
    ),
    refinement: parameter.integer(
      3,
      'How often the distance of samples is halved near the camera, where the ground follows a curve through the samples, `terrain.detail` and `surface.deformation`. 0 shows none of them.',
      { minimum: 0, maximum: 6 },
    ),
    closeDistance: parameter.number(
      0,
      'Distance within which that happens. It is raised to what the levels need at least: 1.7 diagonals of a patch.',
      { minimum: 0, maximum: 1e5, unit: 'm' },
    ),
    pixelError: parameter.number(
      2,
      'Largest vertical distance between the ground and the samples on screen.',
      { minimum: 0.1, maximum: 64, unit: 'px' },
    ),
    patches: parameter.integer(
      4096,
      'Most patches in a frame. When a view needs more, the error rises, and `render.terrain.pixelError` tells how far.',
      { minimum: 256, maximum: 65536 },
    ),
    relief: parameter.number(
      1,
      'Most that detail and deformation add or take. Culling leaves this much room.',
      { minimum: 0, maximum: 1000, unit: 'm' },
    ),
  },
  build: ({ columns, rows, quads, refinement, pixelError, patches, filter }) => {
    const list = patchList('terrain.seen', patches, { planes: input('camera.frustum') })
    const size = [columns - 1, rows - 1] as const
    const levels = Math.floor(Math.log2(Math.max(...size))) + 1
    return [
      gridParts(quads, patches),
      pass.host('terrain.select', {
        description: 'Chooses the patches that cover the ground.',
        operation: 'terrain.select',
        writes: [write('terrain.patches')],
        uniforms: { pixel_error: f32(pixelError, 'px') },
      }),
      ...list.parts,
      texture('terrain.slopes', {
        description: 'Slope along x and z, one texel per square of four samples, and means of them.',
        format: 'rg16float',
        size: extent.fixed(...size),
        mips: 'full',
        meaning: 'm/m',
      }),
      cycle('terrain.slopes', { update: update.onChange(`${rasterModuleId(heightsId)}.version`) }),
      pass.image('terrain.slopes0', {
        description: 'Slopes between samples.',
        cycle: 'terrain.slopes',
        reads: [read(heightsId, { as: 'heights' })],
        writes: [write('terrain.slopes', { as: 'slope', mip: 0 })],
        uniforms: { scale: f32(input(`${rasterModuleId(heightsId)}.scale`), '1/m') },
        program: wgsl`
          fn height(at: vec2u) -> f32 {
            return textureLoad(heights, vec2i(min(at, textureDimensions(heights, 0) - 1u)), 0).x;
          }
          fn kernel(id: vec3u) -> Out {
            let a = height(id.xy);
            let b = height(id.xy + vec2u(1u, 0u));
            let c = height(id.xy + vec2u(0u, 1u));
            let d = height(id.xy + 1u);
            return Out(vec4f(vec2f(b - a + d - c, c - a + d - b) * 0.5 * u.scale, 0.0, 0.0));
          }
        `,
      }),
      ...Array.from({ length: levels - 1 }, (_, i) =>
        pass.image(`terrain.slopes${i + 1}`, {
          description: 'Mean slopes of larger squares.',
          cycle: 'terrain.slopes',
          reads: [read('terrain.slopes', { as: 'finer', mip: i })],
          writes: [write('terrain.slopes', { as: 'slope', mip: i + 1 })],
          program: wgsl`
            fn kernel(id: vec3u) -> Out {
              let most = textureDimensions(finer, 0) - 1u;
              let p = min(id.xy * 2u, most);
              let q = min(p + 1u, most);
              return Out(0.25 * (textureLoad(finer, vec2i(p), 0) + textureLoad(finer, vec2i(q), 0)
                + textureLoad(finer, vec2i(vec2u(q.x, p.y)), 0)
                + textureLoad(finer, vec2i(vec2u(p.x, q.y)), 0)));
            }
          `,
        }),
      ),
      shapeModule(quads, refinement, filter),
      normalModule([columns, rows]),
      drawTerrain(list),
      ...inspectTerrain(list),
      lever('terrain.pixelError', {
        description: 'Largest error of the ground on screen, px.',
        controls: { kind: 'uniform', pass: 'terrain.select', name: 'pixel_error' },
        levels: [4, 2, 1].map((k) => pixelError * k),
      }),
      debugView('terrain.slopes', {
        description: 'Slope along x (red) and z (green); grey is level.',
        resource: 'terrain.slopes',
        show: 'vec3f(value.xy * 0.5 + 0.5, 0.5)',
      }),
      debugView('terrain.heights', {
        description: 'Lines of equal height, one shade per 100 m.',
        resource: heightsId,
        show: 'vec3f(fract(value.x * 0.01))',
      }),
    ]
  },
})
export type TerrainOptions = Omit<
  NonNullable<Parameters<typeof surface>[0]>,
  'columns' | 'rows' | 'detailCells' | 'detailStep' | 'detailSpace' | 'protectedRadius'
> &
  Readonly<{
    /** Most samples along x and z: multiples of `quads`, plus 1. A power of two times `quads` has
     * the cheapest view into the distance. */
    size?: readonly [number, number]
  }>

/** Ground from the raster `terrain.heights`, which `fieldHost` supplies. It draws the materials of the
 * set `terrain` and answers `terrain.height` and `terrain.normal`. Needs `terrainHost`. */
export function terrain(options: TerrainOptions = {}): Document {
  return makeTerrain(options)
}

function makeTerrain(options: TerrainOptions, window?: GroundWindow): Document {
  const { size = [2049, 2049], ...rest } = options
  return define(
    'terrain',
    terrainSlots(),
    rasterFeature(heightsId, {
      size,
      precision: 'full',
      description: 'Heights of the ground, m.',
      meaning: 'height in the world, m',
    }),
    declareField(
      'terrain.height',
      fields.add(
        fields.raster(heightsId, { filter: rest.filter ?? 'cubic' }),
        fields.add(
          fields.slot('terrain.detail'),
          fields.component(fields.slot('surface.deformation', { width: 4 }), 'x'),
        ),
      ),
      {
        description: 'Height of the ground with all details.',
        unit: 'm',
        range: [-2e4, 2e4],
      },
    ),
    declareField('terrain.normal', groundNormal(), {
      description: 'Normal of the ground from its samples.',
      range: [-1, 1],
    }),
    surface({
      ...rest,
      columns: size[0],
      rows: size[1],
      ...(window && {
        detailCells: window.cells,
        detailStep: window.stepM,
        detailSpace: window.space,
        protectedRadius: window.protectedRadiusM,
      }),
    }),
  )
}

/** Compose terrain with a moving, protected detail window. Bind planGround's bed to terrain.heights
 * and detail to ground.offset. Add terrainMaterial and, when casting shadows, terrainShadows. */
export function groundDocument(options: TerrainOptions, window: GroundWindow): Document {
  checkWindow(window)
  const { size = [2049, 2049], quads = 32, refinement = 3, filter = 'linear', relief = 1 } = options
  if (!refinement || filter !== 'linear' || !(relief > 0) || size.some((n) => (n - 1) % quads !== 0))
    fail(
      'groundWindow',
      ['terrain'],
      'A moving window needs linear interpolation, positive refinement and relief, and whole patches.',
    )
  const n = window.cells + 1
  return define(
    'ground',
    makeTerrain({ ...options, filter }, window),
    rasterFeature(detailId, {
      size: [n, n],
      precision: 'full',
      description: 'World-aligned difference from the terrain bed.',
      meaning: 'height displacement, m',
    }),
    declareField('terrain.detail', detailField(window), { unit: 'm', range: [-relief, relief] }),
  )
}
/** Rise of the ground along x and z per metre, as a field for masks and scattering. */
export const groundGradient = (): SpatialField<2> => fields.rasterGradient(heightsId)
/** Steepness of the ground: the tangent of its angle. */
export const groundSlope = (): SpatialField<1> => fields.length(groundGradient())
/** Height of the samples in the world, m. */
export const groundHeight = (): SpatialField<1> => fields.raster(heightsId)
/** Unit normal of the ground from its samples. */
export const groundNormal = (): SpatialField<3> => {
  const gradient = groundGradient()
  const against = (axis: 'x' | 'y') => fields.multiply(fields.component(gradient, axis), -1)
  return fields.normalize(fields.join(against('x'), 1, against('y')) as SpatialField<3>)
}

/** Moves a material to the ground: `terrain` draws it instead of the meshes. Its uv are metres. */
export const terrainMaterial = (material: Material): Material => ({ ...material, sets: ['terrain'] })

/** Draws the ground into the maps of `cascadedShadows`. Give it the same number of cascades. */
export function terrainShadows(
  options: Readonly<{ cascades?: number; patches?: number }> = {},
): Document {
  const { cascades = 4, patches = 4096 } = options
  if (!Number.isInteger(cascades) || cascades < 1 || cascades > 6)
    fail('terrainCascades', ['terrain.shadows', 'cascades'], 'Expected one to six terrain cascades.', {
      cascades,
    })
  return define(
    'terrain.shadows',
    feature(
      'terrain.shadows',
      { category: 'terrain', description: 'The ground as a caster of the shadows of the sun.' },
      ...Array.from({ length: cascades }, (_, i) => {
        const from = (what: string) => input(`shadow.cascade${i}.${what}`)
        const when = from('update')
        const list = patchList(`terrain.shadow${i}`, patches, { planes: from('planes'), when })
        return [
          ...list.parts,
          drawDepth(`terrain.shadow${i}.draw`, {
            list,
            when,
            depth: { resource: 'shadow.cascades', stage: 'moving', layer: i },
            matrix: from('matrix'),
            cell: from('cell'),
            origin: from('origin'),
          }),
        ]
      }).flat(),
    ),
  )
}
