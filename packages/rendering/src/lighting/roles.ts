/** Pure roles. Both the compiler and the authoring functions expand the same definitions. */
import {
  input,
  f32,
  u32,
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
import { implementation, extend, override } from '../ir/compose'
import { cullInstances, cullingModules } from '../features/common/culling'
import { instanceFlag } from '../scene/layout'
import { drawFace, radianceCode } from '../features/lighting/probes'
import { sampling } from '../features/lighting/brdf'
import { blurCode } from '../features/lighting/sphere'
import { receiverParts } from './receiver-passes'
import { surfaceCells, surfaceDiffuse } from './surface-shader'
import { same } from '../ir/data'
import { fail } from '../ir/fault'
import type { Document, Feature, Module } from '../ir/types'
import type { FeatureDefinition, Parameters, Options } from '../ir/feature'
import { projectionLookup, irradianceCode, projection } from './projection'
import { lightingSlots } from '../features/lighting/slots'

const volumeV1 = defineFeature({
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

const irradianceV1 = defineFeature({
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
    reflectionBoxes(),
  ],
})

// A distance bin describes a cone, not a segment. For a surface capture the
// original oriented plane is a stricter barrier than the 2 cm depth bias.
// The box keeps its own centre, independent of the diffuse support table.
function reflectionBoxes(surface?: Feature) {
  const side = surface
    ? `
    let plane=u.probes_planes[i];
    let delta=p-u.probes_centers[i].xyz;
    // Subtraction of origins in the 1024 m world cell precedes the camera-relative
    // depth reconstruction. Allow one cell-scale f32 ulp plus local arithmetic,
    // never more than the declared distance tolerance (including zero).
    let roundoff=min(u.probes_error_m,1.0/8192.0+0.000001*(length(p)+length(delta)+plane.w));
    if(!(plane.w>0.0 && dot(plane.xyz,delta)+plane.w>=-roundoff)){return 0.0;}`
    : ''
  return module('lighting.boxes', {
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
      ...(surface
        ? {
            probes_planes: uniformArray('vec4f', 16, input('lighting.normals')),
            probes_error_m: f32(surface.parameters.maxErrorM.value as number, 'm'),
          }
        : {}),
    },
    code: `fn probes_weight(i: u32,p: vec3f) -> f32 {${side}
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
  })
}

/** Only surface placements carry a proved plane. A grid box has no such anchor. */
export function surfaceReflection(base: Feature, receiver: Feature) {
  return extend(base, override(reflectionBoxes(receiver)))
}

const refreshV1 = defineFeature({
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
/** A definition with the wire contract of its original zero-argument call.
 * Opt in to a new version by supplying its new option, even at the default.
 * Both outcomes are actual defineFeature values, retaining withParameters. */
export function versioned<P extends Parameters, Q extends P>(
  previous: FeatureDefinition<P>,
  latest: FeatureDefinition<Q>,
  field: keyof Q & string,
) {
  return Object.freeze(
    Object.assign(
      (options: Options<Q> = {}) =>
        Object.hasOwn(options, field) ? latest(options) : previous(options as Options<P>),
      previous,
    ),
  )
}

export const receivers = defineFeature({
  id: 'lighting.receivers',
  category: 'lighting',
  description: 'Native visible surface identity. Zero is never a surface.',
  parameters: {
    source: parameter.choice('visible', ['visible'], 'Current first hit.'),
    maxErrorM: parameter.number(0.005, 'Maximum surface correspondence error.', {
      unit: 'm',
      minimum: 0,
      maximum: 0.005,
    }),
  },
  build: ({ maxErrorM }) => [receiverParts(), surfaceCells(maxErrorM)],
})

export const history = defineFeature({
  id: 'lighting.history',
  category: 'lighting',
  description: 'Bound demand hints to the preceding approved view.',
  parameters: {
    maxLagTicks: parameter.integer(1, 'Maximum age of an accepted view.', {
      unit: 'tick',
      minimum: 1,
      maximum: 1,
    }),
  },
  build: () => [],
})

const volumeV2 = defineFeature({
  ...volumeV1,
  version: 2,
  parameters: {
    ...volumeV1.parameters,
    placement: parameter.choice('grid', ['grid', 'surface'], 'World grid or a visible surface chart.'),
  },
  build: ({ spacingM, levels }) => volumeV1.build({ spacingM, levels }),
})
const refreshV2 = defineFeature({
  ...refreshV1,
  version: 2,
  parameters: {
    ...refreshV1.parameters,
    priority: parameter.choice(
      'ordered',
      ['ordered', 'sum', 'uncovered'],
      'Rank by order, area, or newly covered area.',
    ),
  },
  build: ({ targetMs, maxAgeMs }) => refreshV1.build({ targetMs, maxAgeMs }),
})
const irradianceV2 = defineFeature({
  ...irradianceV1,
  version: 2,
  parameters: {
    ...irradianceV1.parameters,
    reconstruction: parameter.choice('grid', ['grid', 'surface'], 'Grid or visible surface support.'),
  },
  build: ({ order, reconstruction }) =>
    reconstruction === 'grid' ? irradianceV1.build({ order }) : surfaceDiffuse,
})

export const volume = versioned(volumeV1, volumeV2, 'placement')
export const refresh = versioned(refreshV1, refreshV2, 'priority')
export const irradiance = versioned(irradianceV1, irradianceV2, 'reconstruction')

/** Evaluate only the explicitly stable lamps. Captures are not restricted to
 * the eye frustum, so do not use a screen-space cluster or a previous atlas. */
const bounce = module('probes.capture', {
  description: 'Linear radiance reflected once. Excludes directly visible emitters and the open sky.',
  uses: [
    'gbuffer.codec',
    'lighting.surface',
    'lighting.sun',
    'lighting.local',
    'sun.visibility',
    'sky.irradiance',
  ],
  uniforms: { capture_lights: u32(input('lighting.captureLights')) },
  code: `fn capture_light(surface: GBuffer,p: vec3f,v: vec3f) -> vec3f {
    let s=shading_surface(surface,v);
    let sun=sun_reflected(s,p,sun_visibility(p,s.normal));
    var lamps=vec3f(0.0);
    let prepared=area_prepare(s);
    for (var i=0u; i<min(u.capture_lights,u.scene_light_count); i++) {
      let reflected=local_prepared(s,p,i,prepared);
      if(any(reflected>vec3f(0.0))){ lamps+=reflected*light_visibility(i,p,s.normal); }
    }
    return sun+lamps+(s.diffuse+s.specular)*sky_irradiance(s.normal)*(surface.occlusion*0.318309886);
  }
  `,
})
export function singleBounce(base: Feature) {
  return extend(base, override(bounce))
}

const roles = [
  receivers,
  history,
  volumeV1,
  volumeV2,
  refreshV1,
  refreshV2,
  irradianceV1,
  irradianceV2,
  capture,
  visibility,
  reflection,
  projection,
]
const producers = [volume, capture, irradiance, refresh]
function roleError(id: string, reason: string, subpath: string[] = []): never {
  fail('lighting.role', ['lighting', id, ...subpath], id + ': ' + reason)
}

/** A module name is not a proof. A renamed writer is equivalent only when
 * its entire declaration (including the slot, dependencies and reads) matches. */
export function sameProvider(actual: Module, expected: Module) {
  return same({ ...actual, id: expected.id }, expected)
}

/** Link declarations and wire data through the same role checks. Calling
 * defineFeature again restores validation even after JSON lost the WeakMap. */
export function validateLightingPolicy(document: Document, linked = false) {
  const entries = new Map(document.features.map((f) => [f.id, f]))
  const has = entries.has(volume.id)
  const visible = entries.has(receivers.id)
  for (const { id } of producers) {
    if (has !== entries.has(id))
      roleError(id, 'Capture, volume, irradiance and refresh form a complete producer.')
  }
  if (visible && !has) roleError(receivers.id, 'Visible receivers require a complete producer.')
  if (entries.has(history.id) && !visible)
    roleError(history.id, 'View history requires visible receivers.')
  if (!has) return
  if (visible && linked) {
    if (!entries.has(projection.id)) roleError(projection.id, 'Missing directional projection.')
    const slots = document.features.flatMap((f) => f.implementations.flatMap((part) => part.slots ?? []))
    for (const expected of lightingSlots().implementations[0].slots ?? []) {
      if (
        !['sky.irradiance', 'sky.radiance', 'probe.irradiance', 'environment.probes'].includes(
          expected.id,
        )
      )
        continue
      const slot = slots.find((s) => s.id === expected.id)
      if (
        !slot ||
        slot.unit !== expected.unit ||
        slot.space !== expected.space ||
        slot.signature !== expected.signature
      )
        roleError(expected.id, 'Incompatible slot, unit or coordinate space.')
    }
  }
  const value = (id: string, k: string) => entries.get(id)?.parameters[k]?.value
  const surface = value(volume.id, 'placement') === 'surface'
  if (surface && !visible) roleError(volume.id, 'Surface placement requires receivers.')
  if (value(irradiance.id, 'reconstruction') === 'surface' && !surface)
    roleError(irradiance.id, 'Surface reconstruction requires surface placement.')
  const priority = value(refresh.id, 'priority')
  if (priority && priority !== 'ordered' && !visible)
    roleError(refresh.id, 'Area priority requires visible receivers.')
  for (const actual of entries.values()) {
    const { id, parameters } = actual
    if (!roles.some((r) => r.id === id)) continue
    const def = roles.find((r) => r.id === id && r.version === actual.version)
    if (!def) roleError(id, 'Unknown role version.', ['version'])
    if (!same(Object.keys(parameters).sort(), Object.keys(def.parameters).sort()))
      roleError(id, 'Parameter names disagree with version ' + actual.version + '.', ['parameters'])
    const values = Object.fromEntries(Object.entries(parameters).map(([k, p]) => [k, p.value]))
    const expected = def(values)
    for (const [k, p] of Object.entries(parameters)) {
      if (p.unit !== expected.parameters[k].unit)
        roleError(id, 'Wrong unit for ' + k + '.', ['parameters', k, 'unit'])
      if (!same(p, expected.parameters[k]))
        roleError(id, 'Incompatible parameter ' + k + '.', ['parameters', k])
    }
    // Legacy roles may be extended, for example to drive reflection separately
    // from irradiance. Only the V path relies on the exact writer contract.
    if (!visible) continue
    const source =
      linked && id === capture.id
        ? singleBounce(expected)
        : linked && surface && id === reflection.id
          ? surfaceReflection(expected, entries.get(receivers.id)!)
          : expected
    const implementations = actual.implementations.map((part, i) => {
      const target = source.implementations[i]?.modules?.find((m) => m.fills === 'probe.irradiance')
      if (!target || !part.modules) return part
      return { ...part, modules: part.modules.map((m) => (sameProvider(m, target) ? target : m)) }
    })
    if (!same(implementations, source.implementations))
      roleError(id, 'Declared modules, inputs or writes disagree with their role.', ['implementations'])
  }
}
