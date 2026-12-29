import assert from 'node:assert/strict'
import test from 'node:test'
import {
  P,
  field,
  integerInput,
  chance,
  game,
  entity,
  component,
  when,
  event,
  emit,
  increment,
  rule,
} from 'everlight-engine/composition'
import { compileWorlds } from 'everlight-engine/worlds'
import {
  recordAuthoringReplay,
  replayAuthoring,
  traceAuthoringCause,
  type AuthoringObservation,
} from '../../packages/engine/src/continuous/replay.js'
import { setup, world, run } from '../../packages/rendering/tests/host-kit.ts'
import { boxMesh } from '@everlight/rendering/host'

const plan = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'room',
      game: game(
        entity('Other', component('seen', 0), when(event('h'), increment('seen', 1))),
        entity(
          'Door',
          component('open', 0),
          rule('use', when(event('u'), increment('open', 1), emit('d'))),
          rule(
            'roll',
            when(event('ack', field('ok', integerInput(0, 1))), chance(P(0.5), increment('open', 1))),
          ),
        ),
      ),
    },
  ],
})
function record() {
  const x = plan.create(),
    a = x.instantiate('room', 'A', 7)
  x.start(a)
  x.pause(a)
  x.step(a, 119)
  const outputs: string[] = []
  x.subscribe(a, ({ output }) => outputs.push(output.name))
  const r = recordAuthoringReplay(x, a)
  x.post(a, 'u')
  x.post(a, 'h')
  x.step(a)
  r.sample()
  x.post(a, 'ack', { ok: 1 })
  x.step(a)
  r.sample()
  return { x, a, outputs, tape: r.finish() }
}

test('T22 | inputs replay once, only observed links explain an upload, missing u diverges at 120', async () => {
  const { x, a, outputs, tape } = record()
  const original = x.snapshot(a)
  const replay = replayAuthoring(plan, tape)
  assert.equal(replay.grade, 'exact')
  assert.equal(replay.matched, true)
  assert.deepEqual(
    replay.trace.filter((t) => t.kind !== 'lifecycle').map((t) => t.name),
    ['u', 'h', 'd', 'ack'],
  )
  assert.deepEqual(
    replay.result.requests.map((r) => r.output.name),
    ['d'],
  )
  assert.deepEqual(replay.result.snapshot.simulation, original.simulation)
  const { view, renderer, device } = setup({ sharedVertices: { scope: 'lab', quality: 'full' } })
  const viewport = await view()
  run(viewport)
  device.clear()
  const events: AuthoringObservation[] = []
  const note = (id: string, parent?: string, submission?: number) => {
    events.push({
      id,
      step: 120,
      order: events.length,
      run: 'comparison',
      kind: submission ? 'submission' : 'event',
      parent,
      submission,
    })
  }
  for (const t of replay.trace.filter((t) => t.kind === 'input' && t.tick === 1983333)) note(t.name)
  for (const { output } of replay.result.requests) {
    if (output.name !== 'd' || output.rule !== 'Door#use') continue
    note('d', 'u')
    await viewport.update({ world: world('world', { revision: 2, meshes: [boxMesh('box', 4.8)] }) })
    note('i', 'd')
    run(viewport)
    const upload = device.commands.find(
      (c) => c.kind === 'writeBuffer' && c.buffer.includes('scene.vertices'),
    )
    const submit = device.commands.find((c) => c.kind === 'submit')
    assert.ok(upload && submit?.kind === 'submit')
    note('g', 'i', submit.frame)
  }
  renderer.dispose()
  const path = ['u', 'd', 'i', 'g']
  assert.deepEqual(
    events.filter((t) => t.id !== 'h').map((t) => t.id),
    path,
  )
  assert.deepEqual(
    traceAuthoringCause(events, path).map((r) => r.relation),
    ['recorded', 'recorded', 'recorded'],
  )
  assert.equal(traceAuthoringCause(events, ['h', 'd'])[0].relation, 'adjacent')
  assert.equal(
    traceAuthoringCause(
      events.map((e) => (e.id === 'g' ? { ...e, parent: undefined } : e)),
      path,
    )[2].relation,
    'adjacent',
  )
  assert.equal(
    traceAuthoringCause(
      events.map((e) => (e.id === 'g' ? { ...e, run: 'other' } : e)),
      path,
    )[2].relation,
    'unknown',
  )
  const comparison = replayAuthoring(plan, tape, [{ index: 0, omit: true }])
  assert.equal(comparison.grade, 'conditional')
  assert.deepEqual(comparison.difference, { step: 120, reason: 'input' })
  assert.deepEqual(comparison.result.requests, [])
  assert.deepEqual(outputs, ['d'])
  assert.deepEqual(x.snapshot(a), original)
  x.close()
})

test('P2-02 | missing observations downgrade the incident and never replay derived outputs', () => {
  const { x, a, outputs, tape } = record()
  const copy = JSON.parse(JSON.stringify(tape)) as typeof tape
  const first = replayAuthoring(plan, copy)
  assert.equal(first.grade, 'exact')
  assert.equal(first.matched, true)
  assert.deepEqual(first.result.snapshot.simulation.streams, x.snapshot(a).simulation.streams)
  assert.equal(first.result.snapshot.simulation.streams.length, 1)
  copy.replay!.inputs.pop()
  assert.deepEqual(replayAuthoring(plan, copy), { grade: 'review', reason: 'input' })
  const replaced = replayAuthoring(plan, copy, [{ index: 2, value: { ok: 1 } }])
  assert.equal(replaced.grade, 'conditional')
  assert.equal(replaced.matched, true)
  assert.deepEqual(replaced.replacements, [{ index: 2, step: 121, event: 'ack', action: 'replace' }])
  assert.equal(replaced.result.requests.length, 1)
  assert.deepEqual(
    replayAuthoring(plan, { ...copy, initial: undefined }, [{ index: 2, value: { ok: 1 } }]),
    { grade: 'review', reason: 'snapshot' },
  )
  assert.deepEqual(outputs, ['d'])
  x.close()
})
