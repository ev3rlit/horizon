import { presentationTime } from './presentation-time.js'
import {
  compileVfxResult,
  compileVfxSequenceResult,
  spawnEffect,
  vfx,
  type VfxPlan,
} from './core-vfx.js'
import {
  located,
  readOperand,
  readSource,
  type Source,
  type SourceDocument,
  type Diagnose,
} from './input.js'
import { unwrap, type Environment } from './protocol.js'

export { frameTime } from './presentation-time.js'
export const visualTime = (at?: string) => presentationTime('vfx', at)

// An invalid playback clock belongs to the request. Other calculation
// failures carry the address of the declaration evaluated by the engine.
export function frameSource(doc: SourceDocument): Diagnose {
  return (error) => (error.code === 'vfx.time' ? [] : doc.diagnose(error))
}

export async function prepareSequence(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileVfxSequenceResult(raw)))
  const read = (time: number) => located(frameSource(doc), () => unwrap(plan.read(time)))
  return { doc, plan, read }
}

export async function prepareEffect(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileVfxResult(raw)))
  return { doc, plan }
}
// A composition with no layers uses the public spawn validator without
// allocating any visual particles. Preserve the caller's unscaled normal.
export function checkEmission(raw: unknown) {
  return unwrap(spawnEffect(unwrap(compileVfxResult(vfx('Empty'))), raw))
}

export async function launch(env: Environment, plan: VfxPlan, file: string) {
  const doc = await readOperand(env, file, 'emission')
  return doc.interpret((raw) => unwrap(spawnEffect(plan, raw)))
}
