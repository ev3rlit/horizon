import { module, slot, wgsl } from '../../ir/build'
import { defineFeature } from '../../ir/feature'
import { fieldSlot } from '../field'

/** The height that stands for no water at all, m. */
export const nowhere = -1e5

/** Declares what others may know about water, and what makes it: waves as one source, bodies as
 * fields, and what the light of its picture is made of. Without a feature that fills them there is
 * no water. */
export const waterSlots = defineFeature({
  id: 'water.slots',
  category: 'water',
  description: 'Surface, level and flow of water, and the sources of its waves and reflections.',
  parameters: {},
  build: () => [
    slot('water.surface', {
      description:
        'The surface of the water over a place, waves included: height relative to the camera, x and z of its unit normal, and the share under foam. Far below everything where there is no water.',
      signature: 'fn water_surface(p: vec2f) -> vec4f',
      fallback: 'return vec4f(-1e9, 0.0, 0.0, 0.0);',
      space: 'world-xz',
      unit: 'm',
    }),
    fieldSlot('water.flow', {
      description: 'Velocity of the water along x and z.',
      unit: 'm/s',
      width: 2,
    }),
    fieldSlot('water.level', {
      description: 'Height of the still water in the world.',
      unit: 'm',
      fallback: nowhere,
    }),
    fieldSlot('water.coverage', {
      description:
        'Where there is water: more than half counts. The ground may hide it as well, so it only has to tell bodies apart.',
      fallback: 1,
    }),
    fieldSlot('water.agitation', {
      description: 'Height of the waves here, as a share of what their source makes.',
      fallback: 1,
    }),
    fieldSlot('water.aeration', {
      description: 'Share of the water that is white for other reasons than its waves, 0 to 1.',
    }),
    module('waves.types', {
      description: 'What a source of waves says about a place.',
      code: wgsl`
        struct WaveDetail {
          /** Rise along x and z of the resting water, m/m. */
          gradient: vec2f,
          /** How the sideways movement changes: x along x, z along z, and x along z. */
          stretch: vec3f,
          /** Variance of the slopes that are too small to show, for both axes together. */
          variance: f32,
          /** Share under foam. */
          foam: f32,
        }
      `,
    }),
    slot('waves.displacement', {
      description:
        'Way from where the water rests to where a wave carries it. Waves shorter than about two widths are left out. In shallow water they break down.',
      signature: 'fn waves_displacement(q: vec2f, width: f32, strength: f32, depth: f32) -> vec3f',
      fallback: 'return vec3f(0.0);',
      unit: 'm',
      space: 'world-xz',
    }),
    slot('waves.detail', {
      description:
        'Slopes and foam of the waves at a place of the resting water. dx and dy are the ways to the next pixels, m.',
      signature:
        'fn waves_detail(q: vec2f, dx: vec2f, dy: vec2f, strength: f32, depth: f32) -> WaveDetail',
      fallback: 'return WaveDetail(vec2f(0.0), vec3f(0.0), 0.0, 0.0);',
      uses: ['waves.types'],
      space: 'world-xz',
    }),
    slot('water.foamCover', {
      description:
        'Share of a pixel that is white where the water has a given amount of foam. q is a place of the resting water, which moves with it, relative to the camera; width is that of a pixel, m.',
      signature: 'fn water_foam_cover(q: vec2f, amount: f32, width: f32) -> f32',
      fallback: 'return amount;',
      space: 'world-xz',
    }),
    slot('water.mirror', {
      description:
        'What water reflects of the scene: rgb luminance towards the point, cd/m^2, times the confidence a. The surroundings fill the rest.',
      signature: 'fn water_mirror(p: vec3f, direction: vec3f, roughness: f32) -> vec4f',
      fallback: 'return vec4f(0.0);',
      space: 'world',
    }),
    slot('water.caustics', {
      description:
        'Light of the sun that waves gather on the ground or on things on it, as a share of its mean. The point lies at a depth below the still water, m.',
      signature: 'fn water_caustics(p: vec3f, depth: f32) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
    slot('water.beams', {
      description:
        'The same at a point in the middle of the water, where nothing but the water itself scatters it.',
      signature: 'fn water_beams(p: vec3f, depth: f32) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
  ],
})
