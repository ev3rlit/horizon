import { isDeepStrictEqual } from 'node:util'
import { battle } from './battle'
import { pads, point } from './board'

/** Replay the actual command host. Keep the idle income separate from gathering. */
export async function observe(variant: string, profile: string, scope: string, example: string) {
  const active = variant === 'default'
  if (
    example !== 'deskwar/gather' ||
    profile !== 'cpu-20hz' ||
    scope !== 'gameplay' ||
    !(active || variant === 'idle')
  )
    throw Error('Unknown DESK WAR check')
  const game = battle()
  try {
    const unit = game.units.find((u) => !u.side && u.kind === 'Clip')!
    const held = () => unit.actor.readGrants({ definition: 'Gather' })
    const rows: number[][] = []
    const ticks = [0, 40, 80, 81, 131, 160, 200]
    const stock = active ? [65, 71, 79, 79, 79, 87, 93] : [65, 65, 67, 67, 67, 69, 69]
    const counts = [0, 1, 1, 0, 0, 1, 1]
    let first: ReturnType<typeof held>[number] | undefined
    let retained = true
    let renewed = false
    for (let tick = 0; tick <= 200; tick++) {
      if (active && (tick === 1 || tick === 132)) game.command([unit], pads[0])
      if (active && tick === 81) game.command([unit], point(-6, -1))
      if (tick) game.step()
      const grants = held()
      if (tick === 40) first = grants[0]
      if (tick > 40 && tick <= 80 && (grants.length !== 1 || grants[0] !== first)) retained = false
      if (tick === 160) renewed = !!grants[0] && !isDeepStrictEqual(grants[0], first)
      if (ticks.includes(tick)) rows.push([tick, grants.length, game.bases[0].read('Stock')])
    }
    const facts: { kind: string; id: string; value: unknown }[] = [
      { kind: 'gameplay', id: 'rows', value: rows },
    ]
    const mismatch = rows.findIndex(
      ([, count, amount], i) => count !== (active ? counts[i] : 0) || amount !== stock[i],
    )
    let difference = mismatch === -1 ? null : 'Unexpected grants or Stock at tick ' + ticks[mismatch]
    if (active) {
      const result = first && unit.actor.tryActivate(first)
      const old = result && {
        status: result.status,
        code: result.failures[0]?.code ?? null,
        stateCommitted: result.stateCommitted,
      }
      facts.push({ kind: 'gameplay', id: 'handles', value: { retained, renewed, old: old ?? null } })
      if (!retained || !renewed) difference ??= 'Grant was replaced during stay or reused on reentry'
      if (old?.status !== 'Rejected' || old.code !== 'RemovedAbility' || old.stateCommitted)
        difference ??= 'Old grant was not rejected without committing state'
    }
    const idle = { gather: false, ticks }
    const execution = {
      checkId: 'grants-and-stock',
      profile: { backend: 'cpu', hz: 20 },
      input: active ? { gather: true, ticks, compare: 'idle' } : idle,
      baseline: active ? idle : undefined,
      expected: active ? ['replayed', counts, stock, 'RemovedAbility'] : ['replayed', stock],
    }
    return { execution, observed: { outcome: 'replayed', facts }, difference }
  } finally {
    game.dispose()
  }
}
