import { createHash } from 'node:crypto'
import {
  P,
  above,
  add,
  after,
  at,
  atRevision,
  atomic,
  attach,
  batch,
  boost,
  bounds,
  cancel,
  chance,
  changed,
  compileGame,
  component,
  connect,
  constraint,
  count,
  deadline,
  derive,
  despawn,
  detach,
  disconnect,
  divide,
  dynamic,
  effect,
  emit,
  ensure,
  entity,
  event,
  every,
  fail,
  frequency,
  game,
  gameTick,
  increment,
  matching,
  message,
  multiply,
  not,
  numeric,
  onError,
  ownedBy,
  parallel,
  payload,
  property,
  query,
  recover,
  ref,
  refresh,
  related,
  relation,
  relationType,
  restoreGame,
  seconds,
  sequence,
  set,
  spawn,
  stack,
  struct,
  system,
  updateLink,
  wait,
  when,
  type EngineIssue,
  type EntityHandle,
  type Game,
  type StructuralChange,
} from '../packages/engine/src/composition'

/** Everything an application can observe after one operation. The digest is
 * checked in; the record itself is only printed when a digest differs. */
export type Step = { op: unknown; result: unknown; observed: unknown[]; state: unknown }
export type Run = ReturnType<typeof trace>

export function generator(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
  const int = (n: number) => next() % n
  return {
    int,
    chance: (percent: number) => int(100) < percent,
    pick: <T>(items: readonly T[]): T => items[int(items.length)],
  }
}
type Random = ReturnType<typeof generator>

const Follows = relationType('Follows', ['Body'], ['Body'], {
  inverse: 'followers',
  outgoing: { max: 1 },
  fields: { slack: { type: 'number', min: 0, max: 9, default: 1 } },
  onSourceDelete: 'detach',
  onTargetDelete: 'detach',
})
const Carries = relationType('Carries', ['Body'], [], {
  owned: true,
  inverse: 'carrier',
  onSourceDelete: 'cascade',
  onTargetDelete: 'detach',
})
const Needs = relationType('Needs', [], ['Body'], {
  inverse: 'neededBy',
  onTargetDelete: 'restrict',
  onSourceDelete: 'detach',
})

/** A constraint across fields is only checked when a whole edit has settled. */
const Tank = component(
  'Tank',
  struct(
    property('level', numeric({ type: 'number' }, { min: 0 }, { default: 4 })),
    property('capacity', { type: 'number', exclusiveMin: 0, default: 10 }),
    property('ratio', {
      type: 'number',
      computed: divide(ref('Tank', ['level']), ref('Tank', ['capacity'])),
    }),
    constraint(not(above(ref('Tank', ['level']), ref('Tank', ['capacity'])))),
  ),
)
const body = () => component('Body', { type: 'tag' })
/** Kinds share components in different subsets, so one system covers several shapes. */
const kinds = {
  walker: (id: string, r: Random) =>
    entity(
      id,
      body(),
      component('hp', 5 + r.int(6), bounds(0, 40)),
      component('regen', 1 + r.int(2)),
      component('due', 0),
      derive('power', multiply(ref('hp'), 2)),
      derive('reach', add(ref('power'), ref('regen'))),
    ),
  engine: (id: string, r: Random) =>
    entity(
      id,
      component('heat', r.int(4)),
      component('vents', 0),
      component('hp', 8, bounds(0, 40)),
      derive('load', add(ref('heat'), count('Needs'))),
      when(every(seconds(0.5)), increment('heat', 1)),
      when(above(ref('heat'), 3), emit('hot', ref('heat')), increment('vents', 1)),
    ),
  seed: (id: string, r: Random) =>
    entity(
      id,
      component('mass', 1 + r.int(5)),
      component('regen', 1),
      Tank,
      derive('power', ref('mass')),
    ),
  tail: (id: string, r: Random, to: string) =>
    entity(
      id,
      body(),
      component('step', 1 + r.int(3)),
      component('hp', 6, bounds(0, 40)),
      relation(Follows, to),
      derive('trail', add(ref('step'), related('Follows', 'hp'))),
      when(above(related('Follows', 'hp'), 9), emit('near', ref('trail'))),
    ),
}
type Kind = keyof typeof kinds
const kindNames = Object.keys(kinds) as Kind[]

/** Optional systems keep small games in the sample beside combined ones. */
const systems = {
  Recovery: matching('hp', 'regen'),
  Growth: matching('regen'),
  Alarm: matching('due'),
  Watch: matching('hp'),
  Total: matching('hp'),
  Storm: matching('hp'),
  Clock: matching('power'),
  Task: matching('hp'),
  Extra: matching('extra'),
  Fuel: matching('Tank'),
} as const
const rules: Record<keyof typeof systems, () => Parameters<typeof system>[2][]> = {
  Recovery: () => [
    when(event('rest'), increment('hp', ref('regen'))),
    when(event('hurt'), increment('hp', multiply(payload(), -1))),
  ],
  Growth: () => [
    when(every(seconds(0.75)), increment('regen', 0.25)),
    when(frequency(3), emit('pulse', ref('regen'))),
  ],
  Alarm: () => [
    when(event('arm'), set('due', add(gameTick(), 400_000))),
    when(deadline(ref('due')), emit('ring', gameTick())),
  ],
  Watch: () => [
    when(above(ref('hp'), 9), emit('strong', ref('hp'))),
    when(changed(ref('hp')), emit('changed', add(payload('after'), multiply(payload('before'), -1)))),
  ],
  Total: () => [
    when(event('rest'), increment(ref('Hub', 'total'), 1)),
    when(above(ref('Hub', 'total'), 6), emit('crowded', ref('Hub', 'total'))),
  ],
  Storm: () => [
    when(event('gust'), effect('gust', boost('hp', payload(), seconds(1)), stack(2), ownedBy('source'))),
    when(event('shield'), effect('shield', boost('hp', 1, seconds(1.5)), refresh(), ownedBy('target'))),
    when(event('calm'), cancel('hp', 'gust')),
  ],
  Clock: () => [when(at(seconds(1)), emit('dawn', ref('power')))],
  Task: () => [
    when(
      event('work'),
      recover(
        sequence(parallel(after(seconds(0.4), emit('early')), wait(seconds(0.8))), fail('tired')),
        onError('tired', increment('hp', 1), emit('late', ref('hp'))),
      ),
    ),
    when(event('trade'), atomic(increment('hp', -2), increment(ref('Hub', 'total'), 2))),
    when(
      event('risk'),
      recover(
        atomic(increment('hp', 3), ensure(above(9, ref('hp')), 'full')),
        onError('full', emit('full')),
      ),
    ),
    when(event('lucky'), chance(P(0.4), emit('luck', ref('hp')))),
  ],
  Extra: () => [
    when(every(seconds(0.6)), increment('extra', 1)),
    when(above(ref('extra'), 2), emit('extra', ref('extra'))),
  ],
  Fuel: () => [
    when(event('fill'), increment(ref('Tank', ['level']), payload())),
    when(event('drink'), increment(ref('Tank', ['level']), multiply(payload(), -1))),
    when(above(ref('Tank', ['ratio']), 0.8), emit('brim', ref('Tank', ['ratio']))),
  ],
}
const signals = [
  'rest',
  'hurt',
  'arm',
  'gust',
  'shield',
  'calm',
  'work',
  'trade',
  'risk',
  'lucky',
  'fill',
  'drink',
] as const

export function world(r: Random): Game {
  const ids: string[] = []
  const population = Array.from({ length: 2 + r.int(6) }, (_, i) => {
    const kind = i === 0 ? 'walker' : r.pick(kindNames)
    const id = 'E' + i
    const item = kinds[kind](id, r, ids[0] ?? id)
    ids.push(id)
    return item
  })
  const names = (Object.keys(systems) as (keyof typeof systems)[]).filter(() => r.chance(65))
  return game(
    Follows,
    Carries,
    Needs,
    entity('Hub', component('total', 0), component('base', 3)),
    population,
    names.map((name) => dynamic(system(name, systems[name], ...rules[name]()))),
    query('Strong', ['hp'], {
      where: above(ref('hp'), 6),
      orderBy: [{ value: ref('hp'), direction: 'desc' }],
    }),
    query('Rooted', ['hp']),
  )
}

const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 8)
/** Text may be reworded. Codes, locations and context are the contract. */
function problem(error: EngineIssue): unknown {
  const { message: _, ...rest } = error
  return JSON.parse(JSON.stringify(rest, (key, value) => (key === 'message' ? undefined : value)))
}

export type Options = {
  steps?: number
  /** Return after the first mismatching operation to inspect its full record. */
  until?: number
  /** Replace the live simulation by its own save before this operation. */
  restoreAt?: number
}
export function trace(seed: number, { steps = 30, until = steps, restoreAt = -1 }: Options = {}) {
  const r = generator(seed)
  const plan = compileGame(world(r))
  let observed: unknown[] = []
  const note = (kind: string) => (value: unknown) => {
    observed.push([kind, JSON.parse(JSON.stringify(value))])
  }
  const observers = {
    onEmit: note('emit'),
    onChange: note('change'),
    onEffect: note('effect'),
    onDecision: note('decision'),
    onError: (error: EngineIssue) => observed.push(['error', problem(error)]),
  }
  let sim = plan.create({ seed: seed + 1, ...observers })
  const handles: EntityHandle[] = []
  const records: Step[] = []
  const codes = new Map<string, number>()
  const violations: string[] = []
  const watch = (ids = sim.query('hp')) => {
    for (const id of ids)
      sim.subscribe(ref(id, 'hp'), (value, previous) => observed.push(['watch', id, previous, value]))
  }
  const read = (): unknown => ({
    snapshot: sim.snapshot(),
    graph: sim.graph,
    queries: [sim.query('hp'), sim.query('hp', 'regen'), sim.select('Strong'), sim.select('Rooted')],
    handles: handles.map((h) => sim.alive(h)),
    inspect: sim.inspect(),
  })
  let created = 0
  const fresh = () => 'N' + created++
  const living = () => sim.ir.entities.map((e) => e.id)
  const someone = () => r.pick(living())
  const having = (name: string) => {
    const list = sim.query(name)
    return list.length ? r.pick(list) : 'E0'
  }
  function structural(): StructuralChange[] {
    const make = (id: string) => kinds[r.pick(kindNames)](id, r, having('Body'))
    switch (r.int(14)) {
      case 0:
      case 1:
      case 2:
        return [spawn(make(fresh()))]
      case 3:
        return Array.from({ length: 1 + r.int(5) }, () => spawn(make(fresh())))
      case 4:
      case 5:
        return [despawn(someone())]
      case 6: {
        const id = someone()
        return [despawn(id), spawn(make(id))]
      }
      case 7:
        return [attach(someone(), component('extra', r.int(3)))]
      case 8:
        return [
          detach(sim.query('extra').length ? having('extra') : someone(), r.pick(['extra', 'regen'])),
        ]
      case 9:
        return [connect(having('Body'), relation(Follows, having('Body'), { slack: r.int(12) }))]
      case 10:
        return [connect(having('Body'), relation(r.chance(50) ? Carries : Needs, someone()))]
      case 11: {
        const linked = sim.ir.entities.filter((e) => e.relations?.length)
        if (!linked.length) return [spawn(make(fresh()))]
        const from = r.pick(linked)
        const link = r.pick(from.relations!)
        return link.id === 'Follows' && r.chance(50)
          ? [updateLink(from.id, link.id, link.to, { slack: r.int(9) })]
          : [disconnect(from.id, link.id, link.to)]
      }
      case 12: {
        // One failing part must discard every other part of the edit.
        const wrong: StructuralChange[] = [
          spawn(make(someone())),
          despawn('Nobody'),
          atRevision(9999),
          batch(message('hurt', 500)),
          batch(message('fill', 50)),
          attach(someone(), derive('loop', ref('loop'))),
        ]
        return [spawn(make(fresh())), r.pick(wrong), spawn(make(fresh()))]
      }
      default: {
        const id = fresh()
        return r.chance(50)
          ? [spawn(make(id)), batch(message('rest'), message('gust', 2))]
          : [spawn(make(id)), batch(message('fill', 50), message('drink', 49))]
      }
    }
  }
  watch()
  for (let step = 0; step < Math.min(steps, until); step++) {
    observed = []
    if (step === restoreAt) {
      const saved = JSON.parse(JSON.stringify(sim.snapshot()))
      sim.dispose()
      sim = restoreGame(saved, observers)
      watch()
    }
    let op: unknown, result: unknown
    const kind = r.int(20)
    if (kind < 9) {
      const parts = structural()
      const before = JSON.stringify(read())
      const report = sim.edit(...parts)
      op = ['edit', parts]
      result = report.ok ? report.value : problem(report.error)
      const code = report.ok ? 'ok' : report.error.code
      codes.set(code, (codes.get(code) ?? 0) + 1)
      if (!report.ok) {
        if (JSON.stringify(read()) !== before)
          violations.push(seed + ':' + step + ' changed after ' + code)
      } else {
        for (const id of report.value.spawned) handles.push(sim.handle(id))
        const numeric = sim.query('hp')
        watch(report.value.spawned.filter((id) => numeric.includes(id)))
        if (handles.length > 40) handles.splice(0, handles.length - 40)
      }
    } else if (kind < 15) {
      const name = r.pick(signals)
      const target = r.chance(35) ? someone() : undefined
      const value = 1 + r.int(4)
      op = ['send', name, value, target]
      const sent = sim.trySend(name, value, target)
      result = sent.ok ? sent.value : problem(sent.error)
    } else {
      const tick = sim.snapshot().tick + r.pick([1, 90_000, 250_000, 600_000, 1_100_000])
      op = ['advance', tick]
      const moved = sim.tryAdvanceToTick(tick)
      result = moved.ok ? moved.value : problem(moved.error)
    }
    records.push({ op, result, observed, state: read() })
  }
  const digests = records.map(hash)
  const population = sim.ir.entities.length
  sim.dispose()
  return { digests, records, codes, violations, population }
}
