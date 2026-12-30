/** Reusable output roles. These are serialized values, independent of device handles. @module */
import { render } from '../render'
import type { Document } from '../ir/types'
import { same } from '../ir/data'
import { fail } from '../ir/fault'
import * as offline from '../offline/policy'

const common = { category: 'output', version: 1, build: () => [] }
const p = render.parameter
/** Compensated linear path sums. Version one stays reserved for CPU f64. */
export const film = render.defineFeature({
  ...common,
  id: 'output.film',
  version: 2,
  description: 'output.film',
  parameters: { precision: p.choice('f32', ['f32'] as const, 'Compensated linear accumulation') },
})
/** Reuse the same subpixel and aperture coordinates at equal pixel/sample indices.
 * Bounce and lighting dimensions always advance with the frame counter. */
export const primary = render.defineFeature({
  ...common,
  id: 'output.primary',
  description: 'output.primary',
  parameters: { stable: p.boolean(true, 'Keep primary sampling stable between frames') },
})
/** Centre-ray attributes used to reject unrelated samples across space or time. */
export const guides = render.defineFeature({
  ...common,
  id: 'output.guides',
  description: 'output.guides',
  parameters: { motion: p.boolean(false, 'Current to previous pixel displacement') },
})
/** Edge-aware reconstruction of direct and indirect light. */
export const spatial = render.defineFeature({
  ...common,
  id: 'output.spatial',
  description: 'output.spatial',
  parameters: { iterations: p.integer(3, 'Edge-aware passes', { minimum: 1, maximum: 5 }) },
})
/** Reproject accepted observations in an explicitly owned view. */
export const temporal = render.defineFeature({
  ...common,
  id: 'output.temporal',
  description: 'output.temporal',
  parameters: { frames: p.integer(8, 'Maximum history length', { minimum: 1, maximum: 32 }) },
})

/** Compose transport, sampling and reconstruction into an ordinary editable render document. */
export function path(spp = 16, seed = 1306) {
  return render.define(
    'output.trace',
    render.compose(offline.rayVisibility(), offline.pathIntegral()),
    film(),
    offline.pathSamples({ spp, seed }),
    render.compose(guides(), spatial()),
  )
}
/** Derive a low budget, history-enabled view from any independent production policy. */
export function interactive(source = path()) {
  return render.define(
    'output.interactive',
    source,
    render.override(offline.pathSamples({ spp: 1, seed: readPolicy(source).seed })),
    render.override(offline.pathIntegral({ maxBounces: 3 })),
    ...(source.features.some((f) => f.id === guides.id)
      ? [render.override(guides({ motion: true }))]
      : [guides({ motion: true })]),
    ...(source.features.some((f) => f.id === primary.id) ? [] : [primary()]),
    temporal(),
  )
}
/** Substitute only the primary intersection. All subsequent rays still use the full scene. */
export const rasterPrimary = render.defineFeature({
  ...common,
  id: 'output.visibility',
  version: 2,
  description: 'Conservative raster visibility with exact triangle acceptance',
  parameters: { coverage: p.choice('exact', ['exact'] as const, 'First-hit coverage') },
})
/** Independent reservoir roles so each estimator can be compared, removed and restored. */
export function reservoir({ layer }: { layer: 'direct' | 'indirect' }) {
  if (layer !== 'direct' && layer !== 'indirect')
    fail('trace.policy', ['output', 'reservoir'], 'Unknown estimator')
  return layer === 'direct' ? directReuse() : indirectReuse()
}
const reuse = (id: string) =>
  render.defineFeature({
    ...common,
    id,
    description: id,
    parameters: { visibility: p.choice('retest', ['retest'] as const, 'Current-scene visibility') },
  })
const directReuse = reuse('output.reuseDirect')
const indirectReuse = reuse('output.reuseIndirect')
/** Limit the previous contribution at subpixel edges at the original sample density. */
export const nativeResolve = render.defineFeature({
  ...common,
  id: 'output.nativeResolve',
  description: 'Native temporal edge stabilization',
  parameters: { scale: p.integer(1, 'One-to-one sensor mapping', { minimum: 1, maximum: 1 }) },
})
const extra = [film, guides, spatial, temporal, primary, directReuse, indirectReuse, nativeResolve]
/** Resolve the output data dependencies, preserving the source role IDs for inspection. */
export function readPolicy(document: Document) {
  if (document.kind !== 'rendering') fail('trace.policy', ['output'], 'Expected a render document')
  const seen = new Set<string>()
  const cpu = document.features.flatMap((f) => {
    const role =
      f.id === rasterPrimary.id && f.version === rasterPrimary.version
        ? rasterPrimary
        : extra.find((d) => d.id === f.id)
    if (!role) return [f]
    if (seen.has(f.id) || f.version !== role.version)
      fail('trace.policy', ['output', f.id], 'Unsupported or duplicate output role', {
        version: f.version,
      })
    const options = Object.fromEntries(Object.entries(f.parameters).map(([k, v]) => [k, v.value]))
    if (!same(role(options), f))
      fail('trace.policy', ['output', f.id], 'Role differs from registered definition')
    seen.add(f.id)
    return role === film
      ? [offline.linearFilm()]
      : role === rasterPrimary
        ? [offline.rayVisibility()]
        : []
  })
  if (!seen.has(film.id)) fail('trace.policy', ['output', film.id], 'GPU film v2 is required')
  const base = offline.readPolicy({ ...document, features: cpu })
  if (base.groups) Object.freeze(base.groups)
  const read = (id: string, key: string) =>
    document.features.find((f) => f.id === id)?.parameters[key].value
  const stable = read(primary.id, 'stable') === true
  const motion = read(guides.id, 'motion') === true
  const frames = read(temporal.id, 'frames') as number | undefined
  const iterations = read(spatial.id, 'iterations') as number | undefined
  if (frames && !motion)
    fail('trace.guide', ['output', temporal.id, 'motion'], 'Temporal restoration needs motion guides')
  if (iterations && !seen.has(guides.id))
    fail('trace.guide', ['output', spatial.id], 'Spatial restoration needs surface guides')
  const hybrid = seen.has(rasterPrimary.id)
  const reuseDirect = seen.has(directReuse.id)
  const reuseIndirect = seen.has(indirectReuse.id)
  const stabilize = seen.has(nativeResolve.id)
  if (
    (hybrid || reuseDirect || reuseIndirect || stabilize) &&
    (!frames || !iterations || base.spp !== 1)
  )
    fail(
      'trace.policy',
      ['output'],
      'Live estimators require one new sample, motion, history and spatial reconstruction',
    )
  const steps = [
    offline.rayVisibility.id,
    offline.pathSamples.id,
    ...(seen.has(primary.id) ? [primary.id] : []),
    ...(base.groups ? [offline.lightGroups.id] : []),
    ...[directReuse, indirectReuse].filter((d) => seen.has(d.id)).map((d) => d.id),
    offline.pathIntegral.id,
    film.id,
    ...[guides, temporal, nativeResolve, spatial].filter((d) => seen.has(d.id)).map((d) => d.id),
  ]
  return Object.freeze({
    ...base,
    stable,
    motion,
    frames,
    iterations,
    hybrid,
    reuseDirect,
    reuseIndirect,
    nativeResolve: stabilize,
    steps: Object.freeze(steps),
  })
}
export type Policy = ReturnType<typeof readPolicy>
