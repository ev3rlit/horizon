import { declarationSource, type Diagnostic } from '../engine/authoring'
import { asIssue, issue, type EngineIssue } from '../engine/result'
import { compileGame, expandGame, type GamePlan, type GameInput } from '../engine/composition'
import { compileScenario } from '../engine/scenario'
import { defineWorld } from '../engine/world'
import { compileNetwork } from '../engine/network'
import { compileDomain } from '../engine/domains'
import { openCatalogs } from '../engine/game-data'
import { gameFeatures } from '../../works/library'
import catalog from '../../works/data/catalog.json' with { type: 'json' }

export type ReviewRequest = { name: string; format: 'json' | 'yaml'; text: string; through?: number }
export type Review =
  | { ok: false; error: EngineIssue; locations: readonly Diagnostic[] }
  | {
      ok: true
      kind: 'world' | 'game' | 'scenario' | 'domain' | 'features' | 'network'
      time: number
      entities: number
      rules: number
      outputs: number
      recovered: number
    }

/** Every check has its own compiler, simulation and observer. Never connect
 * it to the viewport or deliver sounds, files or network operations. */
export function reviewSource({ name, format, text, through }: ReviewRequest): Review {
  const source = declarationSource(text, format, name)
  const failure = (error: EngineIssue): Review => ({
    ok: false,
    error,
    locations: source.diagnose(error),
  })
  const result = source.read()
  if (!result.ok) return failure(result.error)
  const doc = result.value
  try {
    let plan: GamePlan
    let kind: Extract<Review, { ok: true }>['kind'] = 'game'
    let seed = 0
    let inputs: GameInput[] = []
    if (doc && typeof doc === 'object' && 'kind' in doc && doc.kind === 'scenario') {
      kind = 'scenario'
      const compiled = compileScenario(doc, {
        features: gameFeatures,
        traceSource: source.trace,
        data: openCatalogs(catalog, 1),
      })
      plan = compiled.plan
      seed = compiled.ir.seed
      inputs = compiled.ir.inputs
    } else if (doc && typeof doc === 'object' && 'terrain' in doc) {
      kind = 'world'
      const world = defineWorld(doc)
      seed = world.seed
      const score = world.simulation
      if (!score || score.enabled === false)
        return { ok: true, kind, time: 0, entities: 0, rules: 0, outputs: 0, recovered: 0 }
      plan = compileGame(score.game)
      inputs = score.inputs ?? []
    } else if (doc && typeof doc === 'object' && 'kind' in doc && doc.kind === 'domain') {
      kind = 'domain'
      plan = compileDomain(doc).game
    } else if (doc && typeof doc === 'object' && 'kind' in doc && doc.kind === 'network') {
      kind = 'network'
      plan = compileNetwork(doc).game
    } else if (doc && typeof doc === 'object' && 'compose' in doc) {
      kind = 'features'
      plan = compileGame(expandGame(gameFeatures, doc, source.trace))
    } else plan = compileGame(doc)

    const time = through ?? inputs.at(-1)?.at ?? 0
    if (!Number.isFinite(time) || time < 0 || time > 86400)
      return failure(
        issue('review.time', {
          phase: 'validation',
          message: '검사 시각은 0초에서 86,400초 사이로 지정하세요.',
        }),
      )
    plan.checkDuration(time)
    let outputs = 0,
      recovered = 0
    const run = plan.prepare({ inputs, seed, onEmit: () => outputs++, onError: () => recovered++ })
    try {
      const step = run.tryAdvanceTo(time)
      if (!step.ok) return failure(step.error)
      return {
        ok: true,
        kind,
        time: run.time,
        entities: plan.ir.entities.length,
        rules: plan.graph.rules.length,
        outputs,
        recovered,
      }
    } finally {
      run.dispose()
    }
  } catch (e) {
    return failure(asIssue(e, 'compile', 'review.invalid'))
  }
}
