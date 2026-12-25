import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  and,
  at,
  above,
  below,
  between,
  boost,
  bounds,
  chance,
  compileGame,
  component,
  CompositionError,
  cue,
  derive,
  emit,
  entity,
  event,
  every,
  game,
  guard,
  increment,
  matching,
  minutes,
  not,
  or,
  P,
  payload,
  ref,
  related,
  relation,
  replaySchema,
  seconds,
  set,
  system,
  when,
  type Decision,
  type Output,
} from '../packages/engine/src/composition'
import { defineWorld } from '../packages/engine/src/world'
import valley from '../examples/studio/works/08-romsdalen'

test('Relations resolve per ECS row, even when a target is declared later', () => {
  const mount = (id: string, target: string) =>
    entity(
      id,
      relation('owner', target),
      component('speed', 6),
      derive('stamina', related('owner', 'energy')),
    )
  const plan = compileGame(
    game(
      mount('Mare', 'Scout'),
      mount('Pony', 'Guide'),
      entity('Guide', component('energy', 70)),
      entity('Scout', component('energy', 90)),
      system(
        'Ride',
        matching('speed', 'stamina'),
        when(event('ride'), increment(related('owner', 'energy'), -8)),
      ),
    ),
  )
  const run = plan.create()
  assert.equal(run.related('Mare', 'owner'), 'Scout')
  assert.equal(run.related('Guide', 'owner'), undefined)
  assert.deepEqual(plan.graph.rules[0].writes, ['Scout.energy'])
  assert.deepEqual(plan.graph.nodes.find((n) => n.id === 'Mare.stamina')!.inputs, ['Scout.energy'])
  assert.equal(plan.graph.relations.length, 2)
  run.send('ride', 1, 'Mare')
  assert.equal(run.read(ref('Mare', 'stamina')), 82)
  assert.equal(run.read(ref('Pony', 'stamina')), 70)
  assert.throws(() => compileGame(game(mount('Mare', 'Missing'))), /Missing/)
  assert.throws(
    () => compileGame(game(entity('Mare', derive('energy', related('owner', 'energy'))))),
    /owner/,
  )
  assert.throws(
    () =>
      compileGame(
        game(entity('Rider', relation('horse', 'Rider'), derive('speed', related('horse', 'speed')))),
      ),
    (e: unknown) =>
      e instanceof CompositionError &&
      e.path.join('.') === 'entities.0.components.0' &&
      /순환/.test(e.message),
  )
})

test('Bounded values saturate base and temporary changes independently. Composite edges fire only on entry', () => {
  const outputs: Output[] = []
  const hp = ref('hp')
  const sim = compileGame(
    game(
      entity(
        'Hunter',
        component('hp', 10, bounds(0, 100)),
        when(event('hit'), increment('hp', payload())),
        when(event('shield'), boost('hp', 80, seconds(1))),
        when(and(not(above(hp, 89)), or(between(hp, 40, 50), below(hp, 1))), emit('enter', hp)),
      ),
    ),
  ).create({ onEmit: (output) => outputs.push(output) })
  const read = sim.reader(ref('Hunter', 'hp'))
  sim.send('hit', 30)
  sim.send('hit', 10)
  sim.send('shield')
  assert.equal(read(), 100)
  sim.send('hit', -8)
  assert.equal(read(), 100)
  sim.advanceTo(1)
  assert.equal(read(), 42)
  sim.send('hit', 300)
  sim.send('hit', -150)
  assert.equal(read(), 0)
  sim.send('hit', 5)
  assert.equal(read(), 5)
  assert.deepEqual(
    outputs.map((o) => o.value),
    [40, 42, 0],
  )
  for (const limits of [bounds(4, 3), bounds(2, 3)])
    assert.throws(() => compileGame(game(entity('Water', component('depth', 0, limits)))))
})

test('Same-tick order is expiry, timers in declaration order, then replay in recorded order', () => {
  const outputs: Output[] = []
  const plan = compileGame(
    game(
      entity(
        'Scout',
        component('heat', 10),
        when(every(seconds(0.1)), increment('heat', 1)),
        when(at(seconds(0)), boost('heat', 7, seconds(0.3))),
        when(at(seconds(0.3)), emit('expired', ref('heat'))),
        when(event('measure'), emit('observed', ref('heat')), set('heat', payload())),
      ),
    ),
  )
  const inputs = [
    cue(seconds(0), 'measure', 11),
    cue(seconds(0.3), 'measure', 77),
    cue(seconds(0.3), 'measure', 35),
  ]
  const run = plan.create({ inputs, onEmit: (o) => outputs.push(o) })
  inputs[2].value = 100
  assert.equal(run.read(ref('Scout', 'heat')), 18)
  run.advanceTo(0.1 + 0.2)
  run.advanceTo(0.3)
  assert.equal(run.inspect().next, 0.4)
  assert.equal(run.read(ref('Scout', 'heat')), 35)
  assert.deepEqual(
    outputs.map((o) => [o.name, o.value]),
    [
      ['observed', 17],
      ['expired', 14],
      ['observed', 14],
      ['observed', 77],
    ],
  )
  for (const invalid of [
    [cue(minutes(1), 'measure'), cue(seconds(0), 'measure')],
    [cue(seconds(0), 'measure', 0, 'Unknown')],
    [cue(seconds(0), 'missing')],
    [cue(seconds(0), 'measure', Infinity)],
  ])
    assert.throws(() => plan.create({ inputs: invalid }))
  assert.throws(() => plan.create({ seed: -1 }))
})

test('Timer queue agrees with an independently sorted schedule across many simultaneous slots', () => {
  const times: [number, number][] = []
  const expected: [number, number][] = []
  const rules = Array.from({ length: 137 }, (_, i) => {
    const step = ((i * 79) % 53) + 1
    for (let t = step; t <= 320; t += step) {
      expected.push([t / 1000, i])
      if (i % 3 === 0) break
    }
    return when((i % 3 === 0 ? at : every)(seconds(step / 1000)), emit('step', i))
  })
  const plan = compileGame(game(entity('Band', rules.slice(0, 100)), entity('Choir', rules.slice(100))))
  const run = plan.create({ onEmit: ({ time, value }) => times.push([time, value]) })
  run.advanceTo(0.14)
  run.advanceTo(0.32)
  assert.deepEqual(
    times,
    expected.sort(([t, a], [u, b]) => t - u || a - b),
  )
})

test('A seek exceeding the timer budget is rejected before any observer or state mutation', () => {
  const input = game(
    entity('Clock', component('beats', 0), when(every(seconds(0.001)), increment('beats', 1))),
  )
  const plan = compileGame(input)
  const sim = plan.create()
  sim.advanceTo(0.1)
  const before = sim.inspect()
  assert.throws(() => sim.advanceTo(101), /타이머/)
  assert.deepEqual(sim.inspect(), before)
  sim.advanceTo(0.101)
  assert.equal(sim.read(ref('Clock', 'beats')), 101)
  const camera = structuredClone(valley.camera)
  camera.at(-1)!.at = 300
  assert.throws(
    () => defineWorld({ ...valley, camera, simulation: { game: input, bindings: [] } }),
    /타이머/,
  )
})

test('Trace explains skipped decisions without consuming additional random samples', () => {
  const plan = compileGame(
    game(
      entity(
        'Chest',
        component('coin', 0),
        when(event('open'), guard(above(payload(), 0), chance(P(0.37), increment('coin', 1)))),
      ),
    ),
  )
  const decisions: Decision[] = []
  const a = plan.create({ seed: 1234, onDecision: (d) => decisions.push(d) })
  const b = plan.create({ seed: 1234 })
  for (let i = 0; i < 200; i++) {
    a.send('open', i)
    b.send('open', i)
  }
  assert.deepEqual(a.inspect(), b.inspect())
  assert.equal(decisions.length, 399)
  assert.equal(decisions[0].accepted, false)
  const rolls = decisions.filter((d) => d.kind === 'chance')
  assert.ok(rolls.every((d) => d.sample >= 0 && d.sample < 1 && d.accepted === d.sample < d.probability))
  // First seven words recorded before sharing the integer generator with
  // particle emission. The same rules and seed must still replay exactly.
  assert.deepEqual(
    rolls.slice(0, 7).map((d) => d.sample * 2 ** 32),
    [2162824271, 2374030112, 4236329847, 1924471677, 4130786555, 104163241, 1287698135],
  )
  assert.equal(a.read(ref('Chest', 'coin')), rolls.filter((d) => d.accepted).length)
})

function cli(...args: string[]) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/inspect-game.ts', ...args], {
    encoding: 'utf8',
  })
  assert.equal(result.error, undefined)
  const json = JSON.parse(result.stdout)
  assert.equal(result.status, json.ok === false ? 1 : 0, result.stderr)
  return json
}
test('Machine interface round trips YAML and JSON, reproduces replay and emits source paths', () => {
  const temp = mkdtempSync(join(tmpdir(), 'everlight-score-'))
  try {
    const input = 'works/expedition.yaml'
    const replay = '--replay=works/expedition.replay.json'
    const ir = cli(input, '--ir')
    assert.deepEqual(cli('works/expedition.compose.yaml', '--ir'), ir)
    const names = cli('--catalog').properties.compose.items.oneOf.map(
      (item: { properties: { use: { const: string } } }) => item.properties.use.const,
    )
    assert.deepEqual(names, [
      'traveller',
      'crosswind',
      'meridian',
      'polarRelay',
      'deformationLab',
      'playhead',
      'audioMeter',
      'verticalBody',
    ])
    const json = join(temp, 'expedition.json')
    writeFileSync(json, JSON.stringify(ir))
    const a = cli(input, replay, '--at=5.5', '--trace')
    assert.deepEqual(a, cli(json, replay, '--at=5.5', '--trace'))
    assert.equal(a.state.values['Scout.speed'], 3.2)
    assert.deepEqual(a.outputs, [
      { time: 5.5, rule: 'Scout#1', entity: 'Scout', name: 'cold', value: 3.2 },
    ])
    assert.equal(a.changes.find((c: { target: string }) => c.target === 'Scout.insulation').time, 2.5)
    ir.entities[0].components[2].value.left.component = 'unknown'
    writeFileSync(json, JSON.stringify(ir))
    const failure = cli(json)
    assert.deepEqual(failure.issues[0].path, [
      'entities',
      0,
      'components',
      2,
      'value',
      'left',
      'component',
    ])
    const { start, end } = failure.locations[0]
    assert.equal(JSON.parse(readFileSync(json, 'utf8').slice(start.offset, end.offset)), 'unknown')
    const yaml = join(temp, 'bad.yaml')
    writeFileSync(yaml, 'version: 1\ncompose:\n  - {use: shell, options: {}}')
    assert.deepEqual(cli(yaml).issues[0].path, ['compose', 0, 'use'])
    writeFileSync(
      yaml,
      'version: 1\ncompose:\n  - {use: traveller, options: {id: Scout, pace: 4, heat: 999}}',
    )
    assert.deepEqual(cli(yaml).issues[0].path, ['compose', 0, 'options', 'heat'])
    for (const text of [
      'entities: &e []\nsystems: *e\nversion: 1',
      'version: 1\nversion: 1\nentities: []\nsystems: []',
    ]) {
      writeFileSync(yaml, text)
      assert.equal(cli(yaml).ok, false)
    }
    const schema = JSON.parse(readFileSync('docs/schemas/replay.schema.json', 'utf8'))
    assert.deepEqual(replaySchema.toJSONSchema({ io: 'input' }), schema)
    assert.deepEqual(cli('--schema=replay'), schema)
    const world = cli(
      'examples/studio/worlds/08-romsdalen.json',
      '--replay=works/sunbreak.replay.json',
      '--at=5',
      '--trace',
    )
    assert.equal(
      world.simulation.boosts.some((b: { start: number }) => b.start === 2),
      true,
    )
    assert.equal(world.geometry.order.indexOf('terrain') < world.geometry.order.indexOf('plants'), true)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
