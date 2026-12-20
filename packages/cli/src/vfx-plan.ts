import { asIssue, span } from './core.js'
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
import { reject, text, unwrap, type Environment } from './protocol.js'

export const frameTime = text.describe('Elapsed seconds or duration (default 0)').optional()

// The final visible frame can follow the last scheduled instant. Let the
// animation reader round to its own ticks, including sub-microsecond input.
export function visualTime(at = '0') {
  let time: number
  try {
    const value = Number(at)
    time = at.trim() && Number.isFinite(value) ? value : span(at).Seconds()
  } catch (error) {
    reject(
      'time.invalid',
      ['arguments', 'at'],
      '유효한 경과 시간을 지정하세요.',
      { value: at },
      asIssue(error, 'validation', 'duration.invalid'),
    )
  }
  if (time < 0 || !Number.isFinite(time))
    reject('vfx.time', ['arguments', 'at'], '발생 후 경과 시간은 0 이상이어야 합니다.', { option: 'at' })
  return time
}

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
