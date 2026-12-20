import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { component, entity, frequency, game, ref } from '../../../src/engine/composition/index.js'
import {
  bind,
  cadence,
  compileSignals,
  compileSignalsResult,
  inlet,
  signal,
  signals,
} from '../../../src/engine/signals/index.js'
import { normalized } from '../../../src/engine/units/index.js'
import { opening } from './model-session.js'

const Level = component('Level', {
  type: 'struct',
  fields: {
    base: { type: 'number', default: 0.8, min: 0, max: 1 },
    current: { type: 'number', default: 0.5, min: 0, max: 1 },
    locked: { type: 'number', default: 0.1, immutable: true },
    ratio: { type: 'number', computed: ref('Level', ['current']) },
  },
})
const Meter = entity('Meter', Level)
const source = game(entity('A', Meter), entity('B', Meter))
const tick = cadence('tick', frequency(2))
const terminal = (id: string, direction: string) => [
  'create',
  'port',
  id,
  '--direction',
  direction,
  '--cadence',
  'tick',
  '--frequency',
  '2',
  '--stdin',
]
const expected = (from: string, to: string) =>
  bind(
    inlet(ref('B', 'Level', to), normalized(), tick),
    signal(ref('A', 'Level', from), normalized(), tick),
  )

test('typed signal endpoints connect inherited fields independently through the public compiler', async (t) => {
  const { dir, run } = await opening(t)
  await writeFile(join(dir, 'meters.json'), JSON.stringify(source))
  async function wire(from: string, to: string) {
    const input = (await run(terminal('B.Level.' + to, 'input'), 0, normalized())).value
    const output = (await run(terminal('A.Level.' + from, 'output'), 0, normalized())).value
    await writeFile(join(dir, 'input.json'), JSON.stringify(input))
    const result = (await run(['connect', 'port', '--stdin', '--target', 'input.json'], 0, output)).value
    assert.deepEqual(result, expected(from, to))
    return result
  }
  const create = ['create', 'signals', 'Bridge', '--game', 'meters.json', '--stdin']
  const first = (await run(create, 0, await wire('current', 'base'))).value
  await writeFile(join(dir, 'first.json'), JSON.stringify(first))
  const wired = (
    await run(
      ['compose', 'signals', '-f', 'first.json', '--with', '-'],
      0,
      await wire('base', 'current'),
    )
  ).value
  const bridge = signals('Bridge', source, expected('current', 'base'), expected('base', 'current'))
  assert.deepEqual(wired, bridge)
  const plan = compileSignals(bridge)
  const model = plan.game.create()
  model.advanceTo(1)
  const report = (await run(['simulate', 'signals', '--stdin', '--at', '1s'], 0, wired)).value
  assert.deepEqual(report.links, plan.links)
  assert.deepEqual(
    report.links.map(({ source, target }: { source: string; target: string }) => [source, target]),
    [
      ['A.Level.current', 'B.Level.base'],
      ['A.Level.base', 'B.Level.current'],
    ],
  )
  for (const [field, value] of [
    ['base', 0.5],
    ['current', 0.8],
    ['ratio', 0.8],
    ['locked', 0.1],
  ] as const) {
    assert.equal(model.read(ref('B', 'Level', field)), value)
    assert.equal(report.state.values['B.Level.' + field], value)
  }
  for (const to of ['locked', 'ratio', 'missing']) {
    const linked = compileSignalsResult(signals('Bridge', source, expected('current', to)))
    assert.ok(!linked.ok)
    const denied = (await run(create, 1, await wire('current', to))).error
    assert.equal(denied.code, linked.error.code)
    assert.deepEqual(denied.path, linked.error.path)
    if (to !== 'missing') assert.equal(denied.code, 'signal.readOnly')
  }
})
