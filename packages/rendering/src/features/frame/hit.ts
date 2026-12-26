import { pass } from '../../ir/build'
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
