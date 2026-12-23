import {
  at,
  atomic,
  emit,
  entity,
  event,
  game,
  payload,
  seconds,
  when,
} from '../../src/engine/composition/index.js'
import { compileContexts } from '../../src/engine/context/index.js'
import {
  bindMetricContext,
  counter,
  metricProcessor,
  metricSnapshotSchema,
} from '../../src/engine/metrics/index.js'
import { compileWorlds, type WorldHandle } from '../../src/engine/worlds/index.js'

const hz = 10
const fields = ['damage', 'dps', 'lifetime', 'quest']
const screens = compileContexts({
  version: 1,
  inputs: fields.map((id) => ({
    id,
    type: 'number',
    min: 0,
    default: 0,
    persistence: 'transient',
    scopes: ['player'],
  })),
})
const links = fields.map((view) => ({ view, key: view, empty: 0 }))
const hunt = metricProcessor().declare({
  owner: 'Ranger',
  program: {
    version: 1,
    clock: 'simulation',
    scope: 'player',
    instruments: [counter('hits', { retention: 5 }), counter('defeats')],
    views: [
      { id: 'damage', metric: 'hits', op: 'sum' },
      { id: 'dps', metric: 'hits', op: 'rate', window: 5 },
      { id: 'lifetime', metric: 'defeats', op: 'sum' },
      { id: 'quest', metric: 'defeats', op: 'increase', since: 'accepted' },
    ],
    alerts: [{ id: 'completed', view: 'quest', when: 'atLeast', threshold: 30, once: true }],
    recordings: fields.map((view) => ({ view, retention: 600, maxSamples: 2048 })),
  },
  collectors: [
    { output: 'hit', write: { kind: 'increment', metric: 'hits', value: 'output' } },
    { output: 'goblin', write: { kind: 'increment', metric: 'defeats', value: 'output' } },
    { output: 'accept', write: { kind: 'mark', name: 'accepted' } },
  ],
})

const encounter = game(
  entity(
    'Ranger',
    when(at(seconds(0)), atomic(emit('goblin', 18), emit('accept', 1))),
    when(at(seconds(10)), atomic(emit('hit', 100), emit('goblin', 12))),
    when(at(seconds(12)), emit('hit', 50)),
    when(event('strike'), emit('hit', payload())),
    when(event('hunt'), emit('goblin', payload())),
  ),
  hunt,
)
const plan = compileWorlds({
  version: 1,
  definitions: [{ id: 'forest', game: encounter, clock: { hz } }],
})

export function openBattle() {
  const live = plan.create()
  const ui = screens.create()
  const player = ui.open({ kind: 'player', id: 'Ranger' })
  const hud = ui.open({ kind: 'screen', parent: player.id, id: 'HUD' })
  let world = live.instantiate('forest', 'West')
  function use(handle: WorldHandle) {
    world = handle
    const reader = live.metrics(world)
    bindMetricContext(reader, player, links)
    return reader
  }
  function start() {
    live.start(world)
    live.pause(world)
    live.step(world, 12 * hz)
    return use(world)
  }
  let reader = start()
  const playing = () => live.inspect(world).status === 'running'
  function pause() {
    if (playing()) live.pause(world)
  }
  function advance(seconds: number) {
    const [error] = live.advance(seconds)
    if (error) throw Error(error.code)
  }
  function post(event: string, value: number) {
    live.post(world, event, value)
    if (playing()) advance(1 / hz)
    else live.step(world)
  }

  return {
    read() {
      return {
        tick: reader.tick,
        next: reader.nextTick,
        playing: playing(),
        dps: Number(hud.read('dps')),
        damage: Number(hud.read('damage')),
        lifetime: Number(hud.read('lifetime')),
        quest: Number(hud.read('quest')),
        baseline: reader.baseline('quest')!.total,
        completion: reader.lastEvent('completed'),
      }
    },
    recording: (view: string) => reader.recording(view),
    forecast() {
      // Replay in an isolated prediction world. Advances there never reach the HUD,
      // the saved history, or the live world's subscribers.
      if (reader.nextTick === null) return []
      const { snapshot } = live.replay(live.snapshot(world), { steps: 5 * hz, inputs: [] })
      const state = snapshot.simulation.processors?.find((entry) => entry.id === 'Metrics')?.state
      const trace = metricSnapshotSchema.parse(state).recordings.find((row) => row.view === 'dps')!
      return trace.points.filter((p) => p.tick > reader.tick)
    },
    toggle() {
      if (playing()) pause()
      else live.resume(world)
    },
    pause,
    advance,
    step() {
      pause()
      live.step(world, hz)
    },
    next() {
      const due = reader.nextTick
      if (due === null) return
      pause()
      live.step(world, Math.ceil(((due - reader.tick) * hz) / 1e6))
    },
    strike(power: 50 | 100) {
      post('strike', power)
    },
    hunt(all = false) {
      if (reader.lastEvent('completed')) return
      const remaining = 30 - Number(hud.read('quest'))
      post('hunt', all ? remaining : 1)
    },
    save() {
      pause()
      return JSON.stringify(live.snapshot(world))
    },
    restore(json: string) {
      const saved = JSON.parse(json)
      if (saved?.mode !== 'live' || saved.status !== 'paused' || saved.definition !== 'forest')
        throw Error('Invalid forest checkpoint')
      reader = use(live.restore(saved, world.id, world))
    },
    reset() {
      world = live.reset(world)
      reader = start()
    },
    close() {
      live.close()
      ui.dispose()
    },
  }
}
export type Battle = ReturnType<typeof openBattle>
