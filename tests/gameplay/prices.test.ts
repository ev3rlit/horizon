import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  gameplay,
  type Result,
} from '../../packages/engine/src/gameplay/index.js'

const ok = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) assert.fail(JSON.stringify(r))
  return r.value
}
const mod = AbilityRuntime.processor()
const options = { processors: [mod] }
const store = attributeSet(
  'Supplies',
  { id: 'Wood', base: 5, min: 0 },
  { id: 'Ore', base: 4, min: 0 },
  { id: 'Coal', base: 2, min: 0 },
)
const mill = (key = 'Finish', coal = 'Coal') =>
  gameplay({
    profiles: ['gas.bonus-then-base'],
    actors: [{ id: 'Mill', attributes: ['Supplies'], grants: ['Build'] }],
    definitions: [
      store,
      cast(
        'Build',
        {
          costs: [
            { attribute: 'Wood', amount: 3 },
            { attribute: 'Ore', amount: 1, payment: key },
            { attribute: 'Ore', amount: 2, payment: key },
            { attribute: coal, amount: 2, payment: key },
          ],
          compensation: {
            kind: 'CompensationPolicy',
            id: 'gas.restore-contributions',
            version: 1,
            parameters: {},
          },
        },
        { op: 'commit', key: 'Start', parts: ['Cost'] },
        { op: 'wait', until: { mode: 'any', conditions: [{ kind: 'event', tag: 'Next' }] } },
        { op: 'commit', key: 'Finish', parts: ['Cost'] },
        {
          op: 'wait',
          until: {
            mode: 'any',
            conditions: [
              { kind: 'delay', seconds: 1 },
              { kind: 'event', tag: 'Abort' },
            ],
          },
          interrupt: [1],
          refund: 'Finish',
        },
      ),
    ],
  })
const plan = compileGame(mill(), options)
test('the base price gates entry and later prices replace the whole basket atomically', () => {
  const run = plan.create(),
    actor = run.processor(mod).actor('Mill')
  const grant = actor.readGrants()[0]
  ok(actor.setBase('Wood', 2))
  assert.equal(actor.tryActivate(grant).failures[0].code, 'InsufficientResource')
  ok(actor.setBase('Wood', 5))
  ok(actor.setBase('Coal', 1))
  ok(actor.tryActivate(grant))
  assert.equal(actor.read('Wood'), 2)
  ok(actor.send({ tag: 'Next' }))
  assert.deepEqual([actor.read('Wood'), actor.read('Coal'), actor.read('Ore')], [2, 1, 4])
  assert.equal(actor.resourcesInUse().active, 0)
  run.dispose()
})
test('the restored receipt compensates only the interrupted basket, including repeated costs', () => {
  const run = plan.create(),
    actor = run.processor(mod).actor('Mill')
  const handle = ok(actor.tryActivate(actor.readGrants()[0]))
  ok(actor.send({ tag: 'Next' }))
  assert.deepEqual([actor.read('Wood'), actor.read('Coal'), actor.read('Ore')], [2, 0, 1])
  assert.deepEqual(
    ok(actor.getReceipt(handle, 'Finish')).costs.map((c) => [c.attribute, c.baseSpent]),
    [
      ['Ore', 3],
      ['Coal', 2],
    ],
  )
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  run.dispose()
  const copy = plan.restore(saved),
    resumed = copy.processor(mod).actor('Mill')
  ok(resumed.send({ tag: 'Abort' }))
  copy.advanceTo(2)
  assert.deepEqual([resumed.read('Wood'), resumed.read('Coal'), resumed.read('Ore')], [2, 2, 4])
  assert.equal(resumed.resourcesInUse().active, 0)
  copy.dispose()
})
test('the linked program rejects unreachable prices and checks all future resources', () => {
  for (const name of ['Wood', 'Ore', 'Coal']) {
    assert.ok(plan.processors[0].reads.includes(name))
    assert.ok(plan.processors[0].writes.includes(name))
  }
  for (const [data, code] of [
    [mill('Lost'), 'UnknownPayment'],
    [mill('Finish', 'Stone'), 'MissingAttribute'],
  ] as const) {
    const out = compileGameResult(data, options)
    assert.ok(!out.ok)
    assert.equal(out.error.code, 'gameplay.' + code)
  }
})
