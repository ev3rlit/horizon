import { declarationSource, type Diagnostic } from '../engine/authoring'
import { asIssue, issue, type EngineIssue } from '../engine/result'
import {
  compileGame,
  expandGame,
  restoreGame,
  type GamePlan,
  type GameInput,
  type Simulation,
} from '../engine/composition'
import { readSave, type Save } from '../engine/persistence'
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
      kind: 'world' | 'game' | 'scenario' | 'domain' | 'features' | 'network' | 'snapshot' | 'save'
      save?: Pick<Save, 'slot' | 'id' | 'revision' | 'gameVersion'>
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
  if (through !== undefined && (!Number.isFinite(through) || through < 0 || through > 86400))
    return failure(
      issue('review.time', {
        phase: 'validation',
        message: '검사 시각은 0초에서 86,400초 사이로 지정하세요.',
      }),
    )
  let outputs = 0,
    recovered = 0
  const observers = { onEmit: () => outputs++, onError: () => recovered++ }
  function inspect(
    run: Simulation,
    kind: Extract<Review, { ok: true }>['kind'],
    time: number,
    save?: Save,
  ): Review {
    try {
      const step = run.tryAdvanceTo(time)
      if (!step.ok) return failure(step.error)
      return {
        ok: true,
        kind,
        time: run.time,
        entities: run.ir.entities.length,
        rules: run.graph.rules.length,
        outputs,
        recovered,
        ...(save && {
          save: { id: save.id, slot: save.slot, gameVersion: save.gameVersion, revision: save.revision },
        }),
      }
    } finally {
      run.dispose()
    }
  }
  try {
    if (
      doc &&
      typeof doc === 'object' &&
      'kind' in doc &&
      (doc.kind === 'everlight.save' || doc.kind === 'everlight.snapshot')
    ) {
      const saved = doc.kind === 'everlight.save' ? readSave(doc) : undefined
      const run = restoreGame(saved?.snapshot ?? doc, observers)
      return inspect(run, saved ? 'save' : 'snapshot', through ?? run.time, saved)
    }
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
    plan.checkDuration(time)
    return inspect(plan.prepare({ inputs, seed, ...observers }), kind, time)
  } catch (e) {
    return failure(asIssue(e, 'compile', 'review.invalid'))
  }
}
