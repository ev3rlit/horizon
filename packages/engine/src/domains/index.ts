/**
 * Combine a game, its commands, sensors, outputs and frame bindings into one part that connects
 * to physics, audio or UI.
 * @module
 */
import { attempt, EngineFault } from '../result.js'
import { checkGameTree } from '../composition/game-tree.js'
import { freeze } from '../declarations.js'
import { world } from '../composition/world.js'
import type { CompileOptions } from '../composition/algebra.js'
import { compileGameResult, type SimulationOptions } from '../composition/game-compiler.js'
import type { World } from '../world.js'
import { domainSchema } from './schema.js'
import { linkDomain } from './execution.js'
export type { GamePort, Hit, Presentation, Receipt } from './execution.js'
export * from './physics.js'
export * from './audio.js'
export * from './motion.js'
export { domainFeatures } from './features.js'
export * from './schema.js'

export function compileDomain(source: unknown, options?: CompileOptions) {
  checkGameTree(source)
  const ir = freeze(domainSchema.parse(source))
  const result = compileGameResult(ir.game, options)
  if (!result.ok) throw new EngineFault({ ...result.error, path: ['game', ...result.error.path] })
  const game = result.value
  const { connect, present } = linkDomain(game, ir)
  return Object.freeze({
    ir,
    game,
    connect,
    present,
    attach: (base: World) => world(base.name, base, ir.game, ir.bindings),
    create(options: SimulationOptions = {}) {
      const run = game.create(options)
      return { run, ...connect(run) }
    },
  })
}
export const compileDomainResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileDomain(source, options), 'compile', 'domain.invalid')
export type DomainPlan = ReturnType<typeof compileDomain>
