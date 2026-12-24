import { z } from 'zod'
import { rows } from 'everlight-engine/composition'
import * as c from '@everlight/compose'
import { beacon, channels, hulls, reefs, emplacements, watches, lanes, buildings, interval, stepSeconds,
  horizon, returnSeconds, pointAt, Lantern, Hull, Current, Defense, rules, type Lane, type Point } from './content'
export { rules, Ring, Return } from './content'

const { read: v, get, op, eq, all, any, not, choose, when, view, each, bind, invoke, letIn, fields } = c
const { cases, add, sub, mul, div, mod, lt, lte, length, concat, data, set, patch, stage, xz } = c
type V = c.Value
const count = z.int().nonnegative(), id = z.int().positive(), seedSchema = id.max(999999)
const species = z.enum(Object.keys(hulls) as Hull[])
const ship = z.strictObject({ id, lane: z.enum(lanes), d: z.number().nonnegative(), hull: species })
const post = z.strictObject({ id, spot: count.max(reefs.length - 1), kind: z.enum(buildings),
  tier: z.literal([0, 1]), priority: z.enum(['near', 'strong']), tally: count })
export const orderSchema = z.discriminatedUnion('op', [
  ship.pick({ lane: true }).extend({ op: z.literal('ring') }),
  post.pick({ spot: true, kind: true }).extend({ op: z.literal('build') }),
  post.pick({ spot: true, id: true }).extend({ op: z.enum(['priority', 'upgrade', 'sell']) }),
])
export type Order = z.infer<typeof orderSchema>
export type Ship = z.infer<typeof ship>
export type Tower = z.infer<typeof post>
const schema = z.strictObject({
  seed: seedSchema, phase: z.enum(['plan', 'sailing', 'paused', 'victory', 'loss']),
  watch: count.max(watches.length - 1), departure: count, sent: count,
  fleet: z.array(ship).max(256), towers: z.array(post).max(reefs.length),
  kills: count, escaped: count, bells: count, lastBreach: species.nullable(),
}).refine(s => new Set(s.towers.map(t => t.spot)).size === s.towers.length &&
  new Set([...s.fleet, ...s.towers].map(t => t.id)).size === s.fleet.length + s.towers.length)
const { fleet, towers, phase, watch, sent, departure, kills } = c.refs(schema, 'state')
const t = v('tower'), tower = c.refs(post, 'tower'), unit = v('unit'), shipRow = c.refs(ship, 'unit')
const input = v('input'), tick = v('tick'), seed = v('seed'), sailing = eq(phase, 'sailing')
const hull = (row: V, key: string) => get(data('units'), get(row, 'hull'), key)
const site = (row: V) => get(data('sites'), get(row, 'spot'))
const spec = (row: V, key: string) => get(data('towers'), get(row, 'kind'), key)
const tier = (key: string) => get(spec(t, key), tower.tier)
const passive = (row: V) => not(spec(row, 'attack'))
const path = (lane: V) => get(data('routes'), lane)
const route = (row: V) => path(get(row, 'lane'))
const position = (row: V) => op('pointAt', route(row), get(row, 'd'))
const progress = (row: V) => div(get(row, 'd'), get(route(row), 'length'))
const lamp = Lantern.at('Beacon'), echo = Lantern.credit('Beacon', 'Echo', 1, 6)
const silver = (amount: V) => Lantern.credit('Beacon', 'Silver', amount)
const pulse = (kind: V, p: V, extra: Record<string, V> = {}) => c.emit('Pulse', fields({ kind, p, ...extra }))

// Inspect and execute the same grants. A sale returns 65% of the investment.
const action = v('input.op'), lane = v('input.lane'), spot = v('input.spot'), existing = view('towerAt', spot)
const build = eq(action, 'build'), upgrade = eq(action, 'upgrade'), priority = eq(action, 'priority')
const ring = eq(action, 'ring'), valid = all(t, eq(tower.id, v('input.id')))
const purchase = concat('Build.', v('input.kind'))
const trade = choose(build, purchase, concat('Upgrade.', tower.kind))
const buy = c.activation('Beacon', trade), bell = c.activation('Beacon', 0, lane)
const invested = add(spec(t, 'cost'), mul(spec(t, 'upgrade'), tower.tier))
const price = letIn('tower', existing, cases(0,
  [ring, bell.price('Echo')], [any(build, all(upgrade, valid)), buy.price('Silver')],
  [all(eq(action, 'sell'), valid), sub(0, op('floor', mul(invested, 0.65)))]))
const castError = bell.denial('종을 울릴 수 없어요', {
  InsufficientResource: cost => concat('종소리 ', cost('Echo'), '개가 필요해요'),
  Cooldown: '종이 아직 울리고 있어요',
})
const routeReason = cases(castError, [eq(phase, 'plan'), '함대가 진입하면 종을 울릴 수 있어요'],
  [not(c.some(fleet, 'unit', eq(shipRow.lane, lane))), '이 물길에는 배가 없어요'])
const buyError = buy.denial('구매할 수 없어요', {
  InsufficientResource: cost => concat('은화 ', sub(cost('Silver'), lamp.Silver), '개 부족'),
})
const siteReason = letIn('tower', existing, cases(null,
  [all(build, t), '이미 건물이 있어요'], [all(not(build), not(valid)), '이미 사라진 건물입니다'],
  [all(upgrade, tower.tier), '최고 단계입니다'], [all(priority, passive(t)), '집광경은 포대를 지원합니다'],
  [any(build, upgrade), buyError]))

const focus = c.effectRelation({
  sources: towers, targets: towers, as: 'peer', source: passive, target: row => not(passive(row)),
  matches: (a, b) => {
    const delta = (axis: string) => sub(get(site(a), axis), get(site(b), axis))
    return lte(op('hypot', delta('x'), delta('y')), Defense.at(get(a, 'id')).Reach)
  },
  effect: row => concat(get(spec(row, 'aura'), 'effect'), '.T', get(row, 'tier')), tag: 'Lens.Active',
})
const configure = c.block('Configure',
  ...Defense.write(tower.id, { Power: tier('power'), Reach: tier('range') }), focus.attach(t))
const create = c.block('Build', c.activation('Beacon', purchase).cast(), ...Defense.spawn('owner'),
  bind('tower', fields({ id: v('owner'), spot, kind: v('input.kind'), tier: 0, priority: 'near', tally: 0 })),
  c.insert('towers', t), when(not(passive(t)), [invoke('grant', tower.id, spec(t, 'attack')), focus.receive(t)]),
  configure)
const toggle = patch('towers', t, { priority: choose(eq(tower.priority, 'near'), 'strong', 'near') })
const improve = [buy.cast(), focus.detach(t), patch('towers', t, { tier: 1 }), configure]
const sell = [focus.detach(t), c.remove('towers', t), invoke('retire', tower.id), silver(sub(0, v('price')))]
const change = c.block('Change', bind('tower', existing), when(priority, [toggle], [when(upgrade, improve, sell)]))
const construct = [bind('price', view('price', input)), when(build, [create], [change]),
  when(not(priority), [pulse(action, get(data('sites'), spot), { value: v('price') })])]
const effect = hull(unit, 'onCast')
const affected = c.where(fleet, 'unit', all(effect, eq(shipRow.lane, lane)))
const cast = c.block('Cast', bell.cast(), each(affected, 'unit',
  invoke('apply', shipRow.id, get(effect, 'effect'), 'Beacon'),
  pulse(get(effect, 'event'), position(unit), { target: shipRow.id })), c.increment('bells'),
  c.emit('Pulse', fields({ kind: 'ring', lane, p: op('pointAt', path(lane), get(path(lane), 'length')) })))
const orders = c.decision('order', {
  parsed: op('parseOrder', input), invalid: '명령 형식이 올바르지 않습니다', price,
  reason: cases(siteReason, [view('terminal'), '이미 끝난 항해입니다'], [ring, routeReason]),
}, when(ring, [cast], construct))

// Seeded arrivals and movement before the GAS sample.
const scales = [0.9, 1, 1.1], entry = v('entry.lane'), arrival = v('arrival')
const flip = all(lt(0, watch), lte(3, mod(add(mul(seed, 11), mul(watch, 7)), 5)))
const reversed = cases(entry, [eq(entry, 'north'), 'south'], [eq(entry, 'south'), 'north'])
const gap = choose(eq(watch, 0), 1, get(data('scales'), mod(add(seed, watch), scales.length)))
const schedule = c.project(get(data('entries'), watch), 'entry', {
  at: op('round', mul(v('entry.at'), gap)), lane: choose(flip, reversed, entry), hull: v('entry.unit'),
})
const arrivals = stage('before', 'Arrivals', ...c.due(view('arrivals'),
  { cursor: 'sent', now: div(sub(tick, departure), interval), as: 'arrival' },
  ...Hull.spawn('owner', { Health: hull(arrival, 'hp'), Plate: hull(arrival, 'armor') }),
  c.insert('fleet', fields({ id: v('owner'), d: 0, lane: v('arrival.lane'), hull: v('arrival.hull') })),
  when(hull(arrival, 'onSpawn'), [pulse(hull(arrival, 'onSpawn'),
    op('pointAt', path(v('arrival.lane')), 0), { lane: v('arrival.lane') })])))
const rate = choose(all(lt(v('rate'), 0), hull(unit, 'stopOnReverse')), 0, v('rate'))
const distance = mul(mul(rate, hull(unit, 'speed')), stepSeconds)
const movement = stage('before', 'Movement', each(fleet, 'unit',
  bind('rate', Current.at(shipRow.lane).Flow), bind('previous', progress(unit)),
  patch('fleet', unit, { d: op('max', 0, add(shipRow.d, distance)) }),
  when(c.crosses(v('previous'), progress(unit), 0.82), [pulse('brace', position(unit), { target: shipRow.id })])))

// Lock the whole volley before applying any damage, armor changes or burning.
const bodies = c.selection(fleet, 'unit', {
  actor: shipRow.id, side: 'invader', center: xz(position(unit)), radius: hull(unit, 'radius'),
  priority: choose(eq(v('input.priority'), 'near'), progress(unit), Hull.at(shipRow.id).Health),
}, { side: 'defender', relation: 'enemy', alive: 'Health' })
const empty = op('array'), first = v('first'), splash = spec(input, 'splash')
const targets = choose(passive(input), empty, bodies.using('bodies', select => {
  const aim = select({ origin: xz(site(input)), radius: Defense.at(v('input.id')).Reach,
    order: 'priority', limit: 1 })
  const area = select({ origin: xz(position(first)), radius: splash, order: 'nearest' })
  return letIn('first', get(aim, 0), choose(first, choose(splash, area, op('array', first)), empty))
}))
const ready = c.where(towers, 'tower', all(not(passive(t)), not(Defense.at(tower.id).Busy)))
const damage = op('max', 1, sub(Defense.at(v('gun.id')).Power, Hull.at(shipRow.id).Plate))
const shots = c.project(ready, 'gun', {
  tower: v('gun'), hits: c.project(view('targets', v('gun')), 'unit', { unit, damage }),
})
const gun = v('shot.tower'), source = c.refs(post, 'shot.tower'), victim = v('hit.unit.id')
const attack = spec(gun, 'attack'), health = Hull.at(victim).Health
const impact = fields({
  setByCaller: fields({ 'Impact.Change': sub(0, v('hit.damage')) }),
  combat: fields({ sourceObject: attack, origin: xz(site(gun)),
    hit: fields({ targetId: victim, point: xz(position(v('hit.unit'))) }) }),
})
const resolve = each(v('shot.hits'), 'hit', bind('health', health), when(v('health'), [
  c.activation(source.id, attack, victim).cast(impact),
  patch('towers', gun, { tally: add(source.tally, sub(v('health'), health)) }),
]))
const primary = get(v('shot.hits'), 0, 'unit'), reload = concat('Reload.', source.kind, '.T', source.tier)
const volley = c.batch('after', 'Volley', 'shots', shots, 'shot', when(lt(0, length(v('shot.hits'))), [
  bind('previous', source.tally), invoke('apply', source.id, reload, null), resolve,
  pulse(source.kind, position(primary), { from: site(gun), value: sub(source.tally, v('previous')),
    target: get(primary, 'id'), source: source.id }),
]))

// A ship is settled once, before any surviving ship can reach the beacon.
const retire = [invoke('retire', shipRow.id), c.remove('fleet', unit)]
const dead = lte(Hull.at(shipRow.id).Health, 0), bounty = hull(unit, 'bounty')
const settle = (name: string) => stage('after', name, each(c.where(fleet, 'unit', dead), 'unit',
  ...retire, c.increment('kills'), silver(bounty), c.every(kills, 5, echo),
  pulse('sink', position(unit), { value: bounty, target: shipRow.id })))
const escaped = lte(1, progress(unit))
const breach = stage('after', 'Breach', each(fleet, 'unit', when(escaped, [
  ...retire, bind('loss', op('min', lamp.Health, hull(unit, 'leak'))),
  ...Lantern.write('Beacon', { Health: sub(lamp.Health, v('loss')) }),
  pulse('arrival', position(unit), { value: v('loss') }),
  when(v('loss'), [set('lastBreach', shipRow.hull)]), c.increment('escaped'),
])))
const last = eq(watch, sub(length(data('entries')), 1)), total = length(view('arrivals'))
const complete = all(not(length(fleet)), eq(sent, total))
const finish = (result: 'victory' | 'loss') => [set('phase', result), pulse(result, data('base'))]
const reward = 18
const nextWatch = [c.increment('watch'), set('sent', 0), set('phase', 'plan'),
  silver(reward), echo, pulse('harvest', data('base'), { value: reward })]
const outcome = stage('after', 'Outcome', when(not(lamp.Health), finish('loss'), [
  when(complete, [when(last, finish('victory'), nextWatch)]),
]))
export const module = c.compose(
  c.constants({ base: beacon, routes: channels, units: hulls, sites: reefs, towers: emplacements,
    permanent: ['Beacon', ...lanes], entries: watches.map(w => w.entries), scales }),
  stage('initialize', 'Seed', set('seed', seed)),
  c.queries({
    terminal: any(eq(phase, 'loss'), eq(phase, 'victory')), cooldown: bell.cooldown,
    towerAt: c.first(towers, 'tower', eq(tower.spot, input)), projections: focus.incoming(input),
    arrivals: c.sorted(schedule, 'arrival', v('arrival.at')), position: position(input), progress: progress(input),
    flow: Current.at(input).Flow, health: Hull.at(v('input.id')).Health, targets,
  }),
  c.command('start', eq(phase, 'plan'), set('phase', 'sailing'), set('departure', tick),
    pulse('launch', data('base'), { value: add(watch, 1) })),
  c.command('pause', any(sailing, eq(phase, 'paused')), set('phase', choose(sailing, 'paused', 'sailing'))),
  orders, arrivals, movement, settle('OngoingDeaths'), volley, settle('VolleyDeaths'), breach, outcome,
  c.checks({
    clock: all(eq(c.state('seed'), seed), eq(mod(tick, interval), 0),
      eq(mod(departure, interval), 0), lte(departure, tick)),
    ownership: c.ownership(data('permanent'), fleet, towers),
    live: all(not(c.some(fleet, 'unit', any(escaped, dead))),
      not(c.some(towers, 'tower', lt(Defense.at(tower.id).Reach, tier('range'))))),
    outcome: all(any(not(eq(phase, 'victory')), all(last, complete)), lte(sent, total),
      not(all(eq(phase, 'plan'), any(sent, length(fleet)))), eq(eq(phase, 'loss'), eq(lamp.Health, 0))),
  }),
)

// Only validation and path interpolation need game-supplied query ports.
const world = c.scenario({
  id: 'Harbor', version: 1, schema, content: rules, module, clock: { interval, active: sailing },
  initial: { phase: 'plan', seed: 73, watch: 0, departure: 0, sent: 0, kills: 0, escaped: 0,
    bells: 0, lastBreach: null, fleet: [], towers: [] },
  ports: {
    pointAt: rows.port('query', {}, 2, () => pointAt),
    parseOrder: rows.port('query', {}, 1, () => (raw: unknown) => orderSchema.safeParse(raw).data),
  },
})
export const { abilities, book, options, program, compile: compileHarbor, derive, plan } = world
export const upgradeSave = c.upgradeProgram(book.id, program, [
  [68671, 2967248721, 3849537109], // f9e4aa14
  [71078, 1533771172, 3261519136], // c91ea6e5 through 722a6014
], 'phase')

export type Pulse = {
  kind: string; p: Point; lane?: Lane; from?: Point; value?: number; target?: number; source?: number
}
type Formation = { at: number; lane: Lane; hull: Hull }
type LaneThreat = { lane: Lane; enemies: number; totalHp: number; averageHp: number; strongestHp: number }
// Project the settled arrival view for both the pilot and the HUD. This
// read-only plan is independent of the serialized simulation program.
const a = c.aggregation
const threat = a.compileQuery({
  data: { units: hulls },
  value: a.pipe(
    a.read('input'),
    a.project({ lane: a.field('lane'), hp: a.lookup(data('units'), a.field('hull'), 'hp') }),
    a.groupBy({ lane: a.field('lane') }, {
      enemies: a.count(), totalHp: a.sum(a.field('hp')),
      averageHp: a.avg(a.field('hp')), strongestHp: a.max(a.field('hp')),
    }),
    a.sortBy(a.desc('totalHp'), a.asc('lane')),
  ),
})
export const threatByLane = (arrivals: readonly Formation[]) => threat.read(arrivals) as LaneThreat[]
type Quote = { command?: Order; price: number; reason: string | null }
const { reader, sender } = c
export function harbor(snapshot?: unknown, seed = 73, compiled = plan) {
  const h = world.open(upgradeSave(snapshot), snapshot === undefined ? seedSchema.parse(seed) : seed, compiled)
  const light = h.api.actor('Beacon')
  const actions = c.bindings(h.session, {
    order: sender<Order>('order'), start: sender('start'), pause: sender('pause'),
    terminal: reader<boolean>('terminal'), view: reader<number, Lane>('flow'), cooldown: reader<number>('cooldown'),
    towerAt: reader<Tower | undefined, number>('towerAt'), health: reader<number, Ship>('health'),
    projections: reader<Tower[], Tower>('projections'), targets: reader<Ship[], Tower>('targets'),
    position: reader<Point, Ship>('position'), progress: reader<number, Ship>('progress'),
  })
  const ring = (lane: Lane) => actions.order({ op: 'ring', lane })
  return {
    ...h, ...actions, light, ring, base: light, cast: ring, events: h.session.events as Pulse[],
    get units() { return h.state.fleet },
    get arrivals() { return h.session.read('arrivals') as Formation[] },
    get threats(): LaneThreat[] { return threatByLane(this.arrivals) },
    quote(raw: Order) {
      const { command, price, reason } = h.session.read('quote', raw) as Quote
      return { command, price, reason: reason ?? undefined }
    },
  }
}
export type Harbor = ReturnType<typeof harbor>
export type Projection = {
  price: number; range: number; power: number; reason?: string; targets: number[]
  landfalls?: { from: Point; to: Point }[]; threats?: number; echo?: number; prevented?: number
}
export function preview(h: Harbor, raw: Order, steps = horizon * returnSeconds): Projection {
  if (!Number.isSafeInteger(steps) || steps < 0) throw Error('Invalid forecast horizon')
  const { command: o, price, reason } = h.quote(raw)
  const facts: Projection = { price, range: 0, power: 0, reason, targets: [] }
  if (!o) return facts
  if (reason && (o.op === 'ring' ||
    (o.op === 'build' ? !!h.towerAt(o.spot) : o.id !== h.towerAt(o.spot)?.id))) return facts
  const save = h.run.snapshot()
  const fork = () => harbor(save, h.state.seed, h.compiled)
  const resume = (b: Harbor) => { if (b.state.phase === 'paused') b.pause() }
  return c.forecast(fork, steps, resume, (copy, compare) => {
    // Only the disposable inspection branch can borrow missing silver.
    if (reason && price > copy.light.read('Silver')) copy.light.setBase('Silver', price)
    if (o.op !== 'sell' && !copy.order(o)) return facts
    if (o.op === 'ring') {
      const rival = compare()
      facts.landfalls = c.paired(h.state.fleet.filter(b => b.lane === o.lane), copy.state.fleet,
        (a, b) => ({ from: h.position(a), to: copy.position(b) }))
      facts.threats = copy.state.fleet.length
      facts.echo = copy.light.read('Echo')
      facts.prevented = copy.light.read('Health') - rival.light.read('Health')
    } else {
      const tower = copy.towerAt(o.spot)!
      const self = copy.actor(tower.id)
      facts.range = self.read('Reach')
      facts.power = self.read('Power')
      if (o.op !== 'sell') facts.targets = tower.kind === 'lens'
        ? copy.state.towers.filter(t => copy.projections(t).includes(tower)).map(t => t.id)
        : copy.targets(tower).map(b => b.id)
    }
    return facts
  })
}
