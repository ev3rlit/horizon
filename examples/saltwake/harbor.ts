import { z } from 'zod'
import { compileGame, game, records } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  cast,
  contribution,
  effect,
  impact,
  type Result,
} from 'everlight-engine/gameplay'
import { channels, type Lane, type Point } from './chart'

export const stepSeconds = 0.05
const ship = z.strictObject({
  id: z.int().positive(),
  lane: z.enum(['north', 'south']),
  d: z.number().nonnegative(),
})
export type Ship = z.infer<typeof ship>
const book = records(
  'Harbor',
  1,
  z.strictObject({
    phase: z.enum(['plan', 'sailing', 'paused', 'victory', 'loss']),
    departure: z.int().nonnegative(),
    sent: z.int().nonnegative(),
    fleet: z.array(ship).max(256),
  }),
)
const abilities = AbilityRuntime.processor()
const crew = gameplay({
  definitions: [
    ...impact.definitions,
    attributeSet(
      'Lantern',
      { id: 'Health', base: 8, min: 0 },
      { id: 'Echo', base: 3, min: 0, max: 6 },
      { id: 'Silver', base: 90, min: 0 },
    ),
    attributeSet('Current', { id: 'Flow', base: 1 }),
    attributeSet('Hull', { id: 'Health', base: 30, min: 0 }),
    contribution('Return', 'Flow', -2.35, {
      duration: 3,
      grantedTags: ['Tide.Returning'],
      cue: 'Tide.Crest',
    }),
    effect('Rest', { duration: 4, grantedTags: ['Cooldown.Bell'] }),
    cast(
      'Ring',
      { costs: [{ attribute: 'Echo', amount: 3 }], cooldown: 'Rest' },
      { op: 'commit', key: 'Sound' },
      { op: 'apply', effect: 'Return', to: 'target' },
    ),
  ],
  actors: [
    { id: 'Beacon', attributes: ['Lantern'], grants: ['Ring', 'Impact'] },
    { id: 'north', attributes: ['Current'] },
    { id: 'south', attributes: ['Current'] },
  ],
})
const plan = compileGame(game(crew, book.declare({ phase: 'plan', departure: 0, sent: 0, fleet: [] })), {
  processors: [abilities, book],
})
function take<T>(r: Result<T>) {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) throw Error(JSON.stringify(r))
  return r.value
}
export type Pulse = { kind: 'ring' | 'arrival' | 'loss'; p: Point; lane?: Lane }
export function harbor(snapshot?: unknown) {
  const run = snapshot === undefined ? plan.create({ seed: 73 }) : plan.restore(snapshot)
  const api = run.processor(abilities),
    state = run.processor(book)
  const light = api.actor('Beacon'),
    bell = light.snapshot().abilities.find((a) => a.definition === 'Ring')!.handle
  const view = (lane: Lane) => api.actor(lane).read('Flow')
  const events: Pulse[] = []
  function start() {
    if (state.phase !== 'plan') return false
    state.phase = 'sailing'
    state.departure = run.tick
    return true
  }
  function ring(lane: Lane) {
    if (state.phase !== 'sailing' || !state.fleet.some((b) => b.lane === lane)) return false
    const result = light.tryActivate(bell, api.actor(lane))
    if (result.status === 'Rejected') return false
    take(result)
    events.push({ kind: 'ring', lane, p: channels[lane].at(channels[lane].length) })
    return true
  }
  function tick() {
    if (state.phase !== 'sailing') return
    if (state.sent < 10 && run.tick - state.departure >= state.sent * 900000) {
      const hull = take(api.createSystem(['Hull']))
      state.fleet.push({ id: hull.id, d: 0, lane: state.sent % 3 === 2 ? 'south' : 'north' })
      state.sent++
    }
    for (const b of state.fleet) b.d = Math.max(0, b.d + view(b.lane) * 67 * stepSeconds)
    state.fleet = state.fleet.filter((b) => {
      const path = channels[b.lane]
      if (b.d < path.length) return true
      take(light.setBase('Health', light.read('Health') - 1))
      take(api.resolveSystem(b.id)!.dispose())
      events.push({ kind: 'arrival', p: path.at(path.length) })
      if (!light.read('Health')) state.phase = 'loss'
      return false
    })
    run.advanceToTick(run.tick + 50_000)
  }
  return { state, run, api, light, events, start, ring, tick, view }
}
export type Harbor = ReturnType<typeof harbor>
