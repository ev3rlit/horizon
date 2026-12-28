import asset from './talus.model.json' with { type: 'json' }
import { readModelProject } from '../../../packages/engine/src/modeling/project-source'
import {
  compileModelProject,
  type ProjectPlan,
} from '../../../packages/engine/src/modeling/project-plan'
import { openModelProject } from '../../../packages/engine/src/modeling/project-document'
import { read, type Values } from './parameters'
import type { Pickup } from './assembly'

/** Both hosts and the review renderer open the same portable source. */
export async function loadPickup(packageText?: string) {
  const source = read(
    await readModelProject({ packageText: packageText ?? JSON.stringify(asset) + '\n' }),
  )
  return read(compileModelProject(source))
}
let generation = 0
export function projectTruck(plan: ProjectPlan, initial?: Values) {
  const document = read(
    openModelProject(plan, { scope: { id: plan.source.root.id, generation: ++generation } }),
  )
  let drag = 1
  function evaluate(next: Values, preview = false): Pickup {
    read(document.edit(next, preview ? { kind: 'preview', drag } : { kind: 'detail' }))
    if (!preview) drag++
    const state = document.read()
    return ((preview && state.preview) || state.model) as unknown as Pickup
  }
  try {
    if (initial) evaluate(initial)
    return { document, evaluate, dispose: () => document.dispose() }
  } catch (e) {
    document.dispose()
    throw e
  }
}
