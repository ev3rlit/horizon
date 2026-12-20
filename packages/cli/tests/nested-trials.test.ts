import assert from 'node:assert/strict'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { component, entity, game, ref } from '../../../src/engine/composition/index.js'
import { compileTrials, seeds, trials } from '../../../src/engine/trials/index.js'
import { root } from './process.js'
import { opening } from './model-session.js'

const names = ['Rowan.Health.current', 'Rowan.Health.ratio', 'Mira.Health.current']
const hits = {
  through: 1,
  samples: [0.5],
  inputs: [{ at: 0.5, entity: 'Rowan', event: 'hit', value: { amount: 20 } }],
}
const create = ['create', 'trials', 'raid', '--game', 'game.yaml', '--stdin', '--signals']
test('repeated seeds and appended runs sample the selected fields without merging siblings or owners', async (t) => {
  const { run, dir } = await opening(t)
  await copyFile(
    root + 'docs/features/entity-modeling-language/examples/character/encounter.model.yaml',
    join(dir, 'game.yaml'),
  )
  const source = (await run(['compile', 'game', '-f', 'game.yaml'])).value
  const selected = [
    ref('Rowan', 'Health', 'current'),
    ref('Rowan', 'Health', 'ratio'),
    ref('Mira', 'Health', 'current'),
  ]
  const expected = trials(source, selected, seeds('raid', hits, 7, 3))
  const draft = (await run([...create, JSON.stringify(names), '--seeds', '[7,3]'], 0, hits)).value
  assert.deepEqual(draft, expected)
  await writeFile(join(dir, 'raid.json'), JSON.stringify(draft))
  const extended = (
    await run(
      [
        'compose',
        'trials',
        'quiet',
        '-f',
        'raid.json',
        '--with',
        '-',
        '--signals',
        '["Gate.Health.current"]',
      ],
      0,
      { through: 0 },
    )
  ).value
  assert.deepEqual(extended.signals, [...selected, ref('Gate', 'Health', 'current')])
  const direct = compileTrials(extended).run()
  assert.ok(direct.ok)
  const execute = ['run', 'trials', '--stdin']
  const report = (await run(execute, 0, extended)).value
  assert.deepEqual(report, direct.value)
  assert.ok(report[0].result.ok)
  assert.ok(report[2].result.ok)
  const { values, ticks } = report[0].result.value
  assert.deepEqual(ticks, [0, 500000, 1000000])
  assert.deepEqual(values, {
    'Rowan.Health.current': [120, 100, 100],
    'Rowan.Health.ratio': [0.8, 100 / 150, 100 / 150],
    'Mira.Health.current': [150, 150, 150],
    'Gate.Health.current': [100, 100, 100],
  })
  assert.deepEqual(report[2].result.value.values[names[0]], [120])
  assert.deepEqual((await run([...execute, '--workers', '2'], 0, extended)).value, report)
})

test('trial selection rejects spelling, missing fields, duplicate addresses and stored data without a trace', async (t) => {
  const { run, dir } = await opening(t)
  const model = game(
    entity(
      'Sword',
      component('Stock', {
        type: 'struct',
        fields: {
          quantity: { type: 'integer', default: 1 },
          label: { type: 'string', default: 'fine' },
        },
      }),
    ),
  )
  await writeFile(join(dir, 'game.yaml'), JSON.stringify(model))
  for (const [fields, code] of [
    [['Sword.Stock.quantity', 'Sword.Stock.quantity'], 'trial.duplicateSignal'],
    [['Sword.Stock.quality'], 'trial.signal'],
    [['Sword.Stock.label'], 'trial.signal'],
    [['Sword.Stock..label'], 'schema.invalid'],
    [['Sword'], 'schema.invalid'],
  ] as const) {
    const refused = await run([...create, JSON.stringify(fields)], 1, { through: 0 })
    assert.equal(refused.error.code, code)
    assert.equal(refused.observed, undefined)
    assert.equal(refused.locations, undefined)
    if (code === 'schema.invalid') assert.deepEqual(refused.error.path, ['arguments', 'signals', 0])
  }
})
