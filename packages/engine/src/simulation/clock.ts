import { z } from 'zod'
import { frequency } from '../composition/dsl.js'
import { deadline } from '../worlds/clock.js'
import * as worlds from '../worlds/index.js'
import { take, type Owner, type Plan, type Program } from '../hosting/execution-port.js'
import type { Result } from '../result.js'

// The fixed-clock distribution has no Execution entry. Detect the optional
// world port before loading its compiler. Never switch clocks on a live owner.
const entries = Object.entries({ physics: 120, combat: 60, decision: 10 })
const document = {
  version: 1,
  sources: {},
  maps: {},
  root: {
    kind: 'group',
    id: 'arena',
    pause: 'inherit',
    inputs: {},
    outputs: {},
    children: entries.map(([id, hz]) => ({
      kind: 'unit',
      id,
      work: id,
      clock: 'sim',
      when: frequency(hz),
      reads: {},
    })),
  },
}
const registry = {
  contracts: {},
  work: Object.fromEntries(
    entries.map(([id]) => [id, { executor: 'cpu', writes: [id], effects: [], inputs: {}, outputs: {} }]),
  ),
}
const schema = z.strictObject({
  physics: z.int().nonnegative(),
  combat: z.int().nonnegative(),
  decision: z.int().nonnegative(),
})
const counts = (tick: number) => ({
  physics: tick,
  combat: Math.floor(tick / 2),
  decision: Math.floor(tick / 12),
})
type ExecutionOwner = Owner & { snapshot(): Result<unknown> }
type Open = (
  p: Plan,
  program: Program & { state: unknown; schema: typeof schema; work: object },
  saved?: unknown,
) => Result<ExecutionOwner>
async function compiler() {
  if (!('openExecutionWorld' in worlds)) return
  const entry = '../execution/index.js'
  const { compileExecution } = await import(entry)
  const plan = take<Plan>(compileExecution(document, registry))
  const work = Object.fromEntries(
    entries.map(([id]) => [
      id,
      (state: Record<string, number>) => ({ state: { ...state, [id]: state[id] + 1 } }),
    ]),
  )
  const open = worlds.openExecutionWorld as unknown as Open
  return (scope: Program['scope'], saved?: unknown) =>
    take(open(plan, { scope, state: counts(0), schema, work }, saved))
}
const execution = await compiler()
export type ClockSave = { kind: 'execution' | 'fixed'; tick: number; cursor?: unknown }
export function openClock(
  scope: Program['scope'],
  kind: ClockSave['kind'] = execution ? 'execution' : 'fixed',
  saved?: ClockSave,
) {
  if (kind !== 'fixed' && kind !== 'execution') throw Error('simulation.clock')
  if (saved && (kind !== saved.kind || (kind === 'execution') !== (saved.cursor !== undefined)))
    throw Error('simulation.cursor')
  if (kind === 'execution' && !execution) throw Error('simulation.executionUnavailable')
  const owner = kind === 'execution' ? execution!(scope, saved?.cursor) : undefined
  let tick = saved?.tick ?? 0
  function check() {
    if (!owner) return
    const c = owner.read(),
      s = schema.parse(c.state)
    if (
      c.tick !== tick ||
      c.at !== deadline(tick, 120) ||
      s.physics !== tick ||
      s.combat !== Math.floor(tick / 2) ||
      s.decision !== Math.floor(tick / 12) ||
      c.stopped ||
      take(owner.nextDue('sim')) !== deadline(tick + 1, 120)
    )
      throw Error('simulation.phase')
  }
  try {
    check()
  } catch (e) {
    owner?.dispose()
    throw e
  }
  return {
    kind,
    next() {
      const through = deadline(tick + 1, 120)
      let combat = (tick + 1) % 2 === 0,
        decision = (tick + 1) % 12 === 0
      if (owner) {
        const report = take(owner.advance({ clock: 'sim', seq: tick + 1, through }))
        const notice = report.notices[0]
        if (
          report.notices.length !== 1 ||
          notice.receipt.status !== 'committed' ||
          notice.turn[0].ticket.at !== through
        )
          throw Error('simulation.execution')
        const units = new Set(notice.turn.map((job) => job.ticket.path.at(-1)))
        if (
          !units.has('physics') ||
          combat !== units.has('combat') ||
          decision !== units.has('decision')
        )
          throw Error('simulation.phase')
        combat = units.has('combat')
        decision = units.has('decision')
      }
      tick++
      return { through, combat, decision }
    },
    snapshot(): ClockSave {
      check()
      return owner ? { kind, tick, cursor: take(owner.snapshot()) } : { kind, tick }
    },
    dispose() {
      owner?.dispose()
    },
  }
}
