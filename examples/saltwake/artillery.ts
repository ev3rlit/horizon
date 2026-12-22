import { rows as r } from 'everlight-engine/composition'
import {
  add,
  attr,
  concat,
  fleet,
  hull,
  length,
  lt,
  point,
  progressOf,
  pulse,
  spell,
  spot,
  sub,
  towers,
  vectorOf,
} from './expressions'

const {
  read: v,
  op,
  view,
  fields,
  get,
  choose,
  eq,
  not,
  all,
  select,
  letIn,
  bind,
  each,
  when,
  invoke,
} = r
const tower = v('input'),
  ship = v('ship')
const bodies = select(
  'map',
  fleet,
  'ship',
  fields({
    row: ship,
    actor: v('ship.id'),
    side: 'sea',
    center: vectorOf(point(ship)),
    radius: hull(ship, 'radius'),
    priority: choose(eq(v('input.priority'), 'near'), progressOf(ship), attr(v('ship.id'), 'Health')),
  }),
)
const enemies = { side: 'shore', relation: 'enemy', alive: 'Health' }
const first = get(
  op(
    'targets',
    v('bodies'),
    fields({
      ...enemies,
      origin: vectorOf(spot(tower)),
      radius: attr(v('input.id'), 'Reach'),
      order: 'priority',
      limit: 1,
    }),
  ),
  0,
)
const blast = op(
  'targets',
  v('bodies'),
  fields({
    ...enemies,
    origin: vectorOf(point(v('first'))),
    radius: 70,
    order: 'nearest',
  }),
)
const targets = choose(
  eq(v('input.kind'), 'lens'),
  op('array'),
  letIn(
    'bodies',
    bodies,
    letIn(
      'first',
      first,
      choose(
        v('first'),
        choose(eq(v('input.kind'), 'bolt'), op('array', v('first')), blast),
        op('array'),
      ),
    ),
  ),
)
const ready = select(
  'filter',
  towers,
  'tower',
  all(not(eq(v('tower.kind'), 'lens')), not(attr(v('tower.id'), 'Busy'))),
)

// Project all hit lists and numeric damage before any armor is removed.
// Row identity is retained for settlement, while damage is a captured scalar.
const damage = op('max', 1, sub(attr(v('gun.id'), 'Power'), attr(v('ship.id'), 'Plate')))
const shots = select(
  'map',
  ready,
  'gun',
  fields({
    tower: v('gun'),
    hits: select('map', view('targets', v('gun')), 'ship', fields({ ship, damage })),
  }),
)
export const artilleryViews = { targets, shots }
const gun = v('shot.tower'),
  id = v('shot.tower.id'),
  victim = v('hit.ship.id')
const cast = fields({
  setByCaller: fields({ 'Impact.Change': sub(0, v('hit.damage')) }),
  combat: fields({
    sourceObject: spell(gun),
    origin: vectorOf(spot(gun)),
    hit: fields({ targetId: victim, point: vectorOf(point(v('hit.ship'))) }),
  }),
})
const resolve = each(
  v('shot.hits'),
  'hit',
  bind('health', attr(victim, 'Health')),
  when(v('health'), [
    invoke('activate', id, spell(gun), victim, cast),
    r.patch('towers', gun, {
      tally: add(v('shot.tower.tally'), sub(v('health'), attr(victim, 'Health'))),
    }),
  ]),
)
const primary = get(v('shot.hits'), 0, 'ship')
export const volley = r.stage(
  'Volley',
  each(
    view('shots'),
    'shot',
    when(lt(0, length(v('shot.hits'))), [
      bind('previous', v('shot.tower.tally')),
      invoke('apply', id, concat('Reload.', v('shot.tower.kind'), '.T', v('shot.tower.tier')), null),
      resolve,
      pulse(v('shot.tower.kind'), point(primary), {
        from: spot(gun),
        value: sub(v('shot.tower.tally'), v('previous')),
        target: get(primary, 'id'),
        source: id,
      }),
    ]),
  ),
)
