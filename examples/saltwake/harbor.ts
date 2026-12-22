import { selectTargets, type Result, type AbilitySystem } from 'everlight-engine/gameplay'
import { beacon, channels, lanes, reefs, vector, type Lane, type Point } from './chart'
import {
  abilities,
  book,
  orders,
  plan,
  voyageSeed,
  Ignite,
  Pierce,
  type Order,
  type Ship,
  type Tower,
} from './charter'
import { emplacements, hulls, stepSeconds, timetable, watches } from './fleets'

export type Pulse = {
  kind:
    | 'ring'
    | 'arrival'
    | 'loss'
    | 'victory'
    | 'fire'
    | 'bolt'
    | 'sink'
    | 'build'
    | 'upgrade'
    | 'sell'
    | 'launch'
    | 'harvest'
    | 'crown'
    | 'alarm'
    | 'brace'
  p: Point
  lane?: Lane
  from?: Point
  value?: number
  target?: number
  source?: number
}
export type { Order }
const stepTicks = Math.round(stepSeconds * 1_000_000)
export type Offer = { price: number; range: number; power: number; reason?: string }
function take<T>(r: Result<T>) {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) throw Error(JSON.stringify(r))
  return r.value
}
function grant(a: AbilitySystem, definition: string) {
  const g = a.readGrants({ definition })[0]
  if (!g) throw Error('Missing grant ' + definition)
  return g
}
export const position = (b: Ship) => channels[b.lane].at(b.d)
export const progress = (b: Ship) => b.d / channels[b.lane].length
export function harbor(snapshot?: unknown, seed = 73, compiled = plan) {
  const run =
    snapshot === undefined
      ? compiled.create({ seed: voyageSeed.parse(seed) })
      : compiled.restore(snapshot)
  const api = run.processor(abilities),
    session = run.processor(book),
    state = session.state
  const light = api.actor('Beacon')
  const actor = (id: number) => {
    const current = api.resolveSystem(id)
    if (!current) throw Error('Unregistered fleet member ' + id)
    return current
  }
  let arrivals = timetable(state.watch, state.seed)
  const terminal = () => session.read('terminal') as boolean
  const view = (lane: Lane) => api.actor(lane).read('Flow')
  const towerAt = (spot: number) => session.read('towerAt', spot) as Tower | undefined
  const events = session.events as Pulse[]
  const health = (b: Ship) => actor(b.id).read('Health')
  const cooldown = () => session.read('cooldown') as number
  const projections = (source: Tower) => session.read('projections', source) as Tower[]
  const start = () => session.command('start')
  const pause = () => session.command('pause')
  function quote(raw: Order) {
    const result = orders.safeParse(raw)
    if (!result.success) return { command: undefined, price: 0, reason: '명령 형식이 올바르지 않습니다' }
    const command = result.data
    return {
      command,
      price: session.read('price', command) as number,
      reason: (session.read('reason', command) as string | null) ?? undefined,
    }
  }
  const order = (raw: Order) => session.command('order', raw)
  const ring = (lane: Lane) => order({ op: 'ring', lane })
  const ships = () =>
    state.fleet.map((b) => ({
      actor: actor(b.id),
      side: 'sea',
      center: vector(position(b)),
      radius: hulls[b.hull].radius,
      ship: b,
    }))
  function targets(t: Tower, bodies = ships()) {
    if (t.kind === 'lens') return []
    const row = bodies.map((b) => ({
      ...b,
      priority: t.priority === 'near' ? progress(b.ship) : health(b.ship),
    }))
    const first = selectTargets(api, row, {
      origin: vector(reefs[t.spot]),
      radius: actor(t.id).read('Reach'),
      side: 'shore',
      relation: 'enemy',
      order: 'priority',
      limit: 1,
      alive: 'Health',
    })[0]
    if (!first) return []
    if (t.kind === 'bolt') return [first.body.ship]
    return selectTargets(api, bodies, {
      origin: first.body.center,
      radius: 70,
      side: 'shore',
      relation: 'enemy',
      order: 'nearest',
      alive: 'Health',
    }).map((h) => h.body.ship)
  }
  function volley() {
    const ready = state.towers.filter((t) => t.kind !== 'lens' && !actor(t.id).read('Busy'))
    if (!ready.length || !state.fleet.length) return
    const bodies = ships()
    // Reserve every target against the same formation. Both guns spend the
    // reload even when the first harpoon is lethal. Settle each wreck once.
    const orders = ready.map((t) => ({ t, hits: targets(t, bodies) })).filter((r) => r.hits.length)
    const shots = orders.map(({ t, hits }) => ({
      t,
      targets: hits.map((b) => ({
        b,
        damage: Math.max(1, actor(t.id).read('Power') - actor(b.id).read('Plate')),
      })),
    }))
    for (const { t, targets: group } of shots) {
      const source = actor(t.id),
        origin = reefs[t.spot],
        spell = t.kind === 'bolt' ? Pierce.id : Ignite.id
      const handle = grant(source, spell)
      take(source.apply('Reload.' + t.kind + '.T' + t.tier))
      let total = 0
      for (const { b, damage } of group) {
        const target = actor(b.id),
          before = health(b)
        if (!before) continue
        take(
          source.tryActivate(handle, target, {
            setByCaller: { 'Impact.Change': -damage },
            combat: {
              sourceObject: spell,
              origin: vector(origin),
              hit: { targetId: b.id, point: vector(position(b)) },
            },
          }),
        )
        total += before - health(b)
      }
      t.tally += total
      events.push({
        kind: t.kind === 'bolt' ? 'bolt' : 'fire',
        p: position(group[0].b),
        from: origin,
        value: total,
        target: group[0].b.id,
        source: t.id,
      })
    }
  }
  function reap() {
    state.fleet = state.fleet.filter((b) => {
      if (health(b) > 0) return true
      take(actor(b.id).dispose())
      state.kills++
      const reward = hulls[b.hull].bounty
      take(light.setBase('Silver', light.read('Silver') + reward))
      if (state.kills % 5 === 0) take(light.setBase('Echo', Math.min(6, light.read('Echo') + 1)))
      events.push({ kind: 'sink', p: position(b), value: reward, target: b.id })
      return false
    })
  }
  function tick() {
    if (state.phase !== 'sailing') return
    const elapsed = (run.tick - state.departure) / stepTicks
    while (arrivals[state.sent] && elapsed >= arrivals[state.sent].at) {
      const { hull, lane } = arrivals[state.sent++],
        config = hulls[hull]
      const owner = take(api.createSystem(['Hull']))
      take(owner.setBase('Health', config.hp))
      take(owner.setBase('Plate', config.armor))
      state.fleet.push({ id: owner.id, d: 0, lane, hull })
      if (hull === 'whale') events.push({ kind: 'alarm', p: channels[lane].at(0), lane })
    }
    const flow = { north: view('north'), south: view('south') }
    for (const b of state.fleet) {
      const dir = flow[b.lane]
      const last = progress(b)
      b.d = Math.max(
        0,
        b.d + (dir < 0 && b.hull === 'whale' ? 0 : dir) * hulls[b.hull].speed * stepSeconds,
      )
      if (last < 0.82 && progress(b) >= 0.82)
        events.push({ kind: 'brace', p: position(b), target: b.id })
    }
    run.advanceToTick(run.tick + stepTicks)
    // Scheduled burns resolve before direct attacks. A ship destroyed on the
    // last defence line cannot also breach the lighthouse.
    reap()
    volley()
    reap()
    state.fleet = state.fleet.filter((b) => {
      if (progress(b) < 1) return true
      take(actor(b.id).dispose())
      const loss = Math.min(light.read('Health'), hulls[b.hull].leak)
      take(light.setBase('Health', light.read('Health') - loss))
      events.push({ kind: 'arrival', p: position(b), value: loss })
      if (loss) state.lastBreach = b.hull
      state.escaped++
      return false
    })
    if (!light.read('Health')) {
      state.phase = 'loss'
      events.push({ kind: 'loss', p: beacon })
    } else if (!state.fleet.length && state.sent === arrivals.length) {
      if (state.watch === watches.length - 1) {
        state.phase = 'victory'
        events.push({ kind: 'victory', p: beacon })
      } else {
        state.watch++
        arrivals = timetable(state.watch, state.seed)
        state.sent = 0
        state.phase = 'plan'
        take(light.setBase('Silver', light.read('Silver') + 18))
        take(light.setBase('Echo', Math.min(6, light.read('Echo') + 1)))
        events.push({ kind: 'harvest', p: beacon, value: 18 })
      }
    }
  }
  try {
    const permanent = new Set([light.id, ...lanes.map((lane) => api.actor(lane).id)])
    if (
      state.seed !== run.initialSeed ||
      run.tick % stepTicks !== 0 ||
      state.departure % stepTicks !== 0 ||
      api.resources().owners !== state.fleet.length + state.towers.length + permanent.size ||
      [...state.fleet, ...state.towers].some((member) => permanent.has(member.id)) ||
      (state.phase === 'victory' &&
        (state.watch !== watches.length - 1 || state.fleet.length || state.sent !== arrivals.length)) ||
      state.sent > arrivals.length ||
      state.departure > run.tick ||
      state.fleet.some((b) => progress(b) >= 1 || health(b) <= 0) ||
      state.towers.some((t) => actor(t.id).read('Reach') < emplacements[t.kind].range[t.tier]) ||
      (state.phase === 'plan' && (state.sent || state.fleet.length)) ||
      (state.phase === 'loss') !== (light.read('Health') === 0)
    )
      throw Error('Invalid harbor manifest')
  } catch (error) {
    run.dispose()
    throw error
  }
  return {
    state,
    compiled,
    run,
    api,
    light,
    actor,
    cooldown,
    health,
    events,
    start,
    tick,
    view,
    order,
    ring,
    quote,
    pause,
    targets,
    towerAt,
    terminal,
    projections,
    get arrivals() {
      return arrivals
    },
  }
}
export type Harbor = ReturnType<typeof harbor>
