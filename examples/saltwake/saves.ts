import { plan, book } from './charter'

// The first release stored the raw initial Harbor record as its processor
// parameters. Preserve every saved field and the entire old GAS declaration.
// Only wrap that initial record with the default program. restore() still
// checks full plan equality and the compiled manifest before exposing a run.
export function upgradeSave(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== 'object' || !('game' in snapshot)) return snapshot
  const game = snapshot.game
  if (!game || typeof game !== 'object' || !('processors' in game) || !Array.isArray(game.processors))
    return snapshot
  const saved = game.processors.find((p) => p?.id === book.id)
  if (!saved?.parameters || !Object.hasOwn(saved.parameters, 'phase')) return snapshot
  const current = plan.ir.processors!.find((p) => p.id === book.id)!.parameters
  if (!current || typeof current !== 'object' || !('program' in current))
    throw Error('Missing Harbor rules')
  const processors = game.processors.map((p) =>
    p === saved ? { ...p, parameters: { initial: p.parameters, program: current.program } } : p,
  )
  return { ...snapshot, game: { ...game, processors } }
}
