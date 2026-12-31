import type { CompileOptions } from '../composition/algebra.js'
import type { Game } from '../composition/schema.js'
import { compileGame, type Simulation } from '../composition/game-compiler.js'
import { isMetricProcessor, metricProcessor, metricReader } from '../metrics/processor.js'
import type { MetricReader } from '../metrics/runtime.js'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import type { WorldHandle } from './instance.js'

type Declaration = NonNullable<Game['processors']>[number]

/** Workers rebuild the same built-in from data. Do not trust a native
 * extension merely because it uses a built-in id, tag or version. */
export function isBuiltin({ parameters }: Declaration) {
  return (
    parameters !== null &&
    typeof parameters === 'object' &&
    !Array.isArray(parameters) &&
    parameters.kind === 'everlight.metrics.collector'
  )
}

/** A declared component access list says nothing about a host processor's
 * external effects, snapshot format or ability to run in another worker. */
export function externalProcessor(game: Game) {
  return game.processors?.find((entry) => !isBuiltin(entry))
}

export function compileWorldGame(game: Game, options?: CompileOptions) {
  if (!game.processors?.some(isBuiltin)) return compileGame(game, options)
  const processors = [...(options?.processors ?? [])]
  for (const [index, entry] of game.processors.entries()) {
    if (!isBuiltin(entry)) continue
    const matches = processors.filter((p) => p.id === entry.id)
    if (matches.some((p) => !isMetricProcessor(p)))
      throw new EngineFault(
        issue('world.processorOverride', {
          phase: 'compile',
          path: ['processors', index, 'id'],
          context: { id: entry.id },
        }),
      )
    if (!matches.length) processors.push(metricProcessor(entry.id))
  }
  return compileGame(game, { ...options, processors })
}

/** Match WorldOutput delivery semantics. A failed display must not put the
 * simulation in the failed state or consume the same input a second time. */
export function worldMetrics(
  simulation: Simulation,
  name: string,
  owner: WorldHandle,
  report: (problem: EngineIssue) => void,
  cache: WeakMap<MetricReader, MetricReader>,
) {
  if (!simulation.ir.processors?.some((entry) => entry.id === name && isBuiltin(entry)))
    throw new EngineFault(issue('processor.missing', { context: { id: name } }))
  const source = simulation.processor(metricProcessor(name))
  const known = cache.get(source)
  if (known) return known
  const result = metricReader(source, (cause) =>
    report(
      issue('world.observer', {
        phase: 'effect',
        context: { ...owner, processor: name, committed: true },
        cause: asIssue(cause, 'effect'),
      }),
    ),
  )
  cache.set(source, result)
  return result
}
