import {
  component,
  despawn,
  dynamic,
  entity,
  event,
  increment,
  matching,
  multiply,
  parallel,
  ref,
  spawn,
  system,
  when,
  type Game,
  type Simulation,
} from '../../packages/engine/src/composition/index'
import { sameData } from '../../packages/engine/src/declarations'

/** The fox fires shots and ranged creatures fire seeds. Each one is an entity,
 * so one declared flight moves all of them and a save already contains them. */
export type Flock = 'shot' | 'seed'
const columns = ['x', 'z', 'vx', 'vz', 'life'] as const
export type Missile = Readonly<Record<(typeof columns)[number], number>>
const missile = (id: string, flock: Flock, start: Missile) =>
  entity(id, component(flock, 1), ...columns.map((key) => component(key, start[key])))
/** The declared game without the missiles that are in the air right now. */
export const grounded = (game: Game): Game => ({
  ...game,
  entities: game.entities.filter((row) => {
    const flock = /^(shot|seed)[1-9]\d*$/.exec(row.id)?.[1] as Flock | undefined
    if (!flock) return true
    const start = Object.fromEntries(
      row.components.map((c) => [c.id, 'initial' in c && c.initial]),
    ) as Missile
    return !sameData(row, missile(row.id, flock, start))
  }),
})
// A flock moves in its own phase of a tick, after the phase has fired. Its sky
// can be empty, so the system is declared to need no members.
const flight = (flock: Flock, tick: number) =>
  dynamic(
    system(
      flock + 'Flight',
      matching(flock, ...columns),
      when(
        event(flock + 'Flight'),
        parallel(
          increment('x', multiply(ref('vx'), tick)),
          increment('z', multiply(ref('vz'), tick)),
          increment('life', -tick),
        ),
      ),
    ),
  )
export const flights = (tick: number) => [flight('shot', tick), flight('seed', tick)]

export function connectMissiles(run: Simulation) {
  const track = (id: string) => {
    const read = columns.map(
      (key) => [key, { enumerable: true, get: run.reader(ref(id, key)) }] as const,
    )
    return Object.defineProperties({}, Object.fromEntries(read)) as Missile
  }
  const load = (flock: Flock) => new Map(run.query(flock).map((id) => [id, track(id)]))
  const live = { shot: load('shot'), seed: load('seed') }
  const edit = (...changes: Parameters<typeof run.edit>) => {
    const result = run.edit(...changes)
    if (!result.ok) throw Error(result.error.code)
  }
  return {
    get shots() {
      return [...live.shot.values()]
    },
    get seeds() {
      return [...live.seed.values()]
    },
    launch(flock: Flock, ...starts: Missile[]) {
      // The lowest free names depend on the living flock alone. A restored
      // branch therefore names its next missile like the original.
      const ids: string[] = []
      for (let i = 1; ids.length < starts.length; i++)
        if (!live[flock].has(flock + i)) ids.push(flock + i)
      if (!ids.length) return
      edit(ids.map((id, i) => spawn(missile(id, flock, starts[i]))))
      for (const id of ids) live[flock].set(id, track(id))
    },
    /** Move one flock, then remove what hit something or burnt out. */
    fly(flock: Flock, strikes: (missile: Missile) => boolean) {
      if (!live[flock].size) return
      run.send(flock + 'Flight')
      const spent = [...live[flock]].filter(([, m]) => strikes(m) || m.life <= 0).map(([id]) => id)
      if (!spent.length) return
      edit(spent.map((id) => despawn(id)))
      for (const id of spent) live[flock].delete(id)
    },
  }
}
