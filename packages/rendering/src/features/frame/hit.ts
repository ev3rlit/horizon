import { pass, wgsl } from '../../ir/build'
import { feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import type { Feature, RasterPass } from '../../ir/types'
import { gbufferWrites } from './resources'

export type HitPass = Pick<RasterPass, 'id' | 'program' | 'reads' | 'uniforms' | 'samplers'> &
  Readonly<{
    passId: string
    description: string
  }>

/** Add a full-screen analytic opaque surface to the common reversed depth and G-buffer.
 * The fragment must discard misses and emit frag_depth, albedo, normal, material and unjittered motion.
 * checkFrame inspects the linked fragment outputs, including declarations from imported modules. */
export function opaqueHit({
  id,
  passId,
  description,
  program,
  reads,
  uniforms,
  samplers,
}: HitPass): Feature {
  const writes = gbufferWrites()
  for (const [index, read] of (reads ?? []).entries()) {
    if (read.resource === 'scene.depth' || writes.some((w) => w.resource === read.resource))
      fail('surfaceFeedback', [id, passId, 'reads', index], 'A hit cannot sample its own attachments.', {
        feature: id,
        pass: passId,
        resource: read.resource,
      })
  }
  return feature(
    id,
    { category: 'geometry', description },
    pass.raster(passId, {
      depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
      writes,
      program,
      reads,
      uniforms,
      samplers,
    }),
  )
}

/** Camera-ray limits in metres. Zero depth is a miss. A candidate interval
 * touching the bound must still be tested to preserve the caller's tie rule.
 * Supply the last known free endpoint when the next step can bracket a hit. */
export const opaqueLimit = wgsl`
  fn opaque_limit(distance_m:f32, far_m:f32)->f32 {
    return select(far_m, min(distance_m,far_m),distance_m>0.0);
  }
  fn bounded_hit(free_m:f32, limit_m:f32)->bool {
    return free_m<=limit_m;
  }
`

/** Compose an analytic surface with an immutable earlier distance sample.
 * No sampled depth aliases a writable attachment. */
export function boundedHit(options: HitPass) {
  const program = options.program
  const code =
    typeof program === 'string'
      ? { code: opaqueLimit + program }
      : { ...program, code: opaqueLimit + program.code }
  return opaqueHit({ ...options, program: code })
}
