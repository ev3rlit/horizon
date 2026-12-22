import { rows as r } from 'everlight-engine/composition'
import { volley } from './artillery'
import { stepSeconds } from './fleets'
import {
  add,
  attr,
  channel,
  credit,
  div,
  fleet,
  hull,
  lamp,
  length,
  lt,
  lte,
  mul,
  phase,
  point,
  progressOf,
  pulse,
  spec,
  sub,
  towers,
} from './expressions'

const {
  read: v,
  op,
  get,
  eq,
  not,
  all,
  any,
  choose,
  select,
  fields,
  view,
  when,
  bind,
  each,
  invoke,
  stage,
  set,
  patch,
  remove,
} = r
const watch = v('state.watch'),
  seed = v('state.seed'),
  sent = v('state.sent'),
  departure = v('state.departure'),
  tick = v('tick')
const beacon = v('data.beacon'),
  entries = v('data.entries'),
  ship = v('ship')
const stepTicks = Math.round(stepSeconds * 1_000_000)
const last = eq(watch, sub(length(entries), 1))
const mod = (a: r.Value, b: r.Value) => op('mod', a, b)
const boostEcho = invoke('base', 'Beacon', 'Echo', op('min', 6, add(lamp('Echo'), 1)))

// The seed is bounded to six digits, so the integer product stays exact.
const flip = all(lt(0, watch), lte(3, mod(add(mul(seed, 11), mul(watch, 7)), 5)))
const gap = choose(eq(watch, 0), 1, get(v('data.gaps'), mod(add(seed, watch), 3)))
const arrivals = select(
  'sort',
  select(
    'map',
    get(entries, watch),
    'entry',
    fields({
      at: op('round', mul(v('entry.at'), gap)),
      lane: choose(flip, choose(eq(v('entry.lane'), 'north'), 'south', 'north'), v('entry.lane')),
      hull: v('entry.hull'),
    }),
  ),
  'arrival',
  v('arrival.at'),
)
const current = (lane: r.Value) => attr(lane, 'Flow')
const speed = choose(all(lt(v('flow'), 0), eq(v('ship.hull'), 'whale')), 0, v('flow'))
const moved = op(
  'max',
  0,
  add(v('ship.d'), mul(mul(speed, hull(ship, 'speed')), div(stepTicks, 1_000_000))),
)
const crossing = progressOf(ship)
const elapsed = div(sub(tick, departure), stepTicks)
const launch = stage(
  'Arrivals',
  bind('schedule', view('arrivals')),
  each(
    select('filter', v('schedule'), 'entry', lte(v('entry.at'), elapsed)),
    'arrival',
    when(eq(v('arrival'), get(v('schedule'), sent)), [
      set('sent', add(sent, 1)),
      r.capture('owner', 'spawn', 'Hull'),
      invoke('base', v('owner'), 'Health', hull(v('arrival'), 'hp')),
      invoke('base', v('owner'), 'Plate', hull(v('arrival'), 'armor')),
      r.insert(
        'fleet',
        fields({ id: v('owner'), d: 0, lane: v('arrival.lane'), hull: v('arrival.hull') }),
      ),
      when(eq(v('arrival.hull'), 'whale'), [
        pulse('alarm', op('pointAt', channel(v('arrival.lane')), 0), { lane: v('arrival.lane') }),
      ]),
    ]),
  ),
)
const sailing = stage(
  'Movement',
  each(
    fleet,
    'ship',
    bind('flow', current(v('ship.lane'))),
    bind('previous', crossing),
    patch('fleet', ship, { d: moved }),
    when(all(lt(v('previous'), 0.82), lte(0.82, crossing)), [
      pulse('brace', point(ship), { target: v('ship.id') }),
    ]),
  ),
)

const wrecks = select('filter', fleet, 'candidate', lte(attr(v('candidate.id'), 'Health'), 0))
const retire = [invoke('retire', v('ship.id')), remove('fleet', ship)]
const reap = (name: string) =>
  stage(
    name,
    each(
      wrecks,
      'ship',
      ...retire,
      set('kills', add(v('state.kills'), 1)),
      credit('Silver', hull(ship, 'bounty')),
      when(eq(mod(v('state.kills'), 5), 0), [boostEcho]),
      pulse('sink', point(ship), { value: hull(ship, 'bounty'), target: v('ship.id') }),
    ),
  )
const breach = stage(
  'Breach',
  each(
    fleet,
    'ship',
    when(lte(1, crossing), [
      ...retire,
      bind('loss', op('min', lamp('Health'), hull(ship, 'leak'))),
      invoke('base', 'Beacon', 'Health', sub(lamp('Health'), v('loss'))),
      pulse('arrival', point(ship), { value: v('loss') }),
      when(v('loss'), [set('lastBreach', v('ship.hull'))]),
      set('escaped', add(v('state.escaped'), 1)),
    ]),
  ),
)
const complete = all(not(length(fleet)), eq(sent, length(view('arrivals'))))
const finish = stage(
  'Outcome',
  when(
    not(lamp('Health')),
    [set('phase', 'loss'), pulse('loss', beacon)],
    [
      when(complete, [
        when(
          last,
          [set('phase', 'victory'), pulse('victory', beacon)],
          [
            set('watch', add(watch, 1)),
            set('sent', 0),
            set('phase', 'plan'),
            credit('Silver', 18),
            boostEcho,
            pulse('harvest', beacon, { value: 18 }),
          ],
        ),
      ]),
    ],
  ),
)
export const clock = {
  interval: stepTicks,
  active: eq(phase, 'sailing'),
  before: [launch, sailing],
  after: [reap('BurnDeaths'), volley, reap('VolleyDeaths'), breach, finish],
}
export const voyageViews = {
  position: point(v('input')),
  progress: progressOf(v('input')),
  arrivals,
  flow: current(v('input')),
  health: attr(v('input.id'), 'Health'),
}
const permanent = (table: r.Value) =>
  select(
    'some',
    table,
    'row',
    select('some', v('data.permanent'), 'name', eq(v('row.id'), op('actorId', v('name')))),
  )
export const manifest = all(
  eq(seed, v('seed')),
  eq(mod(tick, stepTicks), 0),
  eq(mod(departure, stepTicks), 0),
  eq(op('ownerCount'), add(add(length(fleet), length(towers)), length(v('data.permanent')))),
  not(any(permanent(fleet), permanent(towers))),
  any(not(eq(phase, 'victory')), all(last, complete)),
  lte(sent, length(view('arrivals'))),
  lte(departure, tick),
  not(select('some', fleet, 'ship', any(lte(1, crossing), lte(attr(v('ship.id'), 'Health'), 0)))),
  not(select('some', towers, 'tower', lt(attr(v('tower.id'), 'Reach'), spec(v('tower'), 'range')))),
  not(all(eq(phase, 'plan'), any(sent, length(fleet)))),
  eq(eq(phase, 'loss'), eq(lamp('Health'), 0)),
)
