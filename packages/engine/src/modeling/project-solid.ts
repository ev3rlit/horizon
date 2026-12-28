import { err, issue, ok, type Result } from '../result.js'
import { compileModelSource, workshopV4 } from './source.js'
import { evaluateModelCandidate } from './evaluate.js'
import { openModelMaterializer, type ArtifactInstance } from './artifact.js'

/** Evaluate one workshop prototype. The materializer and candidate belong only to this
 * attempt. The project may retain the result once its complete assembly is accepted. */
export function projectSolid(
  id: string,
  compose: readonly unknown[],
  output: string,
  seed: number,
): Result<ArtifactInstance> {
  const plan = compileModelSource(
    {
      kind: 'modeling.source',
      version: 1,
      id,
      library: workshopV4.name,
      unit: 'm',
      angle: 'rad',
      seed,
      program: { version: 1, compose },
      outputs: [output],
    },
    workshopV4,
  )
  if (!plan.ok) return plan
  const candidate = evaluateModelCandidate(plan.value)
  if (!candidate.ok) return candidate
  const { result } = openModelMaterializer()(candidate.value.model.parts, plan.value.revision)
  if (!result.ok) return result
  const { instances } = result.value
  if (instances.length !== 1)
    return err(
      issue('model.project.type', {
        phase: 'compile',
        kind: 'rejection',
        path: ['solid', 'output'],
        context: { expected: 1, actual: instances.length },
      }),
    )
  return ok(instances[0])
}
