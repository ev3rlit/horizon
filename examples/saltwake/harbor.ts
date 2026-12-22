import { selectTargets, type Result, type AbilitySystem } from 'everlight-engine/gameplay'
import { beacon, channels, distance, lanes, reefs, vector, type Lane, type Point } from './chart'
import {
  abilities,
  book,
  orders,
  plan,
  voyageSeed,
  Exposed,
  Ignite,
  Pierce,
  type Order,
  type Ship,
  type Tower,
} from './charter'
import { bellPrice, emplacements, hulls, stepSeconds, timetable, watches } from './fleets'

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
    state = run.processor(book)
  if (snapshot === undefined) state.seed = seed
  const light = api.actor('Beacon')
  // The first granted action in the beacon loadout is its tide bell.
  const bell = light.readGrants()[0]
  const actor = (id: number) => {
    const current = api.resolveSystem(id)
    if (!current) throw Error('Unregistered fleet member ' + id)
    return current
  }
  let arrivals = timetable(state.watch, state.seed)
  const terminal = () => state.phase === 'loss' || state.phase === 'victory'
  const view = (lane: Lane) => api.actor(lane).read('Flow')
  const towerAt = (spot: number) => state.towers.find((t) => t.spot === spot)
  const events: Pulse[] = []
  const health = (b: Ship) => actor(b.id).read('Health')
  const cooldown = () =>
    light.readTagCount('Cooldown.Bell')
      ? (light.snapshot().effects.find((e) => e.definition === 'Rest')?.remaining ?? 0)
      : 0
  function projections(source: Tower) {
    return state.towers.filter(
      (t) =>
        t.kind === 'lens' &&
        source.kind !== 'lens' &&
        distance(reefs[t.spot], reefs[source.spot]) <= actor(t.id).read('Reach'),
    )
  }
  function focus(t: Tower, lens: Tower) {
    take(actor(t.id).apply('Focus.T' + lens.tier, { source: actor(lens.id) }))
  }
  // Remove only contributions made by this lighthouse lens. A second
  // overlapping lens retains its handle, source and duration.
  function detach(lens: Tower) {
    for (const t of state.towers)
      if (t.kind !== 'lens')
        take(actor(t.id).removeEffects({ sourceId: lens.id, grantedTag: 'Lens.Active' }))
  }
  function configure(t: Tower) {
    const v = emplacements[t.kind],
      owner = actor(t.id)
    take(owner.setBase('Power', v.power[t.tier]))
    take(owner.setBase('Reach', v.range[t.tier]))
    if (t.kind === 'lens') {
      for (const gun of state.towers) if (projections(gun).includes(t)) focus(gun, t)
    }
  }
  function start() {
    if (state.phase !== 'plan') return false
    state.phase = 'sailing'
    state.departure = run.tick
    events.push({ kind: 'launch', p: beacon, value: state.watch + 1 })
    return true
  }
  function pause() {
    if (state.phase === 'sailing') state.phase = 'paused'
    else if (state.phase === 'paused') state.phase = 'sailing'
    else return false
    return true
  }
  function reason(o: Order, need: number): string | undefined {
    if (terminal()) return '이미 끝난 항해입니다'
    if (o.op === 'ring') {
      if (state.phase === 'plan') return '함대가 진입하면 종을 울릴 수 있어요'
      if (!state.fleet.some((b) => b.lane === o.lane)) return '이 물길에는 배가 없어요'
      if (light.read('Echo') < bellPrice) return '종소리 ' + bellPrice + '개가 필요해요'
      if (cooldown() > 0) return '종이 아직 울리고 있어요'
      return
    }
    const t = towerAt(o.spot)
    if (o.op === 'build') {
      if (t) return '이미 건물이 있어요'
    } else {
      if (!t || t.id !== o.id) return '이미 사라진 건물입니다'
      if (o.op === 'upgrade' && t.tier) return '최고 단계입니다'
      if (o.op === 'priority' && t.kind === 'lens') return '집광경은 포대를 지원합니다'
    }
    if (need > light.read('Silver')) return '은화 ' + (need - light.read('Silver')) + '개 부족'
  }
  function priceOf(o: Order) {
    if (o.op === 'ring') return bellPrice
    if (o.op === 'build') return emplacements[o.kind].cost
    const t = towerAt(o.spot)
    if (!t || t.id !== o.id) return 0
    const v = emplacements[t.kind]
    return o.op === 'upgrade'
      ? v.upgrade
      : o.op === 'sell'
        ? -Math.floor((v.cost + v.upgrade * t.tier) * 0.65)
        : 0
  }
  function quote(raw: Order) {
    const result = orders.safeParse(raw)
    if (!result.success) return { command: undefined, price: 0, reason: '명령 형식이 올바르지 않습니다' }
    const command = result.data
    const price = priceOf(command)
    return { command, price, reason: reason(command, price) }
  }
  function order(raw: Order) {
    const { command: o, price, reason } = quote(raw)
    if (!o || reason) return false
    if (o.op === 'ring') {
      take(light.tryActivate(bell, api.actor(o.lane)))
      for (const b of state.fleet)
        if (b.hull === 'whale' && b.lane === o.lane) {
          take(actor(b.id).apply(Exposed.id, { source: light }))
          events.push({ kind: 'crown', p: position(b), target: b.id })
        }
      state.bells++
      events.push({ kind: 'ring', lane: o.lane, p: channels[o.lane].at(channels[o.lane].length) })
      return true
    }
    const p = reefs[o.spot]
    if (o.op === 'build') {
      take(light.tryActivate(grant(light, 'Build.' + o.kind)))
      const tower = take(api.createSystem(['Defense']))
      const t: Tower = { id: tower.id, spot: o.spot, kind: o.kind, tier: 0, priority: 'near', tally: 0 }
      state.towers.push(t)
      if (t.kind !== 'lens') {
        take(tower.grant(t.kind === 'bolt' ? Pierce.id : Ignite.id))
        for (const lens of projections(t)) focus(t, lens)
      }
      configure(t)
    } else {
      const t = towerAt(o.spot)!
      if (o.op === 'priority') {
        t.priority = t.priority === 'near' ? 'strong' : 'near'
        return true
      }
      if (o.op === 'upgrade') {
        take(light.tryActivate(grant(light, 'Upgrade.' + t.kind)))
        if (t.kind === 'lens') detach(t)
        t.tier = 1
        configure(t)
      } else if (o.op === 'sell') {
        if (t.kind === 'lens') detach(t)
        state.towers = state.towers.filter((b) => b !== t)
        take(actor(t.id).dispose())
        take(light.setBase('Silver', light.read('Silver') - price))
      }
    }
    events.push({ kind: o.op, p, value: price })
    return true
  }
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
