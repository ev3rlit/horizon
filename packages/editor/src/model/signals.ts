import { declarationSource } from '../../../../src/engine/authoring'
import { sameData } from '../../../../src/engine/declarations'
import { checkGameTree } from '../../../../src/engine/composition/game-tree'
import { game as composeGame } from '../../../../src/engine/composition/dsl'
import { keyOf } from '../../../../src/engine/composition/model'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../../../../src/engine/result'
import {
  compileSignalsResult,
  editSignals,
  signalsSchema,
  type Binding,
  type SignalPlan,
  type Signals,
} from '../../../../src/engine/signals'
import { defineWorld, type World } from '../../../../src/engine/world'
import { reject, type DocumentState, type WorldCommand } from './edit'

export function signalPreview(text: string) {
  const parsed = declarationSource(text, 'yaml').read()
  return parsed.ok ? compileSignalsResult(parsed.value) : parsed
}
type Endpoint = {
  name: string
  unit: string
  clock: string
  path: SourcePath
  definition?: SourcePath
}
const addresses = (ir: Signals) => {
  const definitions = new Map<string, SourcePath>()
  ir.game.entities.forEach((entity, i) =>
    entity.components.forEach((c, j) => {
      definitions.set(entity.id + '.' + c.id, ['game', 'entities', i, 'components', j, 'id'])
    }),
  )
  return (port: Binding['signal']['source'], path: SourcePath): Endpoint => {
    const name = keyOf(port.ref)
    return {
      name,
      path,
      unit: port.range.unit,
      clock: typeof port.clock === 'string' ? port.clock : port.clock.id,
      definition: definitions.get(port.ref.entity + '.' + port.ref.component),
    }
  }
}
// A structurally valid declaration can still have a semantic error. Keep its
// source map for diagnostics without granting it any executable effects.
export function inspectSignals(text: string) {
  const source = declarationSource(text, 'yaml')
  const parsed = source.read()
  const result = parsed.ok ? compileSignalsResult(parsed.value) : parsed
  const failed = result.ok ? undefined : result.error.path
  const ir = result.ok ? result.value.ir : parsed.ok ? readStructure(parsed.value) : undefined
  const point = ir ? addresses(ir) : undefined
  const links =
    ir && point
      ? ir.bindings.map((binding, index) => {
          const path: SourcePath = ['bindings', index]
          const inputs: Endpoint[] = []
          const steps: { name: string; path: SourcePath }[] = []
          const visit = (signal: Binding['signal'], origin: SourcePath) => {
            inputs.push(point(signal.source, [...origin, 'source']))
            signal.steps.forEach((step, i) => {
              const at = [...origin, 'steps', i]
              if (step.kind === 'lookup') visit(step.z, [...at, 'z'])
              if (step.kind === 'blend') {
                visit(step.other, [...at, 'other'])
                visit(step.weight, [...at, 'weight'])
              }
              if (step.kind === 'blendTracks') visit(step.driver, [...at, 'driver'])
              steps.push({ name: step.kind, path: [...at, 'kind'] })
            })
          }
          visit(binding.signal, [...path, 'signal'])
          const target = point(binding.target, [...path, 'target'])
          return {
            index,
            inputs,
            target,
            steps,
            invalid: failed?.[0] === 'bindings' && failed[1] === index,
          }
        })
      : []
  return { source, result, links, ir }
}

/** Use the same validated target edit as the CLI. Replace only the selected
 * source range and keep the file's line endings, other bindings and comments.
 * Reject ambiguous projections such as a shared YAML anchor. */
export function replaceSignalInput(text: string, index: number, producer: number): Result<string> {
  return attempt(
    () => {
      const { source, ir } = inspectSignals(text)
      const current = ir?.bindings[index]
      const input = ir?.bindings[producer]?.signal.source
      const path = ['bindings', index, 'signal', 'source']
      if (!ir || !current || !input)
        throw new EngineFault(issue('signal.reference', { phase: 'validation', path }))
      const edited = editSignals(ir, { kind: 'source', target: current.target.ref, source: input })
      const span = source.span(path)
      if (!span.ok) throw new EngineFault(span.error)
      const { start, end } = span.value
      const before = text.slice(start.offset, end.offset)
      const suffix = before.slice(before.trimEnd().length)
      const next = text.slice(0, start.offset) + JSON.stringify(input) + suffix + text.slice(end.offset)
      const checked = signalPreview(next)
      if (!checked.ok) throw new EngineFault(checked.error)
      if (!sameData(checked.value.ir, edited))
        throw new EngineFault(issue('signal.projection', { phase: 'validation', path }))
      return next
    },
    'compile',
    'signal.edit',
  )
}
function readStructure(value: unknown) {
  const data = attempt(
    () => {
      checkGameTree(value)
      return signalsSchema.parse(value)
    },
    'validation',
    'signal.invalid',
  )
  return data.ok ? data.value : undefined
}
export function connectionState(world: World, ir: SignalPlan['game']['ir']) {
  const game = world.simulation?.game
  if (!game) return 'new'
  const entities = new Map(game.entities.map((entity) => [entity.id, entity]))
  if (!ir.entities.some((e) => entities.has(e.id))) return 'new'
  return ir.entities.every((e) => sameData(entities.get(e.id), e)) &&
    ir.systems.every((s) => game.systems.some((other) => sameData(s, other))) &&
    (ir.queries ?? []).every((q) => game.queries?.some((other) => sameData(q, other))) &&
    (ir.relationTypes ?? []).every((r) => game.relationTypes?.some((other) => sameData(r, other))) &&
    Object.entries(ir.types ?? {}).every(([k, v]) => sameData(game.types?.[k], v)) &&
    Object.entries(ir.templates ?? {}).every(([k, v]) => sameData(game.templates?.[k], v)) &&
    (!ir.catalog || sameData(game.catalog, ir.catalog))
    ? 'installed'
    : 'collision'
}

// The compiler determines the installed ECS game.
// Revalidate the complete game with the existing world bindings in place.
export function bindSignals(base: DocumentState, text: string): Result<WorldCommand> {
  const result = signalPreview(text)
  if (!result.ok) return result
  return attempt(
    () => {
      const world = structuredClone(base.world)
      const ir = result.value.game.ir
      const sim = (world.simulation ??= {
        game: { version: 1, entities: [], systems: [] },
        bindings: [],
      })
      const ids = new Set(sim.game.entities.map((t) => t.id))
      for (const [i, e] of ir.entities.entries()) {
        if (ids.has(e.id)) reject('signal.duplicate', ['entities', i], e.id + ' 엔티티가 이미 있습니다.')
      }
      sim.game = composeGame(sim.game, ir)
      return {
        kind: 'replace' as const,
        document: base.id,
        revision: base.revision,
        world: defineWorld(world),
      }
    },
    'compile',
    'signal.world',
  )
}
