import { material, module, u32, f32, wgsl } from '../../ir/build'
import { fail } from '../../ir/fault'
import type { TextureData } from '../../scene/types'
import { farSurfaceModule } from './shader'
import { unit } from './sampling'

/** Encode the raw test before filtering. A scene color texture's mips are made in linear light
 * (scene/images); zeros outside the mask turn each color channel into its covered integral.
 * The runtime material divides by filtered alpha exactly once. */
export function areaTexture(texture: TextureData, cutoff: number, id: string): TextureData {
  unit(cutoff, 'cutoff')
  if (texture.encoding !== 'color' || texture.pixels.length !== texture.width * texture.height * 4)
    fail('farMask', ['surface', id], 'Use an RGBA color texture with an unfiltered mask.')
  const pixels = texture.pixels.slice()
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] / 255 < cutoff) pixels.fill(0, i, i + 4)
    else pixels[i + 3] = 255
  }
  return { ...texture, id, pixels }
}

/** Applies the same mask in every standard masked raster pass. Input is an areaTexture with
 * unit alpha multipliers. Use hashed for persistent light caches; stochastic requires a
 * temporal consumer. Optional displacement is in metres and must fit geometry.displacement. */
export function farMaskMaterial(
  id: string,
  options: {
    mode: 'hashed' | 'stochastic'
    seed: number
    displacement?: { amplitude: number; cycles: number; speed: number }
  },
) {
  const { mode, seed, displacement: d } = options
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    fail('farSeed', ['surface', id], 'Expected an unsigned seed.')
  if (
    d &&
    (!(d.amplitude >= 0 && d.cycles > 0) || ![d.amplitude, d.cycles, d.speed].every(Number.isFinite))
  )
    fail('farDisplacement', ['surface', id], 'Invalid displacement profile.')
  return material(id, {
    sets: ['opaque', 'masked'],
    doubleSided: true,
    modules: [
      farSurfaceModule,
      module(id + '.surface', {
        description: 'Conditional linear albedo and a single stochastic depth decision.',
        fills: 'material.surface',
        uses: [
          'surface.types',
          'surface.standard',
          'surface.normals',
          farSurfaceModule.id,
          ...(mode === 'stochastic' ? ['temporal.phase'] : []),
        ],
        uniforms: { far_mask_seed: u32(seed) },
        code: wgsl`
    fn material_surface(input: SurfaceInput) -> Surface {
      var surface = surface_standard(input);
      let row = surface_table[input.surface];
      let mask = scene_color_texture(row.textures.x, input.uv, input.dx, input.dy, vec4f(1.0)).a;
      let width = max(max(length(input.dx), length(input.dy)), 0.0000001);
      let sample_value = ${mode === 'hashed' ? 'far_hash(input.uv, width, u.far_mask_seed)' : 'far_rank(input.uv / exp2(floor(log2(width))), temporal_phase(), u.far_mask_seed)'};
      surface.alpha = select(0.0, 1.0, far_hit(mask, sample_value));
      surface.albedo = surface.albedo / max(mask, 0.0000001);
      surface.roughness = surface_antialias(surface.roughness, surface.normal);
      return surface;
    }`,
      }),
      ...(d
        ? [
            module(id + '.offset', {
              description: 'The same material wave is evaluated at both motion endpoints.',
              fills: 'material.offset',
              uses: ['surface.types'],
              uniforms: {
                far_amplitude: f32(d.amplitude, 'm'),
                far_cycles: f32(d.cycles),
                far_speed: f32(d.speed),
              },
              code: wgsl`fn material_offset(input: VertexInput, time: f32) -> vec3f {
      return input.normal * (u.far_amplitude * sin(6.2831853 * (input.uv.x * u.far_cycles + time * u.far_speed)));
    }`,
            }),
          ]
        : []),
    ],
  })
}
