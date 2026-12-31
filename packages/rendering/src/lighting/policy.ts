/** Pure declarations. Programs never capture a device, a camera or a session. */
import { render } from '../render'
import {
  input,
  f32,
  u32,
  vec3f,
  vec2f,
  uniformArray,
  pass,
  texture,
  extent,
  lifetime,
  read,
  write,
  module,
  slot,
  sampler,
} from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { implementation } from '../ir/compose'
import { skyBackground } from '../features/lighting/environment'
import { cascadedShadows } from '../features/shadow'
import { cullInstances, cullingModules } from '../features/common/culling'
import { instanceFlag } from '../scene/layout'
import { drawFace, radianceCode } from '../features/lighting/probes'
import { sampling } from '../features/lighting/brdf'
import { blurCode } from '../features/lighting/sphere'
import { projection, projectionLookup, irradianceCode } from './projection'

/** The sky of an offline observation, excluding the separately integrated solar disc. */
export const gradient = defineFeature({
  id: 'lighting.gradient',
  category: 'sky',
  description: 'Horizon to zenith in linear cd/m² with a closed-form cosine integral.',
  parameters: {},
  build: () => [
    module('lighting.skyGradient', {
      fills: 'sky.radiance',
      description: 'Positive world Y is up.',
      uniforms: {
        sky_horizon: vec3f(input('lighting.horizon'), 'cd/m^2'),
        sky_top: vec3f(input('lighting.zenith'), 'cd/m^2'),
      },
      code: `fn sky_radiance(d: vec3f, roughness: f32) -> vec3f {
   return mix(u.sky_horizon,u.sky_top,max(d.y,0.0));
 }
 `,
    }),
    module('lighting.skyIntegral', {
      fills: 'sky.irradiance',
      uses: ['sky.radiance'],
      description: 'Unoccluded irradiance in lux.',
      code: `fn sky_irradiance(normal: vec3f) -> vec3f {
   let h=sky_radiance(vec3f(1.0,0.0,0.0),0.0);
   let z=sky_radiance(vec3f(0.0,1.0,0.0),0.0);
   let t=acos(clamp(normal.y,-1.0,1.0));
   return 3.14159265*h+(z-h)*(0.66666667*(sin(t)+(3.14159265-t)*cos(t)));
 }
 `,
    }),
  ],
})
export function direct() {
  return render.define(
    'lighting.direct',
    gradient(),
    cascadedShadows({ count: 3, resolution: 1024 }),
    skyBackground(),
  )
}

export const volume = defineFeature({
  id: 'lighting.volume',
  category: 'lighting',
  description: 'World cells requested by the visible set.',
  parameters: {
    spacingM: parameter.number(2, 'Finest cell spacing.', { minimum: 0.001, maximum: 10000, unit: 'm' }),
    levels: parameter.integer(3, 'Cascades of increasing width.', { minimum: 1, maximum: 3 }),
  },
  build: () => [
    slot('lighting.support', {
      description: 'Missing visibility has no support.',
      space: 'world',
      signature: 'fn lighting_support(row: i32, offset: vec3f, radius: f32) -> f32',
      fallback: 'return 0.0;',
    }),
    module('lighting.cells', {
      description: 'Published positions relative to this eye, spacing and physical rows.',
      uniforms: {
        cell_count: u32(input('lighting.count')),
        cell_center: uniformArray('vec4f', 16, input('lighting.centers')),
        cell_rows: uniformArray('vec4f', 16, input('lighting.rows')),
      },
      code: `fn cell_offset(i: u32,p: vec3f) -> vec3f { return p-u.cell_center[i].xyz; }
 `,
    }),
    projectionLookup,
    // Stage zero names the last published bank. It is never cleared on a subsequent frame.
    pass.raster('lighting.begin', {
      when: input('lighting.empty'),
      writes: [write('lighting.atlas', { as: 'color', mode: 'modify', stage: 'published' })],
      program: '@fragment fn fragment(in: Screen) -> Out { return Out(vec4f(0.0)); }\n',
    }),
  ],
})

export const visibility = defineFeature({
  id: 'lighting.visibility',
  category: 'lighting',
  description: 'Compare a receiver against a directional distance distribution.',
  parameters: {
    mode: parameter.choice(
      'moments',
      ['moments', 'distance'] as const,
      'Use second moment or mean only.',
    ),
  },
  build: ({ mode }) =>
    module('lighting.weights', {
      description: 'Attenuate occluded neighbours before interpolation.',
      fills: 'lighting.support',
      uses: ['lighting.lookup'],
      code: `fn lighting_support(row: i32, offset: vec3f, radius: f32) -> f32 {
   return cell_visibility(row,offset,radius,${mode === 'moments' ? 'true' : 'false'});
 }
 `,
    }),
})

export const irradiance = defineFeature({
  id: 'lighting.irradiance',
  category: 'lighting',
  description: 'Irradiance reconstructed at the receiver. Alpha is measured support.',
  parameters: { order: parameter.choice(2, [2] as const, 'Nine real spherical harmonics.') },
  build: () =>
    module('lighting.diffuse', {
      description: 'One level per receiver. The surface supplies the missing sky exactly once.',
      uses: ['lighting.lookup', 'lighting.cells', 'lighting.support'],
      fills: 'probe.irradiance',
      code: irradianceCode(),
    }),
})

export const capture = defineFeature({
  id: 'lighting.capture',
  category: 'lighting',
  description: 'One face of a scene capture, linear colour and radial depth.',
  parameters: { source: parameter.choice('raster', ['raster'] as const, 'World query implementation.') },
  build: () => {
    const list = cullInstances({
      id: 'probes.seen',
      planes: input('probes.planes'),
      when: input('probes.active'),
      without: instanceFlag.dynamic,
      pad: 1,
    })
    return [
      ...cullingModules,
      texture('probes.cube', {
        format: 'rgba16float',
        shape: 'cube',
        size: extent.fixed(16, 16),
        lifetime: lifetime.persistent('world'),
      }),
      texture('lighting.faces', {
        format: 'rgba16float',
        shape: '2d-array',
        size: extent.fixed(16, 16, 6),
        lifetime: lifetime.persistent('world'),
      }),
      texture('probes.depth', {
        format: 'depth32float',
        shape: '2d-array',
        size: extent.fixed(16, 16, 6),
      }),
      module('probes.capture', {
        description: 'Incoming reflected light, excluding moving emissive terms.',
        uses: [
          'gbuffer.codec',
          'lighting.surface',
          'lighting.sun',
          'lighting.local',
          'sun.visibility',
          'sky.irradiance',
          'probe.irradiance',
        ],
        uniforms: { capture_local: u32(input('lighting.staticLocal')) },
        code: `fn capture_light(surface: GBuffer, p: vec3f, v: vec3f) -> vec3f {
   let s=shading_surface(surface,v);
   let sun=sun_reflected(s,p,sun_visibility(p,s.normal));
   let previous=probe_irradiance(p,s.normal);
   let irradiance=mix(sky_irradiance(s.normal),previous.rgb,previous.a);
   var lamps=vec3f(0.0);
   if(u.capture_local!=0u){ lamps=local_light(s,p,s.normal,sun); }
   return sun+lamps+(s.diffuse+s.specular)*irradiance*(surface.occlusion*0.318309886);
 }
 `,
      }),
      ...list.shared,
      implementation('compute', { needs: ['compute'] }, ...list.compute),
      implementation('host', {}, ...list.host),
      ...Array.from({ length: 6 }, (_, i) => drawFace(i, list, true)),
    ]
  },
})

export const reflection = defineFeature({
  id: 'lighting.reflection',
  category: 'lighting',
  description: 'Box-corrected reflections at three roughnesses.',
  parameters: { faces: parameter.choice(1, [1] as const, 'Faces per admitted capture job.') },
  build: () => [
    sampling,
    texture('probes.maps', {
      format: 'rgba16float',
      size: extent.fixed(64, 1024),
      lifetime: lifetime.persistent('world'),
      stages: ['published', 'next'],
    }),
    pass.raster('lighting.mapBegin', {
      when: input('lighting.empty'),
      writes: [write('probes.maps', { as: 'color', mode: 'modify', stage: 'published' })],
      program: '@fragment fn fragment(in: Screen) -> Out { return Out(vec4f(0.0)); }\n',
    }),
    ...[0, 1, 2].map((i) =>
      pass.raster('lighting.filter' + i, {
        when: input('lighting.filter' + i),
        viewport: input('probes.map' + i),
        reads: [read('probes.cube', { as: 'sharp' })],
        writes: [write('probes.maps', { as: 'light', mode: 'modify', stage: 'next', commutes: true })],
        samplers: { smooth_: sampler({ filter: 'linear' }) },
        uniforms: {
          corner: vec2f(input('probes.corner' + i)),
          inner: f32((32 >> i) - 2),
          alpha: f32((i / 2) ** 2),
        },
        program: {
          uses: ['lighting.sampling', 'math.octahedral'],
          code: `
   ${blurCode({ samples: 16, face: 16, last: 0 })}
   @fragment fn fragment(in: Screen) -> Out {
    var e=(in.position.xy-u.corner-1.0)/u.inner*2.0-1.0;
    if(abs(e.x)>1.0){e=vec2f(sign(e.x)*2.0-e.x,-e.y);}
    if(abs(e.y)>1.0){e=vec2f(-e.x,sign(e.y)*2.0-e.y);}
    return Out(blurred(octahedral_decode(e),u.alpha));
   }
   `,
        },
      }),
    ),
    module('lighting.boxes', {
      fills: 'environment.probes',
      description: 'Use the prior complete reflection row only.',
      uses: ['math.octahedral', 'lighting.lookup'],
      reads: [read('probes.maps', { as: 'probes_maps', stage: 'published' })],
      samplers: { probes_smooth: sampler() },
      uniforms: {
        probes_count: u32(input('lighting.count')),
        probes_centers: uniformArray('vec4f', 16, input('probes.centers')),
        probes_least: uniformArray('vec4f', 16, input('probes.least')),
        probes_most: uniformArray('vec4f', 16, input('probes.most')),
      },
      code: `fn probes_weight(i: u32,p: vec3f) -> f32 {
    let outside=max(max(u.probes_least[i].xyz-p,p-u.probes_most[i].xyz),vec3f(0.0));
    let step_m=u.probes_least[i].w;
    let fade=saturate(1.0-length(outside)/step_m);
    if(fade<=0.0){return 0.0;}
    // Parallax correction only redirects the lookup. The receiver still needs
    // a path to this box, independent of the optional diffuse visibility role.
    let row=i32(u.probes_most[i].w);
    return fade*cell_visibility(row,p-u.probes_centers[i].xyz,64.0*step_m,false);
 }
 ${radianceCode({ levels: 3, size: 32, count: 32 })}
 fn environment_probes(p: vec3f,direction: vec3f,roughness: f32) -> vec4f {
   return probes_radiance(p,direction,roughness);
 }
 `,
    }),
  ],
})
export const refresh = defineFeature({
  id: 'lighting.refresh',
  category: 'lighting',
  description: 'Limit new work before encoding each task.',
  parameters: {
    targetMs: parameter.number(2, 'Maximum refresh time.', { minimum: 0, unit: 'ms' }),
    maxAgeMs: parameter.number(500, 'Report pending work older than this.', {
      minimum: 0.001,
      unit: 'ms',
    }),
  },
  build: () => [],
})
export function progressive() {
  return render.define(
    'lighting.progressive',
    direct(),
    render.compose(volume(), capture(), visibility(), irradiance(), reflection(), refresh()),
  )
}
export { projection }

import type { Document, Material } from '../ir/types'
import { fail } from '../ir/fault'
import { skyComposite, skySlots } from '../features'
import { imageBasedLighting } from '../features/lighting/environment'

/** Attach an observation's environment and optional cache policy, without changing the source. */
export function compose(source: Document, policy: Document, replacements: readonly Material[] = []) {
  const ids = new Set(policy.features.map((f) => f.id))
  const has = ids.has('lighting.volume')
  for (const id of ['lighting.capture', 'lighting.irradiance', 'lighting.refresh']) {
    if (has !== ids.has(id))
      fail(
        'lighting.role',
        ['lighting', id],
        'Capture, volume, irradiance and refresh form a complete producer.',
      )
  }
  const superseded = new Set([
    skyComposite.id,
    skySlots.id,
    'atmosphere',
    imageBasedLighting.id,
    skyBackground.id,
    cascadedShadows.id,
  ])
  const remove = source.features
    .filter((f) => superseded.has(f.id))
    .map((f) => render.remove(f.id, 'feature'))
  const boundary = source.features.some((f) => f.id === 'present') ? 'present.show' : 'lighting.ambient'
  const orders = has
    ? [
        'probes.seen.cull',
        'lighting.partial',
        ...(ids.has('lighting.reflection')
          ? ['lighting.filter0', 'lighting.filter1', 'lighting.filter2']
          : []),
      ].map((id) => render.order(boundary, id))
    : []
  return render.define(
    source.id + '.lit',
    source,
    ...remove,
    ...replacements.map((m) => render.override(m)),
    policy,
    ...(has ? [projection()] : []),
    ...orders,
  )
}
