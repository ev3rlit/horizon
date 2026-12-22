import * as c from '@everlight/compose'
import {
  beacon,
  channels,
  hulls,
  reefs,
  emplacements,
  watches,
  lanes,
  interval,
  stepSeconds,
} from './content'

const { read: v, get, op, eq, all, any, not, choose, when, each, bind, set, invoke, fields, view } = c
const { add, sub, mul, div, mod, lt, lte, length, attribute: stat, state, data } = c
type Value = c.Value

export const fleet = state('fleet'),
  towers = state('towers'),
  phase = state('phase'),
  watch = state('watch')
export const hull = (ship: Value, key: string) => get(data('units'), get(ship, 'hull'), key)
export const tower = (row: Value, key: string) => get(data('towers'), get(row, 'kind'), key)
export const tier = (row: Value, key: string) => get(tower(row, key), get(row, 'tier'))
export const passive = (row: Value) => not(tower(row, 'attack'))
export const site = (row: Value) => get(data('sites'), get(row, 'spot'))
export const path = (lane: Value) => get(data('routes'), lane)
const route = (ship: Value) => path(get(ship, 'lane'))
export const position = (ship: Value) => op('pointAt', route(ship), get(ship, 'd'))
const progress = (ship: Value) => div(get(ship, 'd'), get(route(ship), 'length'))
export const lamp = (key: string) => stat('Beacon', key)
export const silver = (amount: Value) => c.credit('Beacon', 'Silver', amount)
const echo = c.credit('Beacon', 'Echo', 1, 6)
export const pulse = (kind: Value, p: Value, extra: Record<string, Value> = {}) =>
  c.emit('Pulse', fields({ kind, p, ...extra }))

const tick = v('tick'),
  seed = v('seed'),
  sent = state('sent'),
  departure = state('departure')
const unit = v('unit'),
  arrival = v('arrival'),
  input = v('input')
const flow = (lane: Value) => stat(lane, 'Flow')
const scales = [0.9, 1, 1.1]
const flip = all(lt(0, watch), lte(3, mod(add(mul(seed, 11), mul(watch, 7)), 5)))
const lane = v('entry.lane')
const reversed = choose(eq(lane, 'north'), 'south', choose(eq(lane, 'south'), 'north', lane))
const gap = choose(eq(watch, 0), 1, get(data('scales'), mod(add(seed, watch), scales.length)))
const schedule = c.project(get(data('entries'), watch), 'entry', {
  at: op('round', mul(v('entry.at'), gap)),
  lane: choose(flip, reversed, lane),
  hull: v('entry.unit'),
})
export const chart = c.compose(
  c.constants({
    base: beacon,
    routes: channels,
    units: hulls,
    sites: reefs,
    towers: emplacements,
    permanent: ['Beacon', ...lanes],
  }),
  c.stage('initialize', 'Seed', set('seed', seed)),
)
const arrivals = c.stage(
  'before',
  'Arrivals',
  ...c.due(
    view('arrivals'),
    {
      cursor: 'sent',
      now: div(sub(tick, departure), interval),
      as: 'arrival',
    },
    c.capture('owner', 'spawn', 'Hull'),
    invoke('base', v('owner'), 'Health', hull(arrival, 'hp')),
    invoke('base', v('owner'), 'Plate', hull(arrival, 'armor')),
    c.insert(
      'fleet',
      fields({ id: v('owner'), d: 0, lane: v('arrival.lane'), hull: get(arrival, 'hull') }),
    ),
    when(hull(arrival, 'onSpawn'), [
      pulse(hull(arrival, 'onSpawn'), op('pointAt', path(v('arrival.lane')), 0), {
        lane: v('arrival.lane'),
      }),
    ]),
  ),
)
const rate = choose(all(lt(v('rate'), 0), hull(unit, 'stopOnReverse')), 0, v('rate'))
const distance = mul(mul(rate, hull(unit, 'speed')), stepSeconds)
const movement = c.stage(
  'before',
  'Movement',
  each(
    fleet,
    'unit',
    bind('rate', flow(v('unit.lane'))),
    bind('previous', progress(unit)),
    c.patch('fleet', unit, { d: op('max', 0, add(v('unit.d'), distance)) }),
    when(c.crosses(v('previous'), progress(unit), 0.82), [
      pulse('brace', position(unit), { target: v('unit.id') }),
    ]),
  ),
)

// Capture every target and damage before resolving the first shot.
const vector = (p: Value) => c.letIn('point', p, op('array', v('point.x'), 0, v('point.y')))
const bodies = c.project(fleet, 'unit', {
  row: unit,
  actor: v('unit.id'),
  side: 'invader',
  center: vector(position(unit)),
  radius: hull(unit, 'radius'),
  priority: choose(eq(v('input.priority'), 'near'), progress(unit), stat(v('unit.id'), 'Health')),
})
const enemies = { side: 'defender', relation: 'enemy', alive: 'Health' }
const aim = (origin: Value, radius: Value, order: string, limits: Record<string, Value> = {}) =>
  op('targets', v('bodies'), fields({ ...enemies, origin: vector(origin), radius, order, ...limits }))
const first = get(aim(site(input), stat(v('input.id'), 'Reach'), 'priority', { limit: 1 }), 0)
const splash = tower(input, 'splash'),
  empty = op('array')
const hits = choose(splash, aim(position(v('first')), splash, 'nearest'), op('array', v('first')))
const targets = choose(
  passive(input),
  empty,
  c.letIn('bodies', bodies, c.letIn('first', first, choose(v('first'), hits, empty))),
)
const ready = c.where(towers, 'tower', all(not(passive(v('tower'))), not(stat(v('tower.id'), 'Busy'))))
const damage = op('max', 1, sub(stat(v('gun.id'), 'Power'), stat(v('unit.id'), 'Plate')))
const shots = c.project(ready, 'gun', {
  tower: v('gun'),
  hits: c.project(view('targets', v('gun')), 'unit', { unit, damage }),
})
const gun = v('shot.tower'),
  id = v('shot.tower.id'),
  victim = v('hit.unit.id'),
  attack = tower(gun, 'attack')
const cast = fields({
  setByCaller: fields({ 'Impact.Change': sub(0, v('hit.damage')) }),
  combat: fields({
    sourceObject: attack,
    origin: vector(site(gun)),
    hit: fields({ targetId: victim, point: vector(position(v('hit.unit'))) }),
  }),
})
const resolve = each(
  v('shot.hits'),
  'hit',
  bind('health', stat(victim, 'Health')),
  when(v('health'), [
    invoke('activate', id, attack, victim, cast),
    c.patch('towers', gun, {
      tally: add(v('shot.tower.tally'), sub(v('health'), stat(victim, 'Health'))),
    }),
  ]),
)
const primary = get(v('shot.hits'), 0, 'unit')
const reload = c.concat('Reload.', v('shot.tower.kind'), '.T', v('shot.tower.tier'))
const volley = c.batch(
  'after',
  'Volley',
  'shots',
  shots,
  'shot',
  when(lt(0, length(v('shot.hits'))), [
    bind('previous', v('shot.tower.tally')),
    invoke('apply', id, reload, null),
    resolve,
    pulse(v('shot.tower.kind'), position(primary), {
      from: site(gun),
      value: sub(v('shot.tower.tally'), v('previous')),
      target: get(primary, 'id'),
      source: id,
    }),
  ]),
)

const retire = [invoke('retire', v('unit.id')), c.remove('fleet', unit)]
const sunk = c.where(fleet, 'candidate', lte(stat(v('candidate.id'), 'Health'), 0))
const settle = (id: string) =>
  c.stage(
    'after',
    id,
    each(
      sunk,
      'unit',
      ...retire,
      c.increment('kills'),
      silver(hull(unit, 'bounty')),
      c.every(state('kills'), 5, echo),
      pulse('sink', position(unit), { value: hull(unit, 'bounty'), target: v('unit.id') }),
    ),
  )
const breach = c.stage(
  'after',
  'Breach',
  each(
    fleet,
    'unit',
    when(lte(1, progress(unit)), [
      ...retire,
      bind('loss', op('min', lamp('Health'), hull(unit, 'leak'))),
      invoke('base', 'Beacon', 'Health', sub(lamp('Health'), v('loss'))),
      pulse('arrival', position(unit), { value: v('loss') }),
      when(v('loss'), [set('lastBreach', get(unit, 'hull'))]),
      c.increment('escaped'),
    ]),
  ),
)
const last = eq(watch, sub(length(data('entries')), 1))
const complete = all(not(length(fleet)), eq(sent, length(view('arrivals'))))
const finish = (outcome: 'victory' | 'loss') => [set('phase', outcome), pulse(outcome, data('base'))]
const reward = 18
const nextWatch = [
  c.increment('watch'),
  set('sent', 0),
  set('phase', 'plan'),
  silver(reward),
  echo,
  pulse('harvest', data('base'), { value: reward }),
]
const outcome = c.stage(
  'after',
  'Outcome',
  when(not(lamp('Health')), finish('loss'), [
    when(complete, [when(last, finish('victory'), nextWatch)]),
  ]),
)
const permanent = (table: Value) =>
  c.some(table, 'row', c.some(data('permanent'), 'name', eq(v('row.id'), op('actorId', v('name')))))
const living = not(
  c.some(fleet, 'unit', any(lte(1, progress(unit)), lte(stat(v('unit.id'), 'Health'), 0))),
)
const ranges = not(c.some(towers, 'tower', lt(stat(v('tower.id'), 'Reach'), tier(v('tower'), 'range'))))
const manifest = c.checks({
  clock: all(
    eq(state('seed'), seed),
    eq(mod(tick, interval), 0),
    eq(mod(departure, interval), 0),
    lte(departure, tick),
  ),
  ownership: all(
    eq(op('ownerCount'), add(add(length(fleet), length(towers)), length(data('permanent')))),
    not(any(permanent(fleet), permanent(towers))),
  ),
  live: all(living, ranges),
  outcome: all(
    any(not(eq(phase, 'victory')), all(last, complete)),
    lte(sent, length(view('arrivals'))),
    not(all(eq(phase, 'plan'), any(sent, length(fleet)))),
    eq(eq(phase, 'loss'), eq(lamp('Health'), 0)),
  ),
})
export const voyage = c.compose(
  c.constants({ entries: watches.map((w) => w.entries), scales }),
  c.queries({
    arrivals: c.sorted(schedule, 'arrival', v('arrival.at')),
    position: position(input),
    progress: progress(input),
    flow: flow(input),
    health: stat(v('input.id'), 'Health'),
    targets,
  }),
  arrivals,
  movement,
  settle('OngoingDeaths'),
  volley,
  settle('VolleyDeaths'),
  breach,
  outcome,
  manifest,
)
