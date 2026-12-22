import { rows as r } from 'everlight-engine/composition'
import {
  add,
  attribute,
  cases,
  command,
  compose,
  concat,
  data,
  increment,
  lte,
  mul,
  query,
  sub,
} from '../index.js'
import type { Defense } from './model.js'
import { terms } from './context.js'
const {
  read: v,
  get,
  op,
  view,
  select,
  eq,
  not,
  all,
  any,
  choose,
  when,
  each,
  bind,
  patch,
  invoke,
  letIn,
} = r
const input = v('input'),
  action = v('input.op'),
  lane = v('input.lane'),
  spot = v('input.spot')
const build = eq(action, 'build'),
  upgrade = eq(action, 'upgrade'),
  priority = eq(action, 'priority')
const t = v('tower'),
  source = v('source'),
  gun = v('gun'),
  existing = view('towerAt', spot)
const trade = choose(build, concat('Build.', v('input.kind')), concat('Upgrade.', v('tower.kind')))
const valid = all(t, eq(v('tower.id'), v('input.id'))),
  parsed = op('parseOrder', input)
const charged = (plan: r.Value, key: string) =>
  letIn('cost', get(plan, 'payment', 'base', key), choose(v('cost'), v('cost'), 0))
const denied = (code: string) =>
  select('some', v('check.failures'), 'failure', eq(v('failure.code'), code))

export function quotes(c: Defense) {
  const { stat, units, towers, phase, passive, tower } = terms(c)
  const { currency, energy, refund } = c.economy,
    actor = c.base.id,
    labels = c.labels
  const cast = eq(action, c.keys.cast),
    purchase = op('activation', actor, trade, null),
    ability = op('activation', actor, 0, lane)
  const invested = add(tower(t, 'cost'), mul(tower(t, 'upgrade'), v('tower.tier')))
  const price = letIn(
    'tower',
    existing,
    cases(
      0,
      [cast, charged(ability, energy)],
      [any(build, all(upgrade, valid)), charged(purchase, currency)],
      [all(eq(action, 'sell'), valid), sub(0, op('floor', mul(invested, refund)))],
    ),
  )
  const castError = letIn(
    'check',
    ability,
    cases(
      null,
      [
        denied('InsufficientResource'),
        concat(labels.energy[0], charged(v('check'), energy), labels.energy[1]),
      ],
      [denied('Cooldown'), labels.locked],
      [not(v('check.allowed')), labels.blocked],
    ),
  )
  const routeReason = cases(
    castError,
    [eq(phase, 'plan'), labels.waiting],
    [not(select('some', units, 'unit', eq(v('unit.lane'), lane))), labels.empty],
  )
  const buyError = letIn(
    'check',
    purchase,
    cases(
      null,
      [
        denied('InsufficientResource'),
        concat(labels.funds[0], sub(charged(v('check'), currency), stat(currency)), labels.funds[1]),
      ],
      [not(v('check.allowed')), labels.denied],
    ),
  )
  const siteReason = letIn(
    'tower',
    existing,
    cases(
      null,
      [all(build, t), labels.occupied],
      [all(not(build), not(valid)), labels.missing],
      [all(upgrade, v('tower.tier')), labels.maxed],
      [all(priority, passive(t)), labels.passive],
      [any(build, upgrade), buyError],
    ),
  )
  return compose(
    query('price', price),
    query('terminal', any(eq(phase, 'loss'), eq(phase, 'victory'))),
    query('reason', cases(siteReason, [view('terminal'), labels.terminal], [cast, routeReason])),
    query(
      'quote',
      letIn(
        'command',
        parsed,
        choose(
          v('command'),
          r.fields({
            command: v('command'),
            price: view('price', v('command')),
            reason: view('reason', v('command')),
          }),
          r.fields({ command: v('command'), price: 0, reason: labels.invalid }),
        ),
      ),
    ),
    query('towerAt', select('find', towers, 'row', eq(v('row.spot'), input))),
    query(
      'cooldown',
      letIn('lock', get(op('cooldown', actor, 0), 0), choose(v('lock'), v('lock.remaining'), 0)),
    ),
  )
}
export function construction(c: Defense) {
  const { pay, site, towers, tier, passive, tower, pulse } = terms(c)
  const overlaps = (a: r.Value, b: r.Value) =>
    lte(
      op('hypot', sub(get(site(a), 'x'), get(site(b), 'x')), sub(get(site(a), 'y'), get(site(b), 'y'))),
      attribute(get(a, 'id'), 'Reach'),
    )
  const apply = (target: r.Value, from: r.Value) =>
    invoke(
      'apply',
      get(target, 'id'),
      concat(get(tower(from, 'aura'), 'effect'), '.T', get(from, 'tier')),
      get(from, 'id'),
    )
  const detach = when(passive(t), [
    each(
      towers,
      'gun',
      when(not(passive(gun)), [invoke('retract', v('gun.id'), v('tower.id'), c.attributes.auraTag)]),
    ),
  ])
  const configure = r.stage(
    'Configure',
    invoke('base', v('tower.id'), 'Power', tier(t, 'power')),
    invoke('base', v('tower.id'), 'Reach', tier(t, 'range')),
    when(passive(t), [
      each(towers, 'gun', when(all(not(passive(gun)), overlaps(t, gun)), [apply(gun, t)])),
    ]),
  )
  const create = r.stage(
    'Build',
    invoke('activate', c.base.id, concat('Build.', v('input.kind')), null, null),
    r.capture('owner', 'spawn', 'Defense'),
    bind(
      'tower',
      r.fields({ id: v('owner'), spot, kind: v('input.kind'), tier: 0, priority: 'near', tally: 0 }),
    ),
    r.insert('towers', t),
    when(not(passive(t)), [
      invoke('grant', v('tower.id'), tower(t, 'attack')),
      each(view('projections', t), 'source', apply(t, source)),
    ]),
    configure,
  )
  const change = r.stage(
    'Change',
    bind('tower', existing),
    when(
      priority,
      [patch('towers', t, { priority: choose(eq(v('tower.priority'), 'near'), 'strong', 'near') })],
      [
        when(
          upgrade,
          [
            invoke('activate', c.base.id, trade, null, null),
            detach,
            patch('towers', t, { tier: 1 }),
            configure,
          ],
          [
            detach,
            r.remove('towers', t),
            invoke('retire', v('tower.id')),
            pay(c.economy.currency, sub(0, v('price'))),
          ],
        ),
      ],
    ),
  )
  return {
    projections: query(
      'projections',
      select(
        'filter',
        towers,
        'source',
        all(passive(source), not(passive(input)), overlaps(source, input)),
      ),
    ),
    effects: [
      bind('price', view('price', input)),
      when(build, [create], [change]),
      when(not(priority), [pulse(action, get(data('sites'), spot), { value: v('price') })]),
    ],
  }
}
export function routeCast(c: Defense) {
  const { units, unit, position, pulse, path } = terms(c)
  const effect = unit(v('unit'), 'onCast')
  return r.stage(
    'Cast',
    invoke('activate', c.base.id, 0, lane, null),
    each(
      select(
        'filter',
        units,
        'candidate',
        all(unit(v('candidate'), 'onCast'), eq(v('candidate.lane'), lane)),
      ),
      'unit',
      invoke('apply', v('unit.id'), get(effect, 'effect'), c.base.id),
      pulse(get(effect, 'event'), position(v('unit')), { target: v('unit.id') }),
    ),
    increment(c.keys.uses),
    r.emit(
      'Pulse',
      r.fields({ kind: c.keys.cast, lane, p: op('pointAt', path(lane), get(path(lane), 'length')) }),
    ),
  )
}
export function orders(c: Defense) {
  const { phase, pulse, wave } = terms(c),
    active = c.keys.running
  const { projections, effects } = construction(c)
  return compose(
    quotes(c),
    projections,
    command(
      'start',
      eq(phase, 'plan'),
      r.set('phase', active),
      r.set('departure', v('tick')),
      pulse(c.events?.start ?? 'start', data('base'), { value: add(wave, 1) }),
    ),
    command(
      'pause',
      any(eq(phase, active), eq(phase, 'paused')),
      r.set('phase', choose(eq(phase, active), 'paused', active)),
    ),
    command(
      'order',
      all(parsed, not(view('reason', input))),
      when(eq(action, c.keys.cast), [routeCast(c)], effects),
    ),
  )
}
