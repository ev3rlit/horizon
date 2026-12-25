import test from 'node:test'
import assert from 'node:assert/strict'
import { compileGame, compileGameResult } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  gameplay,
  effect,
  query,
  type GameplayContent,
  type Result,
  type ExecutionReport,
} from '../../packages/engine/src/gameplay/index.js'

const mod = AbilityRuntime.processor()
const options = { processors: [mod] }
const range = { radius: 5, relation: 'enemy' } as const
const body = (side: string, x: number | string) => ({
  center: [x, 0, 0] as const,
  radius: 0.5,
  side,
  alive: 'Health',
})
const actors = [
  { id: 'Mage', attributes: ['Stats'], body: body('gold', 3), grants: ['Burst'] },
  { id: 'Aim', attributes: ['Stats'], body: body('red', 10) },
  { id: 'East', attributes: ['Stats'], body: body('red', 'X') },
  { id: 'West', attributes: ['Stats'], body: body('red', 4.5) },
  { id: 'Friend', attributes: ['Stats'], body: body('gold', 10) },
  { id: 'Out', attributes: ['Stats'], body: body('red', 15.501) },
  { id: 'Fallen', attributes: ['Stats'], body: body('red', 10) },
  { id: 'Retired', attributes: ['Stats'], body: body('red', 10) },
  { id: 'Offstage', attributes: ['Stats'] },
]
const definitions = [
  attributeSet(
    'Stats',
    { id: 'Health', base: 100, min: 0 },
    { id: 'X', base: 15.5 },
    { id: 'Fuel', base: 20 },
  ),
  contribution('Wave', 'Health', -17, { assetTags: ['Water'] }),
  effect('Shelter', { durationType: 'Infinite', immunity: query({ op: 'Any', tags: ['Water'] }) }),
  cast(
    'Burst',
    { costs: [{ attribute: 'Fuel', amount: 5 }] },
    { op: 'commit', key: 'Once' },
    { op: 'wait', until: { mode: 'all', conditions: [{ kind: 'delay', seconds: 1 }] } },
    { op: 'apply', effect: 'Wave', to: 'target', area: range, onDenied: 'skip' },
  ),
]
const plan = compileGame(gameplay({ actors, definitions }), options)
const ok = <T>(r: Result<T>) => {
  assert.equal(r.status, 'Succeeded')
  assert.deepEqual(r.notificationErrors, [])
  return r.value
}
const save = (run: ReturnType<typeof plan.create>) => JSON.parse(JSON.stringify(run.snapshot()))
test('a preview is read-only, closed at contact and stable for ties; the hit re-queries moved and retired actors', () => {
  const run = plan.create(),
    api = run.processor(mod)
  const mage = api.actor('Mage'),
    aim = api.actor('Aim')
  const east = api.actor('East'),
    west = api.actor('West')
  ok(api.actor('Fallen').setBase('Health', 0))
  ok(api.actor('Retired').dispose())
  const before = save(run)
  const hits = api.selectArea(mage, aim, range)
  assert.deepEqual(hits.targets, [aim.id, east.id, west.id])
  assert.deepEqual(api.selectArea(mage, aim, { ...range, limit: 2 }).targets, [aim.id, east.id])
  assert.deepEqual(api.selectArea(mage, aim, { ...range, relation: 'ally' }).targets, [
    api.actor('Friend').id,
  ])
  assert.deepEqual(save(run), before)
  ok(mage.tryActivate(mage.readGrants()[0], aim, { combat: { hit: hits.hits[0] } }))
  run.advanceTo(0.75)
  const resumed = plan.restore(save(run))
  assert.throws(() => resumed.processor(mod).selectArea(mage, aim, range), /InvalidSource/)
  for (const branch of [run, resumed]) {
    const r = branch.processor(mod),
      reports: ExecutionReport[] = []
    ok(r.actor('East').setBase('X', 16))
    for (const id of ['Aim', 'West'])
      ok(
        r.actor(id).observe((n) => {
          if (n.tag === 'Executed') reports.push(n.payload as ExecutionReport)
        }),
      )
    branch.advanceTo(1)
    assert.deepEqual(
      reports.map((x) => [x.targetId, x.combat?.hit?.targetId]),
      [
        [aim.id, aim.id],
        [west.id, west.id],
      ],
    )
    for (const id of ['Aim', 'West']) assert.equal(r.actor(id).read('Health'), 83)
    for (const id of ['Friend', 'Out', 'East', 'Mage', 'Offstage'])
      assert.equal(r.actor(id).read('Health'), 100)
    assert.equal(r.actor('Mage').read('Fuel'), 15)
  }
  assert.deepEqual(save(run), save(resumed))
  resumed.dispose()
  run.dispose()
})

test('an actor with no body cannot absorb the cost, immunity skips only one receiver', () => {
  const run = plan.create(),
    api = run.processor(mod),
    mage = api.actor('Mage'),
    grant = mage.readGrants()[0]
  const refused = mage.tryActivate(grant, api.actor('Offstage'))
  assert.equal(refused.failures[0].code, 'MissingBody')
  assert.equal(mage.read('Fuel'), 20)
  ok(api.actor('Aim').apply('Shelter'))
  ok(mage.tryActivate(grant, api.actor('Aim')))
  run.advanceTo(1)
  assert.equal(api.actor('Aim').read('Health'), 100)
  assert.equal(api.actor('East').read('Health'), 83)
  assert.equal(api.actor('West').read('Health'), 83)
  run.dispose()
})
test('area operands, body bindings and their attribute read dependencies are linked before play', () => {
  const reads = plan.processors[0].reads
  for (const key of ['X', 'Health', 'Target.Body']) assert.ok(reads.includes(key))
  const invalid = (data: GameplayContent, code: string, suffix: (number | string)[]) => {
    const result = compileGameResult(gameplay(data), options)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'gameplay.' + code)
    assert.deepEqual(result.error.path.slice(-suffix.length), suffix)
  }
  invalid(
    { definitions, actors: [{ ...actors[0], body: body('gold', 'Unknown') }] },
    'MissingAttribute',
    ['body', 'center', 0],
  )
  invalid(
    { definitions, actors: [{ id: 'Reader', attributes: ['Stats'], grants: ['Burst'] }] },
    'MissingBody',
    ['grants', 0],
  )
  invalid(
    { definitions: [...definitions, cast('Oops', {}, { op: 'apply', effect: 'Wave', area: range })] },
    'MissingCenter',
    ['steps', 0, 'to'],
  )
  invalid(
    {
      definitions: [
        ...definitions,
        cast('Oops', {}, { op: 'apply', effect: 'Wave', area: { ...range, radius: -1 }, to: 'owner' }),
      ],
    },
    'InvalidProgram',
    ['steps', 0, 'area', 'radius'],
  )
})
