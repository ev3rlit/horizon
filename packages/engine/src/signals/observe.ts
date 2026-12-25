import { checkGameTree } from '../composition/game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import { checkPortUse, invalid } from '../composition/ports.js'
import { keyOf, publishedPorts } from '../composition/plan.js'
import { gameSchema, type Game, type PortContract } from '../composition/schema.js'
import type { ObservationPort } from '../composition/observation.js'
import type { GamePlan } from '../composition/simulation.js'
import { asIssue, attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import type { Range } from '../units/range.js'
import type { Unit } from '../units/catalog.js'
import { signalSchema, type Clock, type Signal, type SignalPipeline } from './schema.js'
import { projection } from './transform.js'

type Input = ReturnType<typeof projection>['reads'][number]
type Reader = Pick<ObservationPort, 'read'> & { readonly ir?: Game }
export type SignalObservation<U extends Unit = Unit> = Readonly<{
  ir: SignalPipeline
  reads: readonly string[]
  output: Range<U>
  space: string
  clock: Clock
  origin: Readonly<{ unit: SourcePath; space: SourcePath }>
  evaluate(port: Reader): Result<number>
}>

function externalPorts(game: Game) {
  checkGameTree(game)
  const entries = new Map<string, PortContract>()
  for (const row of gameSchema.parse(game).entities)
    for (const part of row.components) if (part.port) entries.set(row.id + '.' + part.id, part.port)
  return entries
}
function check(ports: ReadonlyMap<string, PortContract>, name: string, { source, path }: Input) {
  checkPortUse(name, { ...source, direction: 'output' }, ports.get(name), path)
}

/** One physical read per distinct source, even when a signal occurs in
 * several branches. Evaluate the same algebra as an ECS binding, without
 * creating a controller, writing to the game or advancing its clock. */
export function observeSignal<U extends Unit>(
  plan: GamePlan,
  source: Signal<U, Clock, string>,
): Result<SignalObservation<U>>
export function observeSignal(plan: GamePlan, source: unknown): Result<SignalObservation>
export function observeSignal(plan: GamePlan, source: unknown): Result<SignalObservation> {
  return attempt(
    () => {
      checkTree(source)
      const ir = freeze(signalSchema.parse(source))
      const { value, output, space, clock, reads, trace } = projection(ir)
      const known = publishedPorts(plan.ir) ?? externalPorts(plan.ir)
      const inputs = new Map<string, Input>()
      for (const item of reads) {
        const name = keyOf(item.source.ref)
        if (!plan.has(item.source.ref))
          invalid('signal.reference', [...item.path, 'ref'], { component: name })
        check(known, name, item)
        if (!inputs.has(name)) inputs.set(name, item)
      }
      const compiled = plan.formula(ir.source.ref.entity, value)
      if (!compiled.ok) throw new EngineFault(compiled.error)
      const formula = compiled.value
      const verified = new WeakSet<Game>()
      if (publishedPorts(plan.ir)) verified.add(plan.ir)
      function verify(game: Game) {
        if (verified.has(game)) return
        const compiledPorts = publishedPorts(game)
        const current = compiledPorts ?? externalPorts(game)
        for (const [name, item] of inputs) {
          try {
            check(current, name, item)
          } catch (error) {
            throw new EngineFault(
              issue('observation.stale', {
                kind: 'rejection',
                path: item.path,
                context: { component: name },
                cause: asIssue(error, 'compile'),
              }),
            )
          }
        }
        if (compiledPorts) verified.add(game)
      }
      return freeze({
        ir,
        output,
        space,
        clock,
        reads: [...inputs.keys()],
        origin: { unit: trace.unit, space: trace.space },
        evaluate(port: Reader) {
          return attempt(
            () => {
              const game = port.ir
              if (game) verify(game)
              const samples = new Map<string, number>()
              for (const [name, { source, path }] of inputs) {
                let n: number
                try {
                  n = port.read(source.ref)
                } catch (error) {
                  throw new EngineFault(
                    issue('observation.read', {
                      path,
                      context: { component: name },
                      cause: asIssue(error),
                    }),
                  )
                }
                const { min, max } = source.range
                if (!Number.isFinite(n) || n < min || n > max)
                  throw new EngineFault(
                    issue('signal.outOfRange', {
                      kind: 'rejection',
                      path,
                      context: { component: name, min, max, ...(Number.isFinite(n) && { value: n }) },
                    }),
                  )
                samples.set(name, n)
              }
              const result = formula.evaluate({ read: (ref) => samples.get(keyOf(ref))! })
              if (!result.ok) throw new EngineFault(result.error)
              return result.value
            },
            'runtime',
            'observation.read',
          )
        },
      })
    },
    'compile',
    'signal.invalid',
  )
}
