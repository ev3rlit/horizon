// The public everlight-engine/vfx entry and its nested wire schemas.
import { z } from 'zod'
import {
  vfxSchema,
  sparks,
  vfxResult,
  replaceLayer,
  type VfxPart,
  type Layer,
  type VfxPlan,
  type Emission,
} from '../../../src/engine/vfx/index.js'
import { objectSchema, variant } from './schema-variants.js'

export { vfxSchema, sparks }
export {
  compileVfxResult,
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
  maxParticles,
  type VfxPlan,
  type VfxFrame,
  type LayerLayout,
  type VisibleLayer,
} from '../../../src/engine/vfx/index.js'

// The public spawn call checks the input tree and parses emissionSchema.
// Let the engine report the same phase and path as its file inspector.
export function spawnEffect(plan: VfxPlan, raw: unknown) {
  return plan.spawn(raw as Emission)
}

export type EffectPart = z.output<typeof vfxSchema.shape.parts>[number]
type WireLayer = Extract<EffectPart, { kind: 'particles' }>
export const effectParts = vfxSchema.shape.parts as z.ZodArray<z.ZodType<EffectPart>>
const preset = sparks()
if (preset.motion.kind !== 'spray') throw new Error('Expected a spray preset')
export const layerSchema = variant<WireLayer>(effectParts.element, preset)
export const paintSchema = objectSchema(layerSchema.shape.appearance)
export const spraySchema = variant<Extract<WireLayer['motion'], { kind: 'spray' }>>(
  layerSchema.shape.motion,
  preset.motion,
)

// JSON measures do not carry TypeScript unit brands. These builders only
// assemble the wire parts. compileVfxResult checks units on the combined plan.
export function assembleEffect(id: string, prefix: EffectPart[], additions: EffectPart[]) {
  return vfxResult(id, prefix as VfxPart[], additions as VfxPart[])
}
export function replacementLayer(layer: WireLayer) {
  return replaceLayer(layer as Layer)
}
