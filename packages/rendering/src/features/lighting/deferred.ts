import { additiveLight, occupiedTiles } from '../common/tiles'
import { implementation } from '../../ir/compose'
import { debugView, read, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Half floats end at 65504, and infinity would spread through every filter after it. Both lighting
 * passes together stay below it. */
const limits = { direct: 48000, ambient: 16000 } as const

/** Lights the G-buffer into `scene.color`. Everything else that matters arrives through slots and
 * through the optional textures `lighting.shadow`, `.occlusion`, `.indirect` and `.reflection`, so
 * features can be added or left out without a change here. It needs `lightingSlots`,
 * `surfaceShading` and `surfaces`. */
export const deferredLighting = defineFeature({
  id: 'lighting.deferred',
  category: 'lighting',
  description: 'Lights the opaque surfaces with the sun, the lamps and the surroundings.',
  parameters: {
    tiles: parameter.boolean(
      false,
      'Classify occupied 16 by 16 tiles once for opaque lighting when indirect draws are available.',
    ),
    direct: parameter.boolean(true, 'Light that arrives straight from the sun and the lamps.'),
    ambient: parameter.boolean(true, 'Light of the sky and the surroundings.'),
  },
  build: ({ direct, ambient, tiles }) => {
    const lights = [...(direct ? [directPass] : []), ...(ambient ? [ambientPass] : [])]
    return [
      ...(tiles && lights.length
        ? [
            implementation(
              'occupied',
              { needs: ['compute', 'indirect'], route: 'tiles' },
              ...occupiedTiles(),
              ...lights.map((l) => l.tiled),
            ),
            implementation('complete', { route: 'direct' }, ...lights.map((l) => l.full)),
          ]
        : lights.map((l) => l.full)),
      debugView('lighting', {
        description: 'Light that surfaces reflect, after the exposure of the camera.',
        resource: 'scene.color',
        stage: 'lighting',
        show: 'pow(saturate(value.rgb * view.exposure), vec3f(1.0 / 2.2))',
      }),
    ]
  },
})
const target = write('scene.color', {
  ...{ as: 'color', stage: 'lighting', mode: 'modify' },
  ...{ blend: 'add', commutes: true },
} as const)
/** Reuse the same linear kernels for the unclipped diagnostic attachments. */
export function directLighting(limit = true) {
  return additiveLight('lighting.direct', {
    description: 'Sun and lamps.',
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('lighting.shadow', { as: 'shadow', optional: true }),
    ],
    writes: [target],
    program: {
      uses: [
        ...['frame.position', 'frame.facet', 'gbuffer.surface', 'lighting.surface', 'lighting.sun'],
        ...['lighting.local', 'sun.visibility'],
      ],
      code: wgsl`
      fn lighting_value(id: vec3u,size:vec2f) -> vec4f {
        let texel = vec2i(id.xy);
        let d = textureLoad(depth, texel, 0);
        if (d == 0.0) { return vec4f(0.0); }
        let p = frame_position((vec2f(id.xy) + 0.5) / size, d);
        let surface = gbuffer_load(texel);
        let s = shading_surface(surface, -normalize(p));
        let facet = frame_facet(texel, p, surface.normal);
        // shading_light has no back-facing lobe except for transmitted or
        // wrapped diffuse light. Keep the facet for bias and local shadows.
        var sun = vec3f(0.0);
        if (dot(s.normal, sun_toward()) > 0.0 || s.model == MODEL_THIN || s.model == MODEL_SUBSURFACE) {
          var visible = 1.0;
          if (has_shadow) {
            let mask = textureLoad(shadow, texel, 0);
            visible = mask.r * mask.g;
          } else { visible = sun_visibility(p, facet); }
          sun = sun_reflected(s, p, visible);
        }
        let light = sun + local_light(s, p, facet, sun);
        return vec4f(${limit ? `min(light, vec3f(${limits.direct}.0))` : 'light'}, 0.0);
      }
    `,
    },
  })
}
export function ambientLighting(limit = true) {
  return additiveLight('lighting.ambient', {
    description: 'Sky, probes, bounced light and reflections.',
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('lighting.occlusion', { as: 'occlusion', optional: true }),
      read('lighting.indirect', { as: 'indirect', optional: true }),
      read('lighting.reflection', { as: 'reflection', optional: true }),
    ],
    writes: [target],
    program: {
      uses: [
        'frame.position',
        'gbuffer.surface',
        'lighting.surface',
        'lighting.surroundings',
        'lighting.return',
      ],
      code: wgsl`
      fn lighting_value(id: vec3u,size:vec2f) -> vec4f {
        let texel = vec2i(id.xy);
        let d = textureLoad(depth, texel, 0);
        if (d == 0.0) { return vec4f(0.0); }
        let p = frame_position((vec2f(id.xy) + 0.5) / size, d);
        let surface = gbuffer_load(texel);
        let returned=lighting_return(surface.normal);
        var around = Surroundings(surface.normal,surface.occlusion,vec4f(returned.rgb*3.14159265,returned.a),returned);
        if (has_occlusion) {
          let near = textureLoad(occlusion, texel, 0);
          let open = near.rgb * 2.0 - 1.0;
          if (dot(open, open) > 0.01) { around.open = normalize(open); }
          // Both estimate the same thing at different scales, so they do not multiply.
          around.visible = min(surface.occlusion, near.a);
        }
        if (has_indirect) { around.diffuse = textureLoad(indirect, texel, 0); }
        if (has_reflection) { around.mirror = textureLoad(reflection, texel, 0); }
        let light = ambient_reflected(shading_surface(surface, -normalize(p)), p, around);
        return vec4f(${limit ? `min(light, vec3f(${limits.ambient}.0))` : 'light'}, 0.0);
      }
    `,
    },
  })
}
const directPass = directLighting()
const ambientPass = ambientLighting()
