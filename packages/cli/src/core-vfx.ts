// The public everlight-engine/vfx entry and its nested wire schemas.
import { z } from 'zod'
import {
  vfxSchema,
  sparks,
  vfxResult,
  vfxSequence,
  type Vfx,
  type VfxSequence,
  type Spray,
  type VfxPart,
  type Layer,
  type VfxPlan,
  type Emission,
} from '../../../src/engine/vfx/index.js'
import { objectSchema, variant } from './schema-variants.js'

export { vfxSchema, sparks, vfxSequence, type Vfx, type VfxSequence }
export {
  compileVfxResult,
  compileVfxSequenceResult,
  burstAt,
  onContact,
  vfxSequenceResult,
  inspectVfxSequence,
  vfxSequenceSchema,
  type BurstFrame,
  inspectVfx,
  emissionSchema,
  space,
  emission,
  vfx,
  impactVfx,
  dust,
  lightFlash,
  shockwave,
  decal,
  removeLayer,
  replaceLayer,
  after,
  delay,
  stationary,
  spray,
  appearance,
  particles,
  type Layer,
  maxParticles,
  type VfxPlan,
  type VfxFrame,
  type LayerLayout,
  type VisibleLayer,
} from '../../../src/engine/vfx/index.js'

// Physical units are checked once the replacement has been linked to the recording.
export function replaceSequenceEffect(base: VfxSequence, raw: unknown) {
  return vfxSequence(vfxSchema.parse(raw) as Vfx, base.bursts)
}

// The public spawn call checks the input tree and parses emissionSchema.
// Let the engine report the same phase and path as its file inspector.
export function spawnEffect(plan: VfxPlan, raw: unknown) {
  return plan.spawn(raw as Emission)
}

export type EffectPart = z.output<typeof vfxSchema.shape.parts>[number]
export const effectParts = vfxSchema.shape.parts as z.ZodArray<z.ZodType<EffectPart>>
const preset = sparks()
if (preset.motion.kind !== 'spray') throw new Error('Expected a spray preset')
export const layerSchema = variant<Layer>(effectParts.element, preset)
export const paintSchema = objectSchema(layerSchema.shape.appearance)
export const spraySchema = variant<Spray>(layerSchema.shape.motion, preset.motion)

// JSON measures do not carry TypeScript unit brands. These builders only
// assemble the wire parts. compileVfxResult checks units on the combined plan.
export function assembleEffect(id: string, prefix: EffectPart[], additions: EffectPart[]) {
  return vfxResult(id, prefix as VfxPart[], additions as VfxPart[])
}
