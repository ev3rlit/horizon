/** Pure declarations. Programs never capture a device, a camera or a session. */
import { render } from '../render'
import { input, module, vec3f } from '../ir/build'
import { defineFeature } from '../ir/feature'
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
