import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ui, type Definition } from 'everlight-engine/ui'
import { layoutFrame } from '@everlight/game-ui/portable'
import { tools, durability } from '@everlight/foundation/tools'
import { value } from '../examples/interface-intent/shop-network.js'

const digits = ui.define({
  kind: 'widget',
  id: 'digits',
  version: 1,
  inputs: { ratio: { type: 'ratio' } },
  body: ui.group('paint', [
    ui.rect('level', { coverage: ui.input('ratio') }),
    ui.icon('diamond', {
      points: [
        [0, 5],
        [5, 0],
        [10, 5],
        [5, 10],
      ],
    }),
    ui.text('digits', ui.input('ratio'), { bounds: { x: 16 } }),
  ]),
})
const identity = (id: string) => ({ id, kind: 'widget' as const, version: 1 })
const meter = ui.derive(
  ui.ref('everlight', 'meter', 1),
  identity('digitalMeter'),
  ui.replace(['body', 'fill'], ui.ref('project', 'digits', 1)),
)
const panel = ui.derive(
  ui.ref('everlight', 'durability', 1),
  identity('digitalPanel'),
  ui.replace(['body', 'display'], ui.ref('project', 'digitalMeter', 1)),
)
const catalog = { ...tools, project: [digits, meter, panel] }
function render(doc: Definition, current: number, max: number) {
  const actions: string[] = []
  const session = value(
    value(
      value(ui.compile(doc, catalog)).prepare({
        inputs: { amount: { current, max }, title: '내구도' },
        emit: (port) => actions.push(port),
      }),
    ).commit(),
  )
  try {
    const { items } = layoutFrame(session.read(), 320, 120)
    const controls = items.filter((item) => item.action)
    assert.equal(controls.length, 1)
    assert.equal(items.filter((item) => item.role === 'meter').length, 1)
    assert.deepEqual(actions, [])
    value(session.dispatch(controls[0].action!, 'activate'))
    assert.deepEqual(actions, ['inspect'])
    return items
  } finally {
    session.dispose()
  }
}
test('P0-B4 only the public fill changes, with a numeric reading and icon inside a working panel', () => {
  for (const [current, max] of [
    [0.75, 1],
    [75, 100],
  ]) {
    const original = render(durability, current, max)
    const custom = render(panel, current, max)
    for (const items of [original, custom])
      assert.equal(items.find((item) => item.key.endsWith('/level'))?.width, 240)
    assert.equal(original.filter((item) => item.kind === 'icon').length, 0)
    assert.equal(custom.filter((item) => item.kind === 'icon').length, 1)
    assert.equal(custom.find((item) => item.key.endsWith('/digits'))?.text, '0.75')
    assert.deepEqual(render(durability, current, max), original)
  }
  const compiled = value(ui.compile(digits, catalog))
  const invalid = compiled.prepare({ inputs: { ratio: 75 } })
  assert.equal(!invalid.ok && invalid.error.code, 'ui.range')
  const health = ui.define({
    ...identity('health'),
    inputs: { amount: { type: 'range', unit: 'health' } },
    body: ui.text('value', ui.input('amount', 'current')),
  })
  const mana = ui.define({
    ...identity('mana'),
    inputs: { amount: { type: 'range', unit: 'mana' } },
    body: ui.use('slot', ui.ref('project', 'health', 1), { amount: ui.input('amount') }),
  })
  const mismatch = ui.compile(mana, { project: [health] })
  assert.equal(!mismatch.ok && mismatch.error.code, 'ui.unit')
})
