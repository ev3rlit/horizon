import { z } from 'zod'
import { audioBus, audioControl, audioSpeaker, audioStages } from './core-audio-graph.js'
import { prepareGraph } from './audio-plan.js'
import { readFile, passThrough } from './contracts.js'
import { activeMember, sourceSpan } from './declaration-edits.js'
import { source } from './input.js'
import { memberAccess } from './member-access.js'
import { unwrap } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'

const graph = { prepare: prepareGraph, domain: 'audio', document: 'graph' }

export async function graphNames({ env, file }: IdentifierQuery) {
  if (!file || file === '-') return []
  const { plan } = await prepareGraph(env, { file })
  return [...plan.buses.map((bus) => bus.id), ...plan.unused, plan.output.id]
}

export const busAccess = memberAccess({
  ...graph,
  scope: 'bus',
  schema: audioBus,
  active: (plan) => plan.buses,
  projection: { name: 'stages', schema: audioStages, read: (bus) => bus.stages },
})
export const speakerAccess = memberAccess({
  ...graph,
  scope: 'speaker',
  schema: audioSpeaker,
  active: (plan) => [plan.output],
})
export const controlAccess = memberAccess({
  ...graph,
  scope: 'control',
  schema: audioControl,
  // The slot points to the ID of the first binding, not its enclosing object.
  active: (plan) => plan.controls.map(({ id, source }) => ({ id, source: source.slice(0, -1) })),
})
const slot = z.int().nonnegative()
const usage = z.strictObject({
  bus: audioBus.shape.id,
  stage: slot,
  kind: z.enum(['lowpass', 'pan', 'gain']),
  control: audioControl,
  source: sourceSpan,
})
export const controlUses = operation({
  ...readFile,
  verb: 'explain',
  id: 'required',
  summary: 'Trace every live use of a shared slot with the local response time and source',
  args: z.strictObject({ ...source, passThrough }),
  result: z.strictObject({ id: audioControl.shape.id, slot, uses: z.array(usage).nonempty() }),
  async run({ env, command }, args) {
    const { doc, plan } = await prepareGraph(env, args)
    const id = command.resource.id!
    const { index: slot } = controlAccess.address(plan, id)
    const uses = plan.buses.flatMap((bus) =>
      bus.stages.flatMap(({ kind, value }, stage) => {
        if (typeof value === 'number' || value.slot !== slot) return []
        const source = [...bus.source, 'stages', stage, 'value']
        return [
          {
            bus: bus.id,
            stage,
            kind,
            control: activeMember(audioControl, plan.ir, source),
            source: unwrap(doc.span(source)),
          },
        ]
      }),
    )
    return { id, slot, uses }
  },
})
