/** @module One deterministic combat run for story battles, practice, rematches and playback. */
import { runCombat } from '../battle'
import type { Travel } from '../campaign/types'
import { directEncounter } from './director'
import { animalFor, freeze, prepareSortie, same, validateSortie } from './input'
import type { BattleRecord, Sortie, Order } from './types'
import { commandLog, validOrders } from './orders'
export { tactics, validOrders } from './orders'
export type * from './types'
export { compileMember } from '../content/animals'
export { prepareSortie, validateSortie, type Practice } from './input'
export { decideEnd, inRing } from './director'

const reports = new WeakSet<BattleRecord>()
export function produced(record: BattleRecord): boolean {
  return reports.has(record)
}

export function openEncounter(raw: Sortie) {
  return start(raw, [], false)
}

function start(raw: Sortie, orders: readonly Order[], playback: boolean) {
  const log = commandLog(orders, playback)
  validateSortie(raw)
  const input = freeze(structuredClone(raw))
  const team = (side: 'dawn' | 'dusk') => input.units.filter((u) => u.side === side)
  const dawn = team('dawn'),
    dusk = team('dusk')
  const at = ({ x, z, lane }: Sortie['units'][number]) => ({ x, z, lane })
  let director!: ReturnType<typeof directEncounter>
  const combat = runCombat({
    seed: input.seed,
    round: 1,
    squads: { dawn: dawn.map(animalFor), dusk: dusk.map(animalFor) },
    positions: { dawn: dawn.map(at), dusk: dusk.map(at) },
    direct(context) {
      director = directEncounter(input, context, log)
      return director.controls
    },
  })
  const tick = combat.tick
  const dispose = combat.dispose
  let disposed = false
  let report: BattleRecord | undefined
  const finished = () => director.result() !== undefined
  function record(retreat = false): BattleRecord {
    if (report) return report
    if (retreat && !finished()) director.retreat()
    const end = director.result()
    if (!end) throw Error('result.invalid')
    const units = combat.unitReports().map((r, i) => {
      const f = combat.fighters[i]
      return { ...r, x: f.x, z: f.z, key: director.key(f) }
    })
    // Keep only decisive moments in the travel ledger. Detailed events are regenerated on playback.
    const moments =
      input.purpose === 'practice'
        ? director.moments
        : director.moments.filter(
            (m) =>
              m.kind === 'order' ||
              m.kind === 'fall' ||
              m.kind === 'goal' ||
              m.kind === 'interrupt' ||
              (m.shape !== null && !m.castId.includes('/poke/')),
          )
    const executed = log.read()
    report = freeze(
      structuredClone({
        input,
        end,
        frame: combat.frame,
        units,
        moments,
        denied: combat.denied,
        ...(executed.length ? { orders: executed } : {}),
      }),
    )
    if (!playback) reports.add(report)
    return report
  }
  return Object.assign(combat, {
    input,
    record,
    finished,
    tick: () => !finished() && tick(),
    order: (tactic: Order['tactic']) => !disposed && !finished() && log.request(combat.frame, tactic),
    cooldown: () => log.cooldown(combat.frame),
    orders: log.read,
    lastOrder: log.last,
    dispose() {
      disposed = true
      dispose()
    },
    hazards: director.hazards,
    moments: director.moments,
    actorKey: director.actorKey,
  })
}
export type EncounterRun = ReturnType<typeof openEncounter>
export function restoreEncounter(
  input: Sortie,
  frame: number,
  travel?: Travel,
  orders: readonly Order[] = travel?.active?.orders ?? [],
) {
  validateSortie(input)
  if (travel) {
    const active = travel.active
    if (
      !active ||
      frame !== active.frame ||
      !same(active.input, input) ||
      !same(active.orders ?? [], orders) ||
      (input.purpose === 'story' && (travel.step !== 'ready' || travel.quest !== input.quest))
    )
      throw Error('checkpoint.invalid')
    const request = input.attempt.split('/')[2]
    const expected = prepareSortie(travel, input.encounter, travel.lineup, request, input.purpose)
    if (!same(expected, input)) throw Error('checkpoint.invalid')
  }
  if (!Number.isInteger(frame) || frame < 0 || frame >= input.limit) throw Error('checkpoint.invalid')
  if (!validOrders(orders, frame)) throw Error('checkpoint.invalid')
  const run = start(input, orders, false)
  try {
    while (run.frame < frame && run.tick()) {}
    if (run.finished() || run.frame !== frame) throw Error('checkpoint.invalid')
    return run
  } catch (error) {
    run.dispose()
    throw error
  }
}
/** Open a read-only playback. It cannot produce a result for a live campaign. */
export function openReplay(record: BattleRecord) {
  validateSortie(record.input)
  if (record.frame > record.input.limit || !validOrders(record.orders, record.frame))
    throw Error('result.invalid')
  return start(record.input, record.orders ?? [], true)
}

/** Recompute a stored result without issuing campaign commands or retaining a world. */
export function replayRecord(record: BattleRecord): BattleRecord {
  const run = openReplay(record)
  try {
    while (run.frame < record.frame && run.tick()) {}
    const result = run.record(record.end === 'retreat' || record.end === 'practice')
    if (!same(result, record)) throw Error('result.invalid')
    return result
  } finally {
    run.dispose()
  }
}
