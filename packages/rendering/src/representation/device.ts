/** Composable display routes for point samples, explicit surfels and extinction grids.
 * @module
 */
import { buffer, f32, input, lifetime, pass, read, texture, u32, vec3f, vec3u, write } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { sourceFeature } from '../ir/source'
import { gbufferWrites } from '../features/frame/resources'
import { columnShader, densityShader, sampleShader } from './device-shaders'

export { sampledHost, sampleIds, type SampledFrame, type SampledSource } from './device-host'

/** Rasterize independent points or oriented elliptical surfels in the shared opaque depth chain.
 * Attach sampledHost to supply the selection. The optional owner attachment is for inspection only. */
export const sampledGeometry = defineFeature({
  id: 'sampled.geometry',
  category: 'geometry',
  description: 'Draw point footprints and oriented surfels into the opaque frame.',
  parameters: {
    roughness: parameter.number(0.45, 'Perceptual roughness before slope filtering.', {
      minimum: 0,
      maximum: 1,
    }),
    identify: parameter.boolean(false, 'Write one-based sample indices for the selected block set.'),
  },
  build: ({ roughness, identify }) => {
    const common = {
      reads: [read('sampled.points', { as: 'sample_records' })],
      // Keep the attachment clear on an empty selection. Clip the spare instance
      // before fetching a record rather than issuing an invalidating zero draw.
      draw: { kind: 'vertices' as const, count: 6, instances: input('sampled.capacity') },
      uniforms: {
        intrinsic: f32(roughness),
        invalidate: u32(input('sampled.invalidate')),
        active_count: u32(input('sampled.count')),
      },
      cull: 'none' as const,
    }
    return [
      buffer('sampled.points', {
        struct: 'PointRecord',
        fields: {
          cell: 'vec3i',
          seed: 'u32',
          local: 'vec4f',
          albedo: 'vec4f',
          axis: 'vec4f',
          tangent: 'vec4f',
          slope: 'vec4f',
        },
        count: input('sampled.capacity'),
        lifetime: lifetime.persistent(),
      }),
      pass.host('sampled.upload', { operation: 'sampled.upload', writes: [write('sampled.points')] }),
      pass.raster('sampled.surface', {
        ...common,
        depth: { resource: 'scene.depth', stage: 'opaque' },
        writes: gbufferWrites(),
        program: {
          uses: ['frame.position', 'frame.motion', 'gbuffer.codec'],
          code: sampleShader(false),
        },
      }),
      ...(identify
        ? [
            texture('sampled.owner', {
              format: 'rgba8unorm',
              lifetime: lifetime.frame(),
              meaning: 'Little-endian index into sampleIds(frame). Zero means no sample.',
            }),
            pass.raster('sampled.identify', {
              effect: true,
              ...common,
              depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
              writes: [write('sampled.owner', { as: 'token', clear: [0, 0, 0, 0] })],
              program: { uses: ['frame.position'], code: sampleShader(true) },
            }),
          ]
        : []),
    ]
  },
})

function transfer(column: boolean) {
  return [
    buffer('sampled.density', {
      struct: 'DensityCell',
      fields: { sigma: 'f32' },
      count: input('sampled.cells'),
      lifetime: lifetime.persistent(),
    }),
    pass.host('sampled.fill', { operation: 'sampled.fill', writes: [write('sampled.density')] }),
    texture('sampled.transmission', {
      format: 'r32float',
      lifetime: lifetime.frame(),
      meaning: 'Fraction of incident radiance reaching the eye.',
    }),
    pass.image('sampled.integrate', {
      reads: [
        read('sampled.density', { as: 'cells' }),
        ...(column ? [] : [read('scene.depth', { as: 'wall', optional: true })]),
      ],
      writes: [write('sampled.transmission', { as: 'transmission' })],
      uniforms: {
        cell_size: f32(input('sampled.cellM')),
        grid_size: vec3u(input('sampled.size')),
        box_min: vec3f(input('sampled.origin')),
      },
      program: { uses: ['frame.position'], code: column ? columnShader : densityShader },
    }),
    // Only a temporal resolve asks for the mask. A separate pass keeps the colour
    // and mask blend operations legal on WebGL2 without indexed blending.
    pass.image('sampled.reactive', {
      reads: [read('sampled.transmission', { as: 'through' })],
      writes: [
        write('scene.reactive', { as: 'reactive', mode: 'modify', blend: 'max', commutes: true }),
      ],
      program: `fn kernel(id: vec3u) -> Out {
        return Out(vec4f(1.0-textureLoad(through,vec2i(id.xy),0).r));
      }`,
    }),
    pass.image('sampled.transfer', {
      reads: [read('sampled.transmission', { as: 'through' })],
      writes: [
        write('scene.color', { as: 'color', stage: 'volume', mode: 'modify', blend: 'premultiplied' }),
      ],
      uniforms: { source_radiance: vec3f(input('sampled.radiance')) },
      program: `fn kernel(id: vec3u) -> Out {
        let a = 1.0 - textureLoad(through,vec2i(id.xy),0).r;
        return Out(vec4f(u.source_radiance*a,a));
      }`,
    }),
  ]
}

/** Integrate a complete extinction grid in metres up to the first opaque hit.
 * A single constant source radiance is premultiplied by the absorbed fraction. */
export const densityVolume = defineFeature({
  id: 'sampled.volume',
  category: 'volume',
  description: 'Beer–Lambert transfer of an independent density block.',
  parameters: {},
  build: () => transfer(false),
})

/** Unoccluded orthographic +X projection. The full YZ footprint fills the output
 * independently of pixel aspect ratio. Use densityVolume for scene rays with depth. */
export const fieldProjection = defineFeature({
  id: 'field.projection',
  category: 'volume',
  description: 'Measure the linear transmission of a complete optical field along +X.',
  parameters: {},
  build: () => transfer(true),
})

/** Versioned calls for a rendering.source library. The two features can also be composed directly. */
export const sampledCalls = Object.freeze({
  'sampled.geometry@1': sourceFeature(sampledGeometry),
  'sampled.volume@1': sourceFeature(densityVolume),
  'field.projection@1': sourceFeature(fieldProjection),
})
