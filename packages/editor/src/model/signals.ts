import { declarationSource } from '../../../../src/engine/authoring'
import { checkTree, sameData } from '../../../../src/engine/declarations'
import { attempt, type Result, type SourcePath } from '../../../../src/engine/result'
import {
  compileSignalsResult,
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
    const name = port.ref.entity + '.' + port.ref.component
    return {
      name,
      path,
      unit: port.range.unit,
      clock: typeof port.clock === 'string' ? port.clock : port.clock.id,
      definition: definitions.get(name),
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
  return { source, result, links }
}
function readStructure(value: unknown) {
  const data = attempt(
    () => {
      checkTree(value)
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
    ir.systems.every((s) => game.systems.some((other) => sameData(s, other)))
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
      const ir = structuredClone(result.value.game.ir)
      const sim = (world.simulation ??= {
        game: { version: 1, entities: [], systems: [] },
        bindings: [],
      })
      const ids = new Set(sim.game.entities.map((t) => t.id))
      for (const [i, e] of ir.entities.entries()) {
        if (ids.has(e.id)) reject('signal.duplicate', ['entities', i], e.id + ' 엔티티가 이미 있습니다.')
      }
      sim.game.entities.push(...ir.entities)
      sim.game.systems.push(...ir.systems)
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
