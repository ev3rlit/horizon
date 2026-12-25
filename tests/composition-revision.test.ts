import test from 'node:test'
import assert from 'node:assert/strict'
import {
  above,
  add,
  attach,
  batch,
  boost,
  compileGame,
  component,
  connect,
  count,
  derive,
  despawn,
  detach,
  disconnect,
  dynamic,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  matching,
  message,
  ref,
  related,
  relation,
  relationType,
  seconds,
  sequence,
  set,
  spawn,
  system,
  wait,
  when,
  type Simulation,
  type StructuralChange,
} from '../packages/engine/src/composition'
import { linkGame, type Layout } from '../packages/engine/src/composition/plan.ts'
import { trace } from './structural-trace.ts'

const layoutOf = (run: Simulation) => Reflect.get(run, 'layout') as Layout
/** A plan by names instead of slots and step numbers, which an edit may
 * assign differently from a full link. */
function shape(layout: Layout) {
  const { names } = layout
  const nameOf = (id: number) => {
    const step = layout.steps[id]
    return step.kind === 'derive' ? names[step.slot] : step.action.id
  }
  const order = [...layout.sequence].filter((id) => id >= 0)
  for (const id of order) assert.equal(layout.sequence[layout.positions[id]], id)
  const slots = [...layout.canonical]
  const events = [...layout.link.store.events]
  const store = layout.link.store
  return {
    columns: slots.map((slot) => names[slot]),
    initial: slots.map((slot) => layout.initial[slot]),
    bounds: slots.map((slot) => layout.bounds[slot]),
    order: order.map(nameOf),
    dependents: slots.map((slot) => layout.dependents[slot].map(nameOf).sort()),
    temporal: layout.temporal.map(nameOf).sort(),
    timers: layout.timers.map(({ action, first, period, deadline }) => [
      action.id,
      first,
      period,
      deadline === undefined ? null : names[deadline],
    ]),
    deadlines: [...layout.deadlines.keys()].map((slot) => names[slot]).sort(),
    observed: [...store.observedChanges].map(([slot, n]) => names[slot] + ':' + n).sort(),
    events: events
      .map(([name, { broadcast, targets, rows }]) => [
        name,
        rows,
        broadcast?.map((action) => action.id),
        layout.entities.map(({ entity: { id } }) => targets.get(id)?.map((action) => action.id)),
      ])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ranges: store.ranges.length,
    limits: store.limits.length,
    queries: store.queries.map(({ candidates, network }) => [
      [...candidates.keys()].sort(),
      network && [...network].sort(),
    ]),
    links: layout.entities.map(({ entity: { id }, edges }) =>
      edges.map(({ relation, to, fields }) => [
        id,
        relation,
        to,
        fields,
        store.links.get(id + '.' + relation),
      ]),
    ),
    policies: layout.entities.map(({ policies }) => [...(policies ?? [])].sort()),
    rules: layout.entities.map(({ rules }) => rules.map((rule) => layout.place(rule))),
    fields: layout.entities.map(({ entity: { id } }) => layout.fieldsOf(id)),
  }
}
const relinked = (layout: Layout) =>
  linkGame(layout.ir, layout.registry, layout.settings, layout.collection)

test('A revised plan has the order, routes, timers and sources of a full link', () => {
  const run = compileGame(game(entity('Pin', component('x', 0)))).create()
  const prototype = Object.getPrototypeOf(run)
  const edit = prototype.edit as Simulation['edit']
  let revised = 0
  prototype.edit = function (this: Simulation, ...parts: Parameters<Simulation['edit']>) {
    const before = this.structuralWork().revised
    const result = edit.apply(this, parts)
    if (this.structuralWork().revised > before) {
      revised++
      assert.deepEqual(shape(layoutOf(this)), shape(relinked(layoutOf(this))))
    }
    return result
  }
  try {
    for (let seed = 200; seed < 260; seed++) trace(seed)
  } finally {
    prototype.edit = edit
  }
  assert.ok(revised > 300, String(revised))
})

const ship = (id: string) =>
  entity(
    id,
    component('fuel', 10),
    component('speed', 2),
    derive('range', add(ref('fuel'), ref('speed'))),
  )
const fleet = () =>
  game(
    ship('A'),
    ship('B'),
    ship('C'),
    dynamic(
      system(
        'Burn',
        matching('fuel', 'speed'),
        when(every(seconds(1)), increment('fuel', -1)),
        when(event('refuel'), increment('fuel', 5)),
        when(above(ref('range'), 100), emit('overflow')),
      ),
    ),
    dynamic(system('Marked', matching('mark'), when(event('ping'), increment('mark', 1)))),
  )

test('Every structural command changes the running plan without another full link', () => {
  const run = compileGame(fleet()).create()
  run.advanceTo(0.5)
  const edits: StructuralChange[][] = [
    [spawn(ship('D')), spawn(ship('E'))],
    [attach('A', component('mark', 0))],
    [connect('A', relation('escort', 'D'))],
    [disconnect('A', 'escort', 'D')],
    [detach('A', 'mark')],
    [despawn('D')],
    [spawn(ship('F')), batch(message('refuel', 1, 'F'))],
    [despawn('E'), spawn(ship('E'))],
  ]
  for (const parts of edits) assert.ok(run.edit(...parts).ok)
  assert.deepEqual(run.structuralWork(), { revised: edits.length, relinked: {} })
  assert.equal(run.read(ref('F', 'fuel')), 15)
  run.advanceTo(3)
  assert.equal(run.read(ref('A', 'fuel')), 7)
  // The timer of a new row starts with its row.
  assert.equal(run.read(ref('F', 'range')), 15 - 2 + 2)
})

test('A refused edit reports the full link and leaves plan, state and schedule as they were', () => {
  const crane = (id: string, target = 'Yard') =>
    entity(
      id,
      component('load', 1),
      derive('total', add(ref('load'), related('site', 'weight'))),
      relation('site', target),
      when(event('lift'), sequence(set('load', 5), wait(seconds(2)), set('load', 1))),
      when(above(ref('total'), 3), boost(ref('Yard', 'strain'), 1, seconds(4))),
    )
  const plan = compileGame(
    game(
      relationType('site', ['load'], ['weight'], {
        outgoing: { max: 1 },
        onSourceDelete: 'detach',
        inverse: 'cranes',
      }),
      entity('Yard', component('weight', 1), component('strain', 0), derive('size', count('cranes'))),
      crane('North'),
      crane('South'),
    ),
  )
  const run = plan.create()
  run.edit(spawn(crane('East')))
  run.advanceTo(0.25)
  run.send('lift')
  const layout = layoutOf(run)
  const saved = JSON.stringify(run.snapshot())
  const before = shape(layout)
  const edit = [despawn('North'), spawn(crane('West')), spawn(crane('North'))]
  // Exhaust the allowance at every point where the linker spends it.
  const { store } = layout.link
  const allowance = store.work
  const revise = Reflect.get(Object.getPrototypeOf(run), 'reviseRows') as (
    this: Simulation,
    batch: StructuralChange[],
  ) => unknown
  let refused = 0,
    accepted = false
  for (let work = 0; work < 1000; work++) {
    store.work = work
    try {
      revise.call(run, edit)
      accepted = true
      break
    } catch (error) {
      assert.equal((error as Error).message, 'refused', String((error as Error).cause))
      assert.match(String((error as Error).cause), /한도/)
      assert.equal(store.work, work)
      store.work = allowance
      assert.deepEqual(shape(layout), before)
      assert.equal(JSON.stringify(run.snapshot()), saved)
      refused++
    }
  }
  assert.ok(accepted)
  assert.ok(refused > 10, String(refused))
  assert.deepEqual(shape(layout), shape(relinked(layout)))
})

test('Relations name the place in the document, also after an edit moved it', () => {
  const node = (id: string, to: string) => entity(id, component('x', 0), relation('feeds', to))
  const run = compileGame(
    game(relationType('feeds', ['x'], ['x'], { inverse: 'fedBy' }), node('A', 'B'), node('B', 'C'), node('C', 'B')),
  ).create()
  const check = (id: string) => {
    const rows = run.graph.relations.filter((edge) => edge.relation === 'feeds')
    const incoming = rows.filter((edge) => edge.to === id)
    assert.deepEqual(
      run.relations(id, 'feeds'),
      rows.filter((edge) => edge.from === id),
    )
    assert.deepEqual(run.relations(id, 'feeds', true), incoming)
    assert.deepEqual(run.relations(id, 'fedBy'), incoming)
  }
  for (const id of ['A', 'B', 'C']) check(id)
  assert.deepEqual(run.relations('B', 'feeds')[0].path, ['entities', 1, 'relations', 0])
  const result = run.edit(disconnect('A', 'feeds', 'B'), despawn('A'), spawn(node('D', 'B')))
  assert.equal(result.ok, true, JSON.stringify(result))
  for (const id of ['B', 'C', 'D']) check(id)
  assert.deepEqual(run.relations('B', 'feeds')[0].path, ['entities', 0, 'relations', 0])
  assert.throws(() => Object.assign(run.relations('B', 'feeds')[0], { to: 'D' }), TypeError)
})
