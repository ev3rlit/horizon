import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileContexts,
  set,
  read,
  call,
  literal,
  select,
  type ContextProgram,
} from '../src/engine/context'
import { memoryStore } from '../src/engine/persistence'
import { asIssue, type Result } from '../src/engine/result'

const program: ContextProgram = {
  version: 1,
  inputs: [
    {
      id: 'game.difficulty',
      type: 'number',
      default: 1,
      integer: true,
      min: 1,
      max: 3,
      authority: ['server'],
      scopes: ['game'],
      boundary: 'tick',
      persistence: 'simulation',
    },
    {
      id: 'locale.language',
      type: 'string',
      default: 'ko-KR',
      choices: ['ko-KR', 'en-US', 'ja-JP'],
      persistence: 'profile',
    },
    {
      id: 'ui.scale',
      type: 'number',
      unit: 'ratio',
      default: 1,
      min: 0.75,
      max: 2,
      persistence: 'profile',
    },
    { id: 'debug', type: 'boolean', default: false },
  ],
  derived: [
    { id: 'rules.factor', type: 'number', value: read('game.difficulty'), boundary: 'tick' },
    {
      id: 'ui.size',
      type: 'number',
      unit: 'px',
      value: call('times', literal(16, 'px'), read('ui.scale')),
    },
    {
      id: 'ui.bonus',
      type: 'number',
      value: select(read('locale.language'), { 'en-US': literal(10) }, literal(0)),
    },
  ],
}
const contexts = compileContexts(program)
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

test('a local profile restores explicit preferences into a new player without preview, transient or simulation state', async () => {
  const storage = memoryStore()
  const runtime = contexts.create()
  const play = runtime.open({ id: 'play', kind: 'player' })
  play.apply([set('locale.language', 'ja-JP'), set('ui.scale', 1), set('debug', true)])
  runtime.open({
    id: 'preview',
    kind: 'preview',
    parent: 'play',
    values: { 'locale.language': 'en-US' },
  })
  const profile = play.profile()
  const slot = 'profiles/Ada'
  assert.equal(value(await storage.write(slot, 0, JSON.stringify(profile))), 1)
  runtime.dispose()
  const stored = JSON.parse(value(await storage.read(slot))!.text)
  assert.deepEqual(stored, {
    kind: 'everlight.contextProfile',
    version: 1,
    values: { 'locale.language': 'ja-JP', 'ui.scale': 1 },
  })
  const fresh = contexts.create()
  const parent = fresh.open({ id: 'project', values: { 'ui.scale': 1.5 } })
  const player = fresh.open({ id: 'newPlay', parent: parent.id, kind: 'player' }, { profile: stored })
  assert.equal(fresh.stats().subscriptions, 0)
  assert.equal(player.read('ui.size'), 16)
  assert.equal(player.inspect('ui.scale').provider, 'newPlay')
  assert.equal(player.read('locale.language'), 'ja-JP')
  assert.equal(player.read('debug'), false)
  const before = fresh.snapshot()
  for (const [key, data, code] of [
    ['game.difficulty', 3, 'context.profile'],
    ['ui.size', 80, 'context.profile'],
    ['debug', true, 'context.profile'],
    ['ui.scale', 4, 'context.range'],
  ] as const) {
    const profile = { ...stored, values: { ...stored.values, [key]: data } }
    assert.throws(
      () => fresh.open({ id: 'other', kind: 'game' }, { profile }),
      (error) => {
        assert.deepEqual(asIssue(error).path, ['profile', 'values', key])
        return asIssue(error).code === code
      },
    )
    assert.deepEqual(fresh.snapshot(), before)
  }
  fresh.dispose()
})
