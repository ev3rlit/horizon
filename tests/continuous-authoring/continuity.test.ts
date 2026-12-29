import assert from 'node:assert/strict'
import test from 'node:test'
import {
  add,
  at,
  atLeast,
  compileGame,
  component,
  derive,
  emit,
  entity,
  event,
  functions,
  game,
  guard,
  increment,
  invoke,
  lambda,
  local,
  partial,
  payload,
  randomInteger,
  ref,
  seconds,
  when,
  withValue,
} from 'everlight-engine/composition'
import { bindLiveGame, openAuthoring, openAuthoringWorld, type Version } from 'everlight-engine/live'
import { compileWorlds } from 'everlight-engine/worlds'
import { bindWorldInputs, captureWorld } from '../../packages/engine/src/worlds/capture.js'

const tick = (step: number) => Math.round((step * 1_000_000) / 60)
const original = { east: 2400, west: 2400 }
const changes = { east: 4800, west: 4000 }

test('F1 · evolving the same 600-step game against the branch, review, undo and redo', (t) => {
  const opening = lambda(['width', 'offset'], ({ width, offset }) => add(width, offset))
  const plan = compileGame(
    game(
      functions({ east: partial(opening, 2400), west: partial(opening, 2400) }),
      entity(
        'Hall',
        component('hp', 100),
        component('keys', 0),
        component('passed', 0),
        derive('eastWidth', invoke('east', 0)),
        derive('westWidth', invoke('west', 0)),
        when(event('hit'), increment('hp', -10)),
        when(event('takeKey'), increment('keys', 1)),
        when(event('push'), guard(atLeast(ref('eastWidth'), payload()), increment('passed', 1))),
      ),
    ),
  )
  const bind = (id: string, run = plan.create({ seed: 7 })) =>
    bindLiveGame(id, run, {
      functions: ['east', 'west'],
      states: {},
      events: { hit: { min: 1, max: 1 }, takeKey: { min: 1, max: 1 }, push: { min: 1, max: 6000 } },
      observe: (s) => ({
        row: ['hp', 'keys', 'eastWidth', 'westWidth', 'passed'].map((k) => s.read(ref('Hall', k))),
      }),
    })
  const a0 = bind('A0'),
    a = bind('A')
  const owner = openAuthoring({ values: original })
  t.after(() => {
    a0.close()
    a.close()
    owner.close()
  })
  type Live = ReturnType<typeof bind>
  let split: { live: Live; branch: ReturnType<typeof owner.branch> } | undefined
  const inputs: Array<[number, string, string, number]> = []
  function send(o: Live, step: number, id: string, value = 1) {
    o.execute({ operation: { kind: 'event', id, value } })
    inputs.push([step, o.id, id, value])
  }
  // At each committed boundary project only the selected local widths into the game.
  // The paired owner and game histories are checked independently, not merged as state.
  function project(o: Live, head: Version) {
    const { revision, row } = o.observe()
    const patch = ['east', 'west'].flatMap((name, i) => {
      if (row[i + 2] === head.values[name]) return []
      const path = '/functions/' + name + '/bound/width'
      return [
        { op: 'test', path, value: row[i + 2] },
        { op: 'replace', path, value: head.values[name] },
      ]
    })
    const result = o.apply({ baseRevision: revision, patch })
    assert.equal(result.revision, head.revision)
  }
  const passed: number[][] = []
  for (let i = 1; i <= 600; i++) {
    for (const o of split ? [a0, a, split.live] : [a0, a]) {
      o.execute({ operation: { kind: 'advance', tick: tick(i) } })
      if (i === 180) send(o, i, 'hit')
      if (i === 240) send(o, i, 'takeKey')
    }
    if (i === 120) {
      const live = bind('B', plan.restore(a.checkpoint()))
      t.after(live.close)
      split = { live, branch: owner.branch('B') }
    }
    if (i === 150) {
      assert.ok(split)
      project(split.live, split.branch.edit(changes))
    }
    if (i === 360) {
      assert.ok(split)
      const review = owner.review(split.branch, ['east'])
      assert.deepEqual(review.writes, ['east'])
      assert.equal(owner.apply(owner.approve(review)).status, 'applied')
      project(a, owner.read())
    }
    if (i === 420 || i === 480) {
      const history = i === 420 ? 'undo' : 'redo'
      assert.equal(owner[history]().status, 'applied')
      a.apply({ baseRevision: a.observe().revision, history })
    }
    if ([300, 390, 450, 510].includes(i)) {
      assert.ok(split)
      const group = [a0, a, split.live]
      for (const o of group) send(o, i, 'push', 3000)
      passed.push(group.map((o) => o.observe().row[4]))
    }
    if (i < 360) assert.deepEqual(a.observe(), a0.observe())
    for (const [o, head] of [
      [a, owner.read()],
      ...(split ? [[split.live, split.branch.read()] as const] : []),
    ] as const) {
      const { row, tick: time, revision } = o.observe()
      assert.equal(time, tick(i))
      assert.equal(revision, head.revision)
      assert.deepEqual(row.slice(0, 4), [
        i >= 180 ? 90 : 100,
        i >= 240 ? 1 : 0,
        head.values.east,
        head.values.west,
      ])
    }
    assert.equal(a.observe().row[3], 2400)
  }
  assert.ok(split)
  assert.deepEqual(passed, [
    [0, 0, 1],
    [0, 1, 2],
    [0, 1, 3],
    [0, 2, 4],
  ])
  assert.deepEqual(
    [a0, a, split.live].map((o) => o.observe().revision),
    [0, 3, 1],
  )
  assert.deepEqual(
    [a0, a, split.live].map((o) => o.observe().tick),
    [10000000, 10000000, 10000000],
  )
  assert.deepEqual(
    [a0, a, split.live].map((o) => o.observe().row),
    [
      [90, 1, 2400, 2400, 0],
      [90, 1, 4800, 2400, 2],
      [90, 1, 4800, 4000, 4],
    ],
  )
  for (const o of [a0, a, split.live]) {
    assert.deepEqual(
      inputs.filter(([, id]) => id === o.id).map(([s, , event, v]) => [s, event, v]),
      [
        [180, 'hit', 1],
        [240, 'takeKey', 1],
        [300, 'push', 3000],
        [390, 'push', 3000],
        [450, 'push', 3000],
        [510, 'push', 3000],
      ],
    )
  }
})

test('T17 · F1b visual-only publication keeps a live timer, queued command, position, generation and RNG', (t) => {
  const plan = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'hall',
        clock: { source: 'manual', hz: 60 },
        game: game(
          entity(
            'Hero',
            component('hp', 100),
            component('keys', 0),
            component('z', 3),
            when(event('hit'), increment('hp', -10)),
            when(event('takeKey'), increment('keys', 1)),
            when(at(seconds(6.5)), emit('timer')),
            when(event('move'), increment('z', -2), emit('input')),
            when(event('draw'), withValue('die', randomInteger(1, 1000000), emit('draw', local('die')))),
          ),
        ),
      },
    ],
  })
  function run(id: string) {
    const live = plan.create(),
      world = live.instantiate('hall', id, 7)
    t.after(() => live.close())
    live.start(world)
    live.step(world, 120)
    return { live, world }
  }
  const a = run('A'),
    a0 = run('A0')
  const copy = openAuthoringWorld(plan, a.live, a.world, 'B')
  t.after(copy.close)
  const doc = openAuthoring({ values: { ...original, material: 'v1' } })
  t.after(doc.close)
  const branch = doc.branch('B')
  function watch({ live, world }: ReturnType<typeof run>) {
    const capture = captureWorld(
      live,
      world,
      ['hp', 'keys', 'z'].map((k) => ref('Hero', k)),
      () => {},
    )
    const inputs: Array<[number, string]> = [],
      events: Array<[number, string, unknown]> = []
    const queue = bindWorldInputs<unknown, string>(live, world, {
      source: 'manual',
      batch(commands, port, _, step) {
        for (const command of commands) {
          inputs.push([step, command])
          assert.ok(port.trySend(command, 1).ok)
        }
      },
      commit(point, outputs) {
        for (const { output } of outputs) events.push([point.steps, output.name, output.value])
      },
      fail() {
        assert.fail('failed game step')
      },
    })
    return { capture, inputs, events, queue, world, live }
  }
  const playing = watch(a),
    control = watch(a0)
  const generation = a.world.generation
  for (let i = 121; i <= 600; i++) {
    for (const host of [control, playing]) {
      if (i === 180) host.queue.enqueue('hit')
      if (i === 240) host.queue.enqueue('takeKey')
      if (i === 350 || i === 361 || i === 371 || i === 391) host.queue.enqueue('draw')
      if (i === 359) host.queue.enqueue('move', 400)
      host.live.step(host.world)
    }
    copy.runtime.step(copy.world)
    if (i === 150) branch.edit({ ...changes, material: 'v2' })
    if (i === 360) {
      const plan = doc.review(branch, ['material'])
      assert.deepEqual(plan.writes, ['material'])
      assert.equal(doc.apply(doc.approve(plan)).status, 'applied')
    }
    if (i === 370) assert.equal(doc.undo().status, 'applied')
    assert.deepEqual(doc.read().values, { ...original, material: i >= 360 && i < 370 ? 'v2' : 'v1' })
    assert.deepEqual(playing.capture.read(), control.capture.read())
    assert.equal(a.live.inspect(a.world).handle.generation, generation)
    assert.equal(a.live.inspect(a.world).pending, i >= 359 && i < 400 ? 1 : 0)
    assert.deepEqual(playing.capture.read().values, [
      i >= 180 ? 90 : 100,
      i >= 240 ? 1 : 0,
      i >= 400 ? 1 : 3,
    ])
  }
  assert.deepEqual(copy.runtime.inspect(copy.world).values, {
    'Hero.hp': 100,
    'Hero.keys': 0,
    'Hero.z': 3,
  })
  assert.deepEqual(playing.inputs, control.inputs)
  assert.deepEqual(playing.events, control.events)
  assert.deepEqual(
    playing.events.map(([s, id]) => [s, id]),
    [
      [350, 'draw'],
      [361, 'draw'],
      [371, 'draw'],
      [390, 'timer'],
      [391, 'draw'],
      [400, 'input'],
    ],
  )
  assert.deepEqual(
    playing.inputs.filter(([, id]) => id === 'move'),
    [[400, 'move']],
  )
  assert.equal(playing.capture.read().positionUs, 10000000)
  assert.equal(doc.read().revision, 2)
})
