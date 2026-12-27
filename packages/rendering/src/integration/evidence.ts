import type { Stamp } from '../engine'
import type { TemporalFrame } from '../host/temporal'
import { fault } from '../ir/fault'
import type { CompiledSource } from '../ir/source'
import type { Plan } from '../ir/types'
import type { DisplayGroupReport } from './group'
import type { PresentedFrame } from './presentation'

export type Evidence = Readonly<{
  sourcePath: readonly (string | number)[]
  feature: string
  implementation: string
  pass: string
  sequence: number
  owner: string | null
  deviceGeneration: number
  submission: number
}>
export type PresentationSample = Readonly<{
  stamp: Stamp
  seq: number
  view: string
  size: readonly [number, number]
  scale: readonly [number, number]
  continuity: TemporalFrame['continuity']
}>

function checkSequence(group: DisplayGroupReport) {
  if (group.submissions.some((receipt) => receipt.sequence !== group.seq))
    throw fault('frameIdentity', ['seq'], 'A submission belongs to a different presentation request.')
}

/** Join accepted submissions to the source used to build that display group.
 * Pass a plain plan for direct declarations, or choose per owner for mixed documents. */
export function frameEvidence(
  group: DisplayGroupReport,
  source: CompiledSource | Plan | ((owner: string | null) => CompiledSource | Plan),
): readonly Evidence[] {
  checkSequence(group)
  return group.submissions.flatMap((receipt) => {
    const origin = typeof source === 'function' ? source(receipt.owner) : source
    const plan = 'plan' in origin ? origin.plan : origin
    if (receipt.planHash !== plan.hash)
      throw fault('frameIdentity', ['plan'], 'The source does not match the submitted plan.')
    const selections = new Map(plan.selected.map((item) => [item.feature, item.implementation]))
    const paths = new Map<string, readonly (string | number)[]>(
      plan.document.features.map((feature, i) => [feature.id, ['features', i]]),
    )
    if ('origins' in origin) for (const item of origin.origins) paths.set(item.id, item.path)
    const { owner, deviceGeneration, submission } = receipt
    return receipt.passes.map((index) => {
      const { feature, pass } = plan.passes[index]
      return {
        sourcePath: paths.get(feature)!,
        feature,
        implementation: selections.get(feature)!,
        pass: pass.id,
        sequence: group.seq,
        owner,
        deviceGeneration,
        submission,
      }
    })
  })
}

/** Pair a successful presentation with the temporal inputs and output sizes that were actually submitted. */
export function presentationSamples(
  result: PresentedFrame,
  frames: readonly TemporalFrame[],
): readonly PresentationSample[] {
  const { stamp, group } = result
  checkSequence(group)
  const mismatch = () =>
    fault('frameIdentity', ['views'], 'Match the accepted sequence, views and render scales.')
  if (frames.length !== group.views.length) throw mismatch()
  return frames.map(({ seq, view, scale, continuity, time, cut, delta }, i) => {
    const receipt = group.submissions.find((item) => item.owner === view)
    if (
      !receipt ||
      seq !== group.seq ||
      group.views[i] !== view ||
      time !== receipt.time ||
      cut !== receipt.cut ||
      delta !== receipt.delta ||
      scale[0] !== receipt.scale[0] ||
      scale[1] !== receipt.scale[1]
    )
      throw mismatch()
    return { stamp, seq, view, size: receipt.size, scale: receipt.scale, continuity }
  })
}
