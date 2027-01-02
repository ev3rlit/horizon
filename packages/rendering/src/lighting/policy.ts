/** Pure declarations. Programs never capture a device, a camera or a session. */
import { render } from '../render'
import { input, module, vec3f } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { fail } from '../ir/fault'
import { localLight } from '../features/lighting/lights'
import { surfaceShading } from '../features/lighting/brdf'
import { skyBackground } from '../features/lighting/environment'
import { cascadedShadows } from '../features/shadow'
import { projection } from './projection'
import {
  volume,
  capture,
  visibility,
  irradiance,
  reflection,
  refresh,
  history,
  receivers,
  singleBounce,
  surfaceReflection,
  validateLightingPolicy,
} from './roles'
export { volume, capture, visibility, irradiance, reflection, refresh, history, receivers }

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

export function progressive() {
  return render.define(
    'lighting.progressive',
    direct(),
    render.compose(volume(), capture(), visibility(), irradiance(), reflection(), refresh()),
  )
}
export function virtualized() {
  return render.define(
    'lighting.virtualized',
    progressive(),
    render.compose(
      receivers(),
      render.override(volume({ placement: 'surface' })),
      render.override(refresh({ priority: 'uncovered' })),
      render.override(irradiance({ reconstruction: 'surface' })),
      history(),
    ),
  )
}
export { projection }

import type { Document, Material } from '../ir/types'
import { skyComposite, skySlots } from '../features'
import { imageBasedLighting } from '../features/lighting/environment'

// The policy owns just the local evaluator. Extend the source shading feature
// to keep its material terms, area integrals and candidate provider intact.
export const transport = defineFeature({
  id: 'radiance.transport',
  category: 'lighting',
  description: 'Integrate every local source with visibility, including subpixel lights.',
  parameters: {
    atmosphere: parameter.choice(
      'gradient',
      ['gradient', 'source'],
      'Owner of the sky and camera segment.',
    ),
  },
  build: () => localLight(true),
})

/** Attach an observation's environment and optional cache policy, without changing the source. */
export function compose(source: Document, policy: Document, replacements: readonly Material[] = []) {
  const ids = new Set(policy.features.map((f) => f.id))
  const has = ids.has('lighting.volume')
  validateLightingPolicy(policy)
  const virtual = ids.has(receivers.id)
  const boxes = policy.features.find((f) => f.id === reflection.id)
  const surface =
    policy.features.find((f) => f.id === volume.id)?.parameters.placement?.value === 'surface'
  const superseded = new Set([
    skyComposite.id,
    skySlots.id,
    'atmosphere',
    imageBasedLighting.id,
    skyBackground.id,
    cascadedShadows.id,
  ])
  const field = policy.features.find((f) => f.id === transport.id)
  const shading = source.features.find((f) => f.id === surfaceShading.id)
  if (field && !shading)
    fail('radiance.shading', ['source'], 'Field transport requires surface shading.')
  if (field?.parameters.atmosphere?.value === 'source') {
    const providers = new Set(
      source.features.flatMap((f) =>
        f.implementations.flatMap((impl) => impl.modules?.map((m) => m.fills) ?? []),
      ),
    )
    const has = (id: string) => source.features.some((f) => f.id === id)
    const composite = has(skyComposite.id)
    if (
      !providers.has('sky.radiance') ||
      !providers.has('sky.irradiance') ||
      !(composite || has(skyBackground.id)) ||
      (has('atmosphere') && !composite)
    )
      fail('radiance.sky', ['source'], 'Expected a sky boundary, irradiance and one camera composite.')
    superseded.clear()
    superseded.add(cascadedShadows.id)
    if (composite) superseded.add(skyBackground.id)
  }
  if (field && ids.has('shadow.local')) superseded.add('shadow.local')
  const remove = source.features
    .filter((f) => superseded.has(f.id))
    .map((f) => render.remove(f.id, 'feature'))
  const boundary = source.features.some((f) => f.id === 'present') ? 'present.show' : 'lighting.ambient'
  const orders = has
    ? [
        ...(virtual ? ['lighting.collectReceivers'] : []),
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
    ...(field && shading
      ? [render.override(render.extend(shading, render.remove('lighting.local', 'module')))]
      : []),
    ...replacements.map((m) => render.override(m)),
    policy,
    ...(virtual
      ? [render.override(singleBounce(policy.features.find((f) => f.id === capture.id)!))]
      : []),
    ...(surface && boxes
      ? [
          render.override(
            surfaceReflection(
              boxes,
              policy.features.find((f) => f.id === receivers.id)!,
            ),
          ),
        ]
      : []),
    ...(has ? [projection()] : []),
    ...orders,
  )
}
