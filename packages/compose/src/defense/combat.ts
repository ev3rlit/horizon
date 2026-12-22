import { rows as r } from 'everlight-engine/composition'
import { add, attribute, compose, concat, length, lt, query, stage, sub } from '../index.js'
import { terms } from './context.js'
import type { Defense } from './model.js'

const { read: v, op, fields, get, choose, eq, not, all, select, letIn, bind, each, when, invoke } = r
const vector = (p: r.Value) => letIn('point', p, op('array', v('point.x'), 0, v('point.y')))
export function targeting(c: Defense) {
  const { unit, tower, site, units, position, progress, passive } = terms(c)
  const input = v('input'),
    row = v('unit')
  const bodies = select(
    'map',
    units,
    'unit',
    fields({
      row,
      actor: v('unit.id'),
      side: 'invader',
      center: vector(position(row)),
      radius: unit(row, 'radius'),
      priority: choose(
        eq(v('input.priority'), 'near'),
        progress(row),
        attribute(v('unit.id'), 'Health'),
      ),
    }),
  )
  const enemies = { side: 'defender', relation: 'enemy', alive: 'Health' }
  const first = get(
    op(
      'targets',
      v('bodies'),
      fields({
        ...enemies,
        origin: vector(site(input)),
        radius: attribute(v('input.id'), 'Reach'),
        order: 'priority',
        limit: 1,
      }),
    ),
    0,
  )
  const splash = tower(input, 'splash')
  const group = op(
    'targets',
    v('bodies'),
    fields({ ...enemies, origin: vector(position(v('first'))), radius: splash, order: 'nearest' }),
  )
  const empty = op('array')
  return query(
    'targets',
    choose(
      passive(input),
      empty,
      letIn(
        'bodies',
        bodies,
        letIn('first', first, choose(v('first'), choose(splash, group, op('array', v('first'))), empty)),
      ),
    ),
  )
}
// Project every target and damage scalar before executing the first cast.
// A previous kill skips the hit but never cancels a reserved attacker's reload.
export function simultaneousFire(c: Defense) {
  const { towers, tower, position, site, pulse, passive } = terms(c)
  const ready = select(
    'filter',
    towers,
    'tower',
    all(not(passive(v('tower'))), not(attribute(v('tower.id'), 'Busy'))),
  )
  const damage = op(
    'max',
    c.combat.minDamage,
    sub(attribute(v('gun.id'), 'Power'), attribute(v('unit.id'), c.attributes.armor)),
  )
  const shots = select(
    'map',
    ready,
    'gun',
    fields({
      tower: v('gun'),
      hits: select('map', r.view('targets', v('gun')), 'unit', fields({ unit: v('unit'), damage })),
    }),
  )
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
    bind('health', attribute(victim, 'Health')),
    when(v('health'), [
      invoke('activate', id, attack, victim, cast),
      r.patch('towers', gun, {
        tally: add(v('shot.tower.tally'), sub(v('health'), attribute(victim, 'Health'))),
      }),
    ]),
  )
  const primary = get(v('shot.hits'), 0, 'unit')
  return compose(
    query('shots', shots),
    stage(
      'after',
      'Volley',
      each(
        r.view('shots'),
        'shot',
        when(lt(0, length(v('shot.hits'))), [
          bind('previous', v('shot.tower.tally')),
          invoke('apply', id, concat('Reload.', v('shot.tower.kind'), '.T', v('shot.tower.tier')), null),
          resolve,
          pulse(v('shot.tower.kind'), position(primary), {
            from: site(gun),
            value: sub(v('shot.tower.tally'), v('previous')),
            target: get(primary, 'id'),
            source: id,
          }),
        ]),
      ),
    ),
  )
}
