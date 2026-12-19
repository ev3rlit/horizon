import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  at,
  compileGame,
  emit,
  entity,
  fail,
  game,
  onError,
  recover,
  reject,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { compilePersistence, memoryStore, persistence } from '../../../src/engine/persistence/index.js'
import { reviewSource } from '../../../src/studio/source-review.js'
import { project, pin } from './sessions.js'

async function checkpoint() {
  const plan = compileGame(
    game(
      entity(
        'Tower',
        when(at(seconds(1)), emit('warning')),
        when(
          at(seconds(2)),
          recover(reject('sensor.frozen'), onError('sensor.frozen', fail('heat.offline'))),
        ),
      ),
    ),
  )
  const run = plan.create()
  const policy = compilePersistence(persistence('signal.tower', 1), memoryStore())
  try {
    run.advanceTo(0.5)
    assert.ok((await policy.save('am', run)).ok)
  } finally {
    run.dispose()
  }
  const result = await policy.load('am')
  assert.ok(result.ok)
  return result.value
}
test('a resumed game failure keeps the partial outputs, cause and the Studio selection for each branch', async (t) => {
  const { call, dir } = await project(t)
  const save = await checkpoint()
  for (const [kind, value] of [
    ['save', save],
    ['snapshot', save.snapshot],
  ] as const) {
    const name = kind + '.json'
    const text = JSON.stringify(value, null, 2)
    await writeFile(join(dir, name), text)
    const inspect = ['inspect', kind, '-f', name, '--trace']
    const before = call(inspect).value
    assert.equal(before.state.time, 0.5)
    assert.equal(before.outputs.length, 0)
    for (const [through, code] of [
      [0.1, 'runtime.time'],
      [2, 'heat.offline'],
    ] as const) {
      const reference = reviewSource({ name, format: 'json', text, through })
      assert.ok(!reference.ok)
      const result = call([...inspect, '--at', String(through) + 's'], 1)
      assert.equal(result.error.code, code)
      assert.deepEqual(result.error, reference.error)
      assert.deepEqual(result.locations, reference.locations)
      if (through === 2) {
        assert.equal(result.observed.outputs[0].name, 'warning')
        assert.equal(result.error.cause.code, 'sensor.frozen')
        for (const location of result.locations)
          assert.ok(text.slice(location.start.offset, location.end.offset).includes(location.code))
      } else {
        assert.equal(result.observed.state.time, 0.5)
        assert.equal(result.error.context.currentTick, 500000)
      }
    }
    assert.equal(await readFile(join(dir, name), 'utf8'), text)
  }
})
test('save diagnostics distinguish the outer revision, the checkpoint cursor and a separate rollback file', async (t) => {
  const { call, dir } = await project(t)
  const save = await checkpoint()
  const start = call(['import', 'session', 'summit', '--stdin'], 0, JSON.stringify(save)).value
  const name = 'invalid.yaml'
  for (const [value, source] of [
    [{ ...save, revision: 0 }, ['revision']],
    [{ ...save, snapshot: { ...save.snapshot, cursor: 77 } }, ['snapshot', 'cursor']],
  ] as const) {
    const text = stringify(value)
    await writeFile(join(dir, name), text)
    const expected = reviewSource({ name, text, format: 'yaml' })
    assert.ok(!expected.ok)
    for (const args of [
      ['validate', 'save'],
      ['inspect', 'save'],
      ['import', 'session', 'other'],
    ]) {
      const result = call([...args, '-f', name], 1)
      assert.deepEqual(result.locations, expected.locations)
      assert.deepEqual(result.locations[0].source, source)
    }
  }
  const changed = JSON.stringify({ ...save.snapshot, cursor: 91 })
  await writeFile(join(dir, 'past.json'), changed)
  const issue = call(['rollback', 'session', 'summit', '-f', 'past.json', ...pin(start.revision)], 1)
  assert.equal(issue.error.code, 'snapshot.invalid')
  assert.equal(issue.observed.applied, false)
  assert.equal(issue.locations[0].file, 'past.json')
  assert.deepEqual(issue.locations[0].source, ['cursor'])
  assert.deepEqual(call(['inspect', 'session', 'summit']).value.state, start.state)
})
