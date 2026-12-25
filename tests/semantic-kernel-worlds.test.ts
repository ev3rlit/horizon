import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  above,
  atLeast,
  atRevision,
  batch,
  below,
  component,
  connect,
  count,
  derive,
  despawn,
  emit,
  ensure,
  entity,
  event,
  every,
  game,
  guard,
  increment,
  message,
  multiply,
  payload,
  ref,
  relation,
  relationType,
  restoreGame,
  sampleAt,
  seconds,
  sequence,
  set,
  spawn,
  when,
  type Result,
  type Simulation,
} from '../packages/engine/src/composition'
import {
  behavior,
  compileBehavior,
  compileNavigation,
  consider,
  navigate,
  navigation,
  passage,
  perform,
  selector,
} from '../packages/engine/src/ai'
import { compileDomain, command, domain } from '../packages/engine/src/domains'
import { axis, lattice, point, scalarField, space } from '../packages/engine/src/field'
import { box, compileModel, model, translate } from '../packages/engine/src/modeling'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const uses = relationType('Occupies', ['timber'], ['width'], {
  outgoing: { max: 1 },
  onTargetDelete: 'detach',
})
const valley = domain(
  game(
    uses,
    entity(
      'Bank',
      component('timber', 3),
      component('flood', 0),
      derive('bridges', count(uses)),
      component('position', 0),
      when(event('water'), set('flood', payload())),
      when(event('cross'), set('position', payload())),
      when(
        event('build'),
        ensure(below(ref('flood'), 1), 'site.flooded'),
        ensure(atLeast(ref('timber'), 3), 'site.shortage'),
        increment('timber', -3),
        emit('built'),
      ),
    ),
  ),
  command('step', 'cross', 'Bank', 1),
  command('arrive', 'cross', 'Bank', 2),
)
const route = navigate(
  navigation(passage(0, 1, 'step'), passage(1, 2, 'arrive', { open: above(ref('bridges'), 0) })),
  0,
  2,
)
function request(revision: number, id: string) {
  return [
    atRevision(revision),
    spawn(entity(id, component('width', 6))),
    connect('Bank', relation(uses, id)),
    batch(message('build')),
  ]
}
// The independent reachability check uses the actual placed geometry,
// not the Boolean that controls the navigation edge.
function checkRoute(run: Simulation) {
  const spans = run.relations('Bank', 'Occupies').map(({ to }) => run.read(ref(to, 'width')))
  const offset = spans.length
    ? compileModel(model(spans.map((w) => translate(w / 2, 0, 0, box([w, 1, 2]))))).instances[0]
        .matrix[9]
    : 0
  const links =
    offset === 3
      ? [
          [0, 1],
          [1, 2],
        ]
      : [[0, 1]]
  const reached = new Set([0])
  for (const i of reached) for (const [a, b] of links) if (a === i) reached.add(b)
  const found = compileNavigation(route, compileDomain({ ...valley, game: run.ir }), 'Bank').find(run)
  assert.equal(found.ok, reached.has(2))
  if (found.ok) assert.deepEqual(found.value.waypoints, [0, 1, 2])
  else assert.equal(found.error.code, 'navigation.unreachable')
  assert.equal(run.read(ref('Bank', 'bridges')), spans.length)
}
test('B: the first of two competing bridge sites consumes timber and opens a route, removal closes it', () => {
  for (const declaration of [valley, JSON.parse(JSON.stringify(valley)), parse(stringify(valley))]) {
    const outputs: string[] = []
    const { run } = compileDomain(declaration).create({ onEmit: (o) => outputs.push(o.name) })
    checkRoute(run)
    run.send('water', 1)
    const initial = run.snapshot()
    const denied = run.edit(request(run.generation, 'Wet'))
    assert.equal(denied.ok ? null : denied.error.code, 'site.flooded')
    assert.deepEqual(run.snapshot(), initial)
    run.send('water', 0)
    const revision = run.generation
    const requests = JSON.parse(JSON.stringify(['East', 'West'].map((id) => request(revision, id))))
    value(run.edit(requests[0]))
    const rejected = run.edit(requests[1])
    assert.equal(rejected.ok ? null : rejected.error.code, 'ecs.staleRevision')
    assert.equal(run.read(ref('Bank', 'timber')), 0)
    assert.deepEqual(outputs, ['built'])
    checkRoute(run)
    const restored = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
    for (const sim of [run, restored]) {
      checkRoute(sim)
      value(sim.edit(despawn('East')))
      checkRoute(sim)
      const before = sim.snapshot()
      const empty = sim.edit(request(sim.generation, 'West'))
      assert.equal(empty.ok ? null : empty.error.code, 'site.shortage')
      assert.deepEqual(sim.snapshot(), before)
    }
    assert.deepEqual(restored.snapshot(), run.snapshot())
    run.dispose()
    restored.dispose()
  }
})

const garden = space('Garden', 'm')
const patch = lattice(garden, axis(0, 2, 2), axis(0, 2, 2))
const here = point(garden, 1, 1)
function orchard(rain: number) {
  const precipitation = scalarField(patch, 'ratio', [0, rain, rain, 0])
  const temperature = scalarField(patch, 'degC', [8, 12, 16, 20])
  const light = scalarField(patch, 'normalized', [0, 1, 1, 1])
  return domain(
    game(
      entity(
        'Orchard',
        component('soil', 0),
        component('growth', 0),
        derive('air', sampleAt(temperature, here)),
        derive('rain', sampleAt(precipitation, here)),
        derive('light', sampleAt(light, here)),
        when(
          every(seconds(1)),
          sequence(
            increment('soil', ref('rain')),
            guard(above(ref('air'), 10), increment('growth', multiply(ref('soil'), ref('light')))),
          ),
        ),
        when(event('act'), emit('activity', payload())),
      ),
    ),
    command('forage', 'act', 'Orchard', 1),
    command('wait', 'act', 'Orchard', 0),
  )
}
const resident = behavior(
  'Orchard',
  selector(consider(atLeast(ref('growth'), 3), perform('forage')), perform('wait')),
)
test('C: rainfall alone shifts the first foraging day. Restoring mid-season preserves moisture, growth and decisions', () => {
  for (const rain of [0, 1, 2, 8]) {
    const doc = orchard(rain)
    for (const source of [doc, JSON.parse(JSON.stringify(doc)), parse(stringify(doc))]) {
      const area = compileDomain(source)
      const plan = compileBehavior(JSON.parse(JSON.stringify(resident)), area)
      const { run } = area.create({ seed: 17 })
      const sims = [run]
      for (let day = 1; day <= 6; day++) {
        if (day === 3) sims.push(area.game.restore(JSON.parse(JSON.stringify(run.snapshot()))))
        for (const sim of sims) {
          sim.advanceTo(day)
          // Bilinear center sample = mean of corners. Accumulated growth
          // follows the triangular number, independent of the ECS loop.
          const growth = (3 * rain * day * (day + 1)) / 16
          assert.equal(sim.read(ref('Orchard', 'soil')), (day * rain) / 2)
          assert.equal(sim.read(ref('Orchard', 'growth')), growth)
          assert.equal(value(plan.connect(sim).step()).receipt.command, growth >= 3 ? 'forage' : 'wait')
        }
      }
      assert.deepEqual(sims[0].snapshot(), sims[1].snapshot())
      for (const sim of sims) sim.dispose()
    }
  }
})
