import type { Texture, Write } from '../../ir/types'
import { extent, lifetime, texture, write } from '../../ir/build'

/** The textures in which features meet. A feature reads and writes them by id and never learns
 * who else does, so one can be added, replaced or left out without a change to the others. */
export const frameTextures = (history: Readonly<{ depth: number; resolved: number }>): Texture[] => {
  const keep = (frames: number) => (frames ? lifetime.history(frames) : lifetime.frame())
  return [
    texture('scene.depth', {
      description: 'Depth of the nearest opaque surface.',
      format: 'depth32float',
      lifetime: keep(history.depth),
      // What is drawn as `occluder` hides other things from culling before the rest is drawn.
      stages: ['occluder', 'opaque'],
      depthChain: { stages: ['occluder', 'opaque'], initial: 0 },
      meaning: 'reversed depth: 1 at the near plane, 0 at infinity',
    }),
    texture('gbuffer.albedo', {
      description: 'Diffuse colour of the surface and the occlusion of its material.',
      format: 'rgba8unorm-srgb',
      stages: ['opaque', 'decal'],
      meaning: 'rgb diffuse reflectance, a occlusion',
    }),
    texture('gbuffer.normal', {
      description: 'Shading normal, roughness and metallic.',
      format: 'rgba16float',
      stages: ['opaque', 'decal'],
      meaning: 'xy octahedral world normal in [-1, 1], z perceptual roughness, w metallic',
    }),
    texture('gbuffer.material', {
      description: 'What the lighting needs to know beyond the standard surface.',
      format: 'rgba8unorm',
      stages: ['opaque', 'decal'],
      meaning: 'r shading model / 255, g transmission, b wetness, a reactive mask',
    }),
    texture('gbuffer.motion', {
      description: 'Movement of the surface since the previous frame, without jitter.',
      format: 'rg16float',
      stages: ['opaque'],
      meaning: 'current UV - previous UV',
    }),
    texture('scene.reactive', {
      description:
        'Share of a pixel that is covered by what gbuffer.motion does not follow, such as particles, glass and water. Whoever draws it blends with `max`.',
      format: 'r8unorm',
      meaning: '0 the surface alone, 1 nothing that an earlier frame knew',
    }),
    texture('scene.color', {
      description: 'Radiance of the scene before exposure.',
      format: 'rgba16float',
      stages: ['emissive', 'lighting', 'sky', 'water', 'volume', 'glass', 'particles'],
      meaning: 'scene-linear luminance, cd/m^2',
    }),
    texture('scene.resolved', {
      description: 'The scene at output size, after antialiasing or upscaling.',
      format: 'rgba16float',
      size: extent.output(),
      lifetime: keep(history.resolved),
      stages: ['resolve', 'depthOfField', 'motionBlur', 'bloom', 'lens', 'film'],
      meaning: 'scene-linear luminance, cd/m^2',
    }),
    texture('display.color', {
      description: 'The image as the screen gets it.',
      format: 'rgba8unorm',
      size: extent.output(),
      lifetime: lifetime.frame(),
      stages: ['toneMapping', 'overlay'],
      meaning: 'display encoded sRGB',
    }),
  ]
}

/** Lists the outputs `albedo`, `normal`, `material` and `motion` of a raster pass that draws
 * opaque surfaces. Several such passes may share the stage, because the depth test decides. */
export const gbufferWrites = (): readonly Write[] =>
  (['albedo', 'normal', 'material', 'motion'] as const).map((as) =>
    write(`gbuffer.${as}`, { as, stage: 'opaque', commutes: true, clear: [0, 0, 0, 0] }),
  )
