import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify, parse } from 'yaml'
import { z } from 'zod'
import {
  atomic,
  atLeast,
  batch,
  compileGame,
  compileGameResult,
  component,
  cue,
  defineFeature,
  despawn,
  dynamic,
  emit,
  ensure,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  library,
  matching,
  message,
  multiply,
  payload,
  ref,
  seconds,
  sequence,
  simulationSchema,
  spawn,
  system,
  targeted,
  timeline,
  when,
  type Result,
} from '../packages/engine/src/composition'
import {
  command,
  compileDomain,
  compileDomainResult,
  domain,
  recordInput,
  sphere,
  sweep,
} from '../packages/engine/src/domains'
import { compileNetwork, network, replicate, serverOnly } from '../packages/engine/src/network'
import { memoryStore } from '../packages/engine/src/persistence'
import { compileStreaming, grid, meters, chunk, streaming } from '../packages/engine/src/streaming'
import { clock, instant } from '../packages/engine/src/chrono'
import { compileScenarioResult, cueAt, scenario } from '../packages/engine/src/scenario'

function read<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code = 'input.targetRequired') {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const reserve = ref('Bow', 'arrows')
const hit = field('hit', integerInput(1, 5))
const normal = event('strike', '명중', hit)
const direct = targeted(normal)
const arrows = { hit: 4 }
const hitRule = when(
  direct,
  atomic(
    sequence(
      ensure(atLeast(reserve, 1), 'bow.empty'),
      increment(reserve, -1),
      increment('hp', multiply(-1, payload(hit))),
      emit('health', ref('hp')),
    ),
  ),
)
const target = (id: string) => entity(id, component('hp', 10), hitRule)
const range = game(
  entity('Bow', component('arrows', 1)),
  target('Far'),
  target('Near'),
  system(
    'Watch',
    matching('hp'),
    when(targeted(event('strike', hit)), emit('registered', payload(hit))),
  ),
)
const shot = cue(seconds(1), 'strike', arrows, 'Near')
const unbound = cue(seconds(1), 'strike', arrows)

test('A missing receiver cannot spend the first arrow or fire a second rule, even when only one target exists', () => {
  assert.deepEqual(targeted(direct), direct)
  assert.equal(Object.hasOwn(normal, 'target'), false)
  for (const source of [
    game(range.entities.slice(0, 2)),
    range,
    JSON.parse(JSON.stringify(range)),
    parse(stringify(range)),
  ]) {
    const plan = compileGame(source)
    assert.equal(plan.accepts('strike'), false)
    assert.equal(plan.requiresTarget('strike'), true)
    assert.equal(plan.requiresTarget('unknown'), false)
    assert.equal(plan.accepts('strike', 'Far'), true)
    assert.deepEqual(plan.fieldsFor('strike'), [hit])
    const emitted: string[] = []
    const run = plan.create({ onEmit: (x) => emitted.push(x.name) })
    const before = run.snapshot()
    const error = problem(run.trySend('strike', arrows))
    assert.equal(error.kind, 'rejection')
    assert.deepEqual(error.path, ['entity'])
    assert.equal(error.phase, 'runtime')
    assert.equal(error.context.committed, false)
    const mismatch = problem(
      run.trySend('strike', arrows, 'Bow'),
      source.systems.length ? 'input.component' : 'input.event',
    )
    if (source.systems.length) assert.deepEqual(mismatch.context.missing, ['hp'])
    problem(run.trySend('strike', arrows, 'Absent'), 'input.event')
    problem(run.trySend('strike', { hit: 8 }, 'Far'), 'input.field')
    assert.deepEqual(run.snapshot(), before)
    assert.deepEqual(emitted, [])
    read(run.trySend('strike', arrows, run.handle('Far')))
    assert.equal(run.read(reserve), 0)
    assert.equal(run.read(ref('Far', 'hp')), 6)
    if (plan.accepts('strike', 'Near')) {
      assert.equal(run.read(ref('Near', 'hp')), 10)
      assert.deepEqual(emitted, ['health', 'registered'])
    }
    run.dispose()
  }
})

test('An event keeps the same routing contract across local rules and inactive queries. Ordinary broadcasts still work', () => {
  const one = entity('A', when(direct, emit('count')))
  for (const other of [
    entity('B', when(normal, emit('audit'))),
    dynamic(system('Dormant', matching('never'), when(normal, emit('audit')))),
  ]) {
    const e = problem(compileGameResult(game(one, other)), 'input.contract')
    assert.deepEqual(e.path.slice(-2), ['trigger', 'target'])
  }
  const plan = compileGame(
    game(entity('A', when(normal, emit('audit'))), entity('B', when(normal, emit('audit')))),
  )
  assert.equal(plan.requiresTarget('strike'), false)
  assert.equal(plan.accepts('strike'), true)
  assert.deepEqual(
    plan
      .create()
      .send('strike', arrows)
      .map((x) => x.entity),
    ['A', 'B'],
  )
})

test('Event pages, recordings, playback, and pending snapshot inputs cannot lose their target', () => {
  const plan = compileGame(range)
  const run = plan.prepare({ inputs: [shot] })
  const buffer = read(run.eventBuffer())
  const err = problem(buffer.append(batch(message('strike', arrows, 'Far'), message('strike', arrows))))
  assert.deepEqual(err.path, ['items', 1, 'entity'])
  problem(buffer.push('strike', arrows))
  assert.equal(buffer.size, 0)
  const invalid = { inputs: [shot, unbound] }
  for (const r of [
    plan.tryPrepare(invalid),
    plan.withInputs(invalid),
    plan.replay({ ...invalid, through: 1 }),
  ]) {
    const bad = problem(r)
    assert.equal(bad.phase, 'compile')
    assert.deepEqual(bad.path, ['inputs', 1, 'entity'])
  }
  const snapshot = JSON.parse(JSON.stringify(run.snapshot()))
  delete snapshot.inputs[0].entity
  problem(plan.tryRestore(snapshot), 'snapshot.invalid')
  run.advanceTo(1)
  assert.equal(run.read(ref('Near', 'hp')), 6)
  const data = { game: range, bindings: [] }
  const score = simulationSchema.safeParse({ ...data, inputs: [unbound] })
  assert.equal(score.success, false)
  if (!score.success) assert.deepEqual(score.error.issues[0].path, ['inputs', 0, 'entity'])
  const player = timeline(data, 10)
  try {
    read(player.trySend(2, 'strike', arrows, 'Near'))
    problem(player.trySend(0, 'strike', arrows))
    assert.deepEqual(player.recording(), [cue(seconds(2), 'strike', arrows, 'Near')])
  } finally {
    player.dispose()
  }
})

test('A domain binds a required receiver by explicit id or collision. Scenarios diagnose the missing member at the original input', () => {
  const noTarget = command('fire', 'strike', undefined, arrows)
  assert.deepEqual(problem(compileDomainResult(domain(range, noTarget))).path, ['commands', 0, 'entity'])
  const linked = compileDomain(
    domain(
      range,
      sphere('Far', [0, 0, 9], 1),
      sphere('Near', [0, 0, 4], 1),
      sweep('fire', 'strike', {
        from: [0, 0, 0],
        to: [0, 0, 10],
        value: arrows,
        input: recordInput(hit),
      }),
      command('test', 'strike', 'Far', arrows),
    ),
  )
  const simulation = linked.create()
  const contact = read(simulation.act('fire', { hit: 3 }))
  assert.equal(contact.contact?.entity, 'Near')
  assert.deepEqual(
    contact.outputs.map((x) => x.value),
    [7, 3],
  )
  assert.equal(simulation.run.read(ref('Far', 'hp')), 10)
  assert.equal(read(linked.create().act('test')).outputs[0].entity, 'Far')
  const features = library({ range: defineFeature(z.strictObject({}), () => range) })
  const story = scenario(
    { clock: clock(instant('2026-12-20T00:00:00Z')) },
    features.use('range', {}),
    cueAt('1s', 'strike', arrows),
  )
  assert.deepEqual(problem(compileScenarioResult(story, { features })).path, ['inputs', 0, 'entity'])
})

test('Changing the target requirement rechecks future broadcasts and previously bound event pages', () => {
  const regular = entity('A', when(normal, emit('public')))
  const privateBox = entity('B', when(direct, emit('private')))
  const plan = compileGame(game(regular))
  const pending = plan.prepare({ inputs: [unbound] })
  const before = pending.snapshot()
  problem(pending.edit(despawn('A'), spawn(privateBox)), 'ecs.replayTarget')
  assert.deepEqual(pending.snapshot(), before)
  const run = plan.create()
  const page = read(run.eventBuffer())
  const incoming = batch(message('strike', arrows))
  read(page.append(incoming))
  read(run.edit(despawn('A'), spawn(privateBox)))
  problem(page.append(incoming))
  assert.equal(page.size, 1)
  const report = read(page.drain())
  assert.equal(report.items[0].error?.code, 'input.targetRequired')
  assert.deepEqual(report.items[0].outputs, [])
  assert.equal(read(run.trySend('strike', arrows, 'B'))[0].name, 'private')
})

test('An unaddressed message cannot change durable room revisions or a streamed cell', async () => {
  const rooms = compileNetwork(network(range, replicate(reserve, serverOnly()))).rooms(memoryStore())
  const host = read(await rooms.create('range'))
  const revision = host.revision
  problem(await host.send('strike', arrows))
  assert.equal(host.revision, revision)
  assert.equal(host.read(reserve), 1)
  read(await host.send('strike', arrows, 'Near'))
  await host.close()
  const resumed = read(await rooms.resume('range'))
  assert.equal(resumed.read(reserve), 0)
  assert.equal(resumed.read(ref('Near', 'hp')), 6)
  assert.equal(resumed.read(ref('Far', 'hp')), 10)
  await resumed.close()
  const world = compileStreaming(streaming('Map', grid(meters(10)), chunk('bay', 0, 0, range))).open(
    memoryStore(),
  )
  read(await world.focus(0, 0))
  const bay = read(world.get('bay'))
  problem(bay.send('strike', arrows))
  assert.equal(read(bay.read(reserve)), 1)
  read(bay.send('strike', arrows, 'Far'))
  assert.equal(read(bay.read(ref('Far', 'hp'))), 6)
  read(await world.suspend())
})
