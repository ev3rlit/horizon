import { render } from '../render'
import type { Document, Feature } from '../ir/types'
import { fail } from '../ir/fault'
import { same } from '../ir/data'

const { defineFeature, parameter: p } = render
const common = { category: 'output', version: 1, build: () => [] }
/** Include all resident triangles in camera and secondary ray queries. Offscreen culling is unsupported. */
export const rayVisibility = defineFeature({
  ...common,
  id: 'output.visibility',
  description: 'All resident triangles, including secondary-only geometry.',
  parameters: { includeOffscreen: p.boolean(true, 'Use the complete world') },
})
/** Select light and BSDF sampling with a fixed upper limit on surface scattering events. */
export const pathIntegral = defineFeature({
  ...common,
  id: 'output.transport',
  description: 'Single-scatter GGX and diffuse surface transport.',
  parameters: {
    direct: p.choice('mis', ['mis'] as const, 'Light and BSDF sampling'),
    maxBounces: p.integer(8, 'Maximum scatter count', { minimum: 1, maximum: 64 }),
  },
})
/** Optional distribution over environment, analytic lights and mesh emitters.
 * Omit the role for equal probability per individual source. */
export const lightGroups = defineFeature({
  ...common,
  id: 'output.lightGroups',
  description: 'Choose a group by weight and a source uniformly within that group.',
  parameters: {
    sky: p.integer(1, 'Environment proposal weight', { minimum: 1, maximum: 1024 }),
    lights: p.integer(1, 'Analytic-light proposal weight', { minimum: 1, maximum: 1024 }),
    emitters: p.integer(1, 'Mesh-emitter proposal weight', { minimum: 1, maximum: 1024 }),
  },
})
/** Set the seed and total paths per pixel at each shutter instant. Increasing only spp extends a saved prefix. */
export const pathSamples = defineFeature({
  ...common,
  id: 'output.samples',
  description: 'Independent prefix per pixel and shutter instant.',
  parameters: {
    spp: p.integer(16, 'Total samples per pixel', { minimum: 1, maximum: 0xffffffff }),
    seed: p.integer(1306, 'Sequence seed', { minimum: 0, maximum: 0xffffffff }),
  },
})
/** Accumulate linear emission and direct and indirect illumination in double precision before display. */
export const linearFilm = defineFeature({
  ...common,
  id: 'output.film',
  description: 'Linear RGB and center geometry before display.',
  parameters: { precision: p.choice('f64', ['f64'] as const, 'Accumulator precision') },
})
/** Compose the four required CPU output roles into an editable render document. */
export function pathTrace(spp = 16, seed = 1306) {
  return render.define(
    'output.path',
    render.compose(rayVisibility(), pathIntegral()),
    pathSamples({ spp, seed }),
    linearFilm(),
  )
}
/** Ask output to prepare the frozen scene for a realtime host. The host still owns device submission. */
export const realtime = () => ({ kind: 'realtime' }) as const

/** Validate the output roles and resolve their sampling parameters before preparing a view. */
export function readPolicy(doc: Document) {
  const required = [rayVisibility, pathIntegral, pathSamples, linearFilm]
  const registry = [...required, lightGroups]
  const byId = new Map<string, Feature>()
  if (doc.materials.length || doc.orders?.length)
    fail('policy.unknown', ['output'], 'Expected only output roles')
  for (const f of doc.features) {
    const def = registry.find((d) => d.id === f.id)
    if (!def || f.version !== def.version || byId.has(f.id))
      fail('policy.unknown', ['output', f.id], 'Expected a registered, unique output role', {
        version: f.version,
      })
    const opts = Object.fromEntries(Object.entries(f.parameters).map(([k, v]) => [k, v.value]))
    const rebuilt = def(opts)
    if (!same(f, rebuilt))
      fail('policy.unknown', ['output', f.id], 'The role must match its registered definition')
    byId.set(f.id, rebuilt)
  }
  for (const def of required)
    if (!byId.has(def.id))
      fail('policy.missing', ['output', def.id], 'A required output role is missing')
  const read = (role: string, option: string) => byId.get('output.' + role)!.parameters[option].value
  if (!read('visibility', 'includeOffscreen'))
    fail('policy.unsupported', ['output', 'visibility'], 'Secondary rays require offscreen geometry')
  return {
    spp: Number(read('samples', 'spp')),
    seed: Number(read('samples', 'seed')),
    maxBounces: Number(read('transport', 'maxBounces')),
    ...(byId.has(lightGroups.id) && {
      groups: {
        sky: Number(read('lightGroups', 'sky')),
        lights: Number(read('lightGroups', 'lights')),
        emitters: Number(read('lightGroups', 'emitters')),
      },
    }),
  }
}
