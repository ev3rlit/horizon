import { rows as r } from 'everlight-engine/composition'
import {
  add,
  attribute,
  compose,
  constant,
  data,
  div,
  every,
  increment,
  invariant,
  length,
  lt,
  lte,
  mul,
  query,
  stage,
  state,
  sub,
} from '../index.js'
import { terms } from './context.js'
import type { Defense } from './model.js'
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
  set,
} = r
const sent = state('sent'),
  departure = state('departure'),
  tick = v('tick'),
  row = v('unit'),
  entries = data('entries')
const mod = (a: r.Value, b: r.Value) => op('mod', a, b)

export function formations(c: Defense) {
  const { wave } = terms(c),
    k = c.keys
  const lane = v('entry.lane'),
    swap = c.schedule?.swap
  let destination = lane
  if (swap) {
    const [a, b] = swap.pair
    const flip = all(
      lt(0, wave),
      lte(
        swap.threshold,
        mod(add(mul(v('seed'), swap.seedFactor), mul(wave, swap.waveFactor)), swap.modulus),
      ),
    )
    destination = choose(flip, choose(eq(lane, a), b, choose(eq(lane, b), a, lane)), lane)
  }
  const scales = c.schedule?.scales ?? [1]
  const gap = choose(eq(wave, 0), 1, get(data('scales'), mod(add(v('seed'), wave), scales.length)))
  return compose(
    constant(
      'entries',
      c.waves.map((w) => w.entries),
    ),
    constant('scales', scales),
    query(
      'arrivals',
      select(
        'sort',
        select(
          'map',
          get(entries, wave),
          'entry',
          fields({
            at: op('round', mul(v('entry.at'), gap)),
            lane: destination,
            [k.species]: v('entry.unit'),
          }),
        ),
        'arrival',
        v('arrival.at'),
      ),
    ),
  )
}

export function travel(c: Defense) {
  const { unit, progress, position, pulse, path, units, speed } = terms(c),
    k = c.keys
  const elapsed = div(sub(tick, departure), c.interval)
  const arrival = v('arrival')
  const spawn = stage(
    'before',
    'Arrivals',
    bind('schedule', view('arrivals')),
    each(
      select('filter', v('schedule'), 'entry', lte(v('entry.at'), elapsed)),
      'arrival',
      when(eq(arrival, get(v('schedule'), sent)), [
        increment('sent'),
        r.capture('owner', 'spawn', c.attributes.unit),
        invoke('base', v('owner'), 'Health', unit(arrival, 'hp')),
        invoke('base', v('owner'), c.attributes.armor, unit(arrival, 'armor')),
        r.insert(
          k.units,
          fields({
            id: v('owner'),
            d: 0,
            lane: v('arrival.lane'),
            [k.species]: get(arrival, k.species),
          }),
        ),
        when(unit(arrival, 'onSpawn'), [
          pulse(unit(arrival, 'onSpawn'), op('pointAt', path(v('arrival.lane')), 0), {
            lane: v('arrival.lane'),
          }),
        ]),
      ]),
    ),
  )
  const rate = choose(all(lt(v('rate'), 0), unit(row, 'stopOnReverse')), 0, v('rate'))
  const move = stage(
    'before',
    'Movement',
    each(
      units,
      'unit',
      bind('rate', speed(v('unit.lane'))),
      bind('previous', progress(row)),
      r.patch(k.units, row, {
        d: op('max', 0, add(v('unit.d'), mul(mul(rate, unit(row, 'speed')), c.interval / 1e6))),
      }),
      when(all(lt(v('previous'), c.combat.warning), lte(c.combat.warning, progress(row))), [
        pulse(c.events?.warning ?? 'warning', position(row), { target: v('unit.id') }),
      ]),
    ),
  )
  return compose(
    query('position', position(v('input'))),
    query('progress', progress(v('input'))),
    query('flow', speed(v('input'))),
    query('health', attribute(v('input.id'), 'Health')),
    spawn,
    move,
  )
}

export function settlement(c: Defense, id: string) {
  const { unit, units, position, pay, pulse } = terms(c)
  const { currency, energy, capacity } = c.economy
  const bonus = c.rewards.everyKills
  return stage(
    'after',
    id,
    each(
      select('filter', units, 'candidate', lte(attribute(v('candidate.id'), 'Health'), 0)),
      'unit',
      invoke('retire', v('unit.id')),
      r.remove(c.keys.units, row),
      increment('kills'),
      pay(currency, unit(row, 'bounty')),
      ...(bonus ? [every(state('kills'), bonus, pay(energy, 1, capacity))] : []),
      pulse(c.events?.defeat ?? 'defeat', position(row), {
        value: unit(row, 'bounty'),
        target: v('unit.id'),
      }),
    ),
  )
}

export function outcomes(c: Defense) {
  const { unit, units, phase, position, progress, stat, pay, pulse, wave, towers, tier } = terms(c)
  const { currency, energy, capacity } = c.economy
  const base = data('base')
  const breach = stage(
    'after',
    'Breach',
    each(
      units,
      'unit',
      when(lte(1, progress(row)), [
        invoke('retire', v('unit.id')),
        r.remove(c.keys.units, row),
        bind('loss', op('min', stat('Health'), unit(row, 'leak'))),
        invoke('base', c.base.id, 'Health', sub(stat('Health'), v('loss'))),
        pulse(c.events?.breach ?? 'breach', position(row), { value: v('loss') }),
        when(v('loss'), [set('lastBreach', get(row, c.keys.species))]),
        increment('escaped'),
      ]),
    ),
  )
  const last = eq(wave, sub(length(entries), 1))
  const complete = all(not(length(units)), eq(sent, length(view('arrivals'))))
  const finish = stage(
    'after',
    'Outcome',
    when(
      not(stat('Health')),
      [set('phase', 'loss'), pulse('loss', base)],
      [
        when(complete, [
          when(
            last,
            [set('phase', 'victory'), pulse('victory', base)],
            [
              increment(c.keys.wave),
              set('sent', 0),
              set('phase', 'plan'),
              pay(currency, c.rewards.waveFunds),
              pay(energy, c.rewards.waveEnergy, capacity),
              pulse(c.events?.reward ?? 'reward', base, { value: c.rewards.waveFunds }),
            ],
          ),
        ]),
      ],
    ),
  )
  const permanent = (table: r.Value) =>
    select(
      'some',
      table,
      'row',
      select('some', data('permanent'), 'name', eq(v('row.id'), op('actorId', v('name')))),
    )
  return compose(
    breach,
    finish,
    invariant(
      'clock',
      all(
        eq(state('seed'), v('seed')),
        eq(mod(tick, c.interval), 0),
        eq(mod(departure, c.interval), 0),
        lte(departure, tick),
      ),
    ),
    invariant(
      'ownership',
      all(
        eq(op('ownerCount'), add(add(length(units), length(towers)), length(data('permanent')))),
        not(any(permanent(units), permanent(towers))),
      ),
    ),
    invariant(
      'live',
      all(
        not(
          select(
            'some',
            units,
            'unit',
            any(lte(1, progress(row)), lte(attribute(v('unit.id'), 'Health'), 0)),
          ),
        ),
        not(
          select(
            'some',
            towers,
            'tower',
            lt(attribute(v('tower.id'), 'Reach'), tier(v('tower'), 'range')),
          ),
        ),
      ),
    ),
    invariant(
      'outcome',
      all(
        any(not(eq(phase, 'victory')), all(last, complete)),
        lte(sent, length(view('arrivals'))),
        not(all(eq(phase, 'plan'), any(sent, length(units)))),
        eq(eq(phase, 'loss'), eq(stat('Health'), 0)),
      ),
    ),
  )
}
