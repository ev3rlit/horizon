// Run at repository root with node --import tsx docs/features/live-authoring/verification/02/baseline.probe.mjs
// Existing public APIs only. This probe never migrates live state between game plans.
import assert from 'node:assert/strict'
import {
  game,
  functions,
  lambda,
  partial,
  invoke,
  multiply,
  entity,
  component,
  derive,
  ref,
  when,
  event,
  increment,
  payload,
  compileGame,
  compareGames,
  add,
  set,
  createGameCompiler,
} from 'everlight-engine/composition'
import { declarationWriter, declarationReader } from 'everlight-engine/authoring'

const scaled = lambda(['amount', 'rate'], ({ amount, rate }) => multiply(amount, rate))
const critical = partial(
  lambda(['rate', 'amount'], ({ rate, amount }) => invoke('scaled', amount, rate)),
  2,
)
const source = game(
  functions({ scaled, critical }),
  entity(
    'Hero',
    component('hp', 100),
    derive('power', invoke('critical', ref('hp'))),
    when(event('hit'), increment('hp', multiply(-1, invoke('critical', payload())))),
  ),
)
const original = compileGame(source)

const hp = ref('Hero', 'hp')
const power = ref('Hero', 'power')
const read = (run) => [run.read(hp), run.read(power)]
const owned = compileGame(
  game(
    entity(
      'Hero',
      component('hp', 100),
      when(event('trainingHealth'), set('hp', payload())),
      when(event('damage'), increment('hp', multiply(-1, payload()))),
    ),
  ),
)
const training = owned.create()
training.send('trainingHealth', 75)
assert.equal(training.read(hp), 75)
training.send('damage', 10)
assert.equal(training.read(hp), 65)
assert.equal(owned.create().read(hp), 100)
console.log('LR06 local events 100 -> 75 -> 65, fresh 100')

const roots = [
  ['entities', 0, 'components', 1, 'value'],
  ['entities', 0, 'rules', 0, 'effects', 0, 'value', 'right'],
]
for (const path of roots) {
  const at = original.declarationOf(path)
  assert.deepEqual(at.path, ['functions', 'scaled', 'body'])
  assert.deepEqual(at.calls, [path, ['functions', 'critical', 'body']])
}

for (const variant of ['bound', 'body']) {
  const compiler = createGameCompiler()
  const { plan } = compiler.compile(source)
  const active = plan.create()
  active.send('hit', 10)
  assert.deepEqual(read(active), [80, 160])
  const saved = active.snapshot()
  const changed = structuredClone(plan.ir)
  if (variant === 'bound') changed.functions.critical.bound.rate = 3
  else
    changed.functions.scaled = lambda(['amount', 'rate'], ({ amount, rate }) =>
      multiply(amount, add(rate, 1)),
    )

  const { plan: next, report } = compiler.compile(changed)
  assert.deepEqual(report.compiled, [{ id: 'Hero#0', reason: 'contract' }])
  const restore = next.tryRestore(saved)
  assert.equal(restore.ok, false)
  assert.equal(restore.error.code, 'snapshot.plan')
  const name = variant === 'bound' ? 'critical' : 'scaled'
  const unsupported = active.edit({ kind: 'replaceFunction', name, value: changed.functions[name] })
  assert.equal(unsupported.ok, false)
  assert.equal(unsupported.error.code, 'schema.invalid')
  assert.deepEqual(active.snapshot(), saved)
  for (const run of [active, plan.restore(saved)]) {
    run.send('hit', 10)
    assert.deepEqual(read(run), [60, 120])
  }

  for (const format of ['json', 'yaml']) {
    const exported = declarationWriter(format)(next.ir)
    assert.ok(exported.ok)
    const fresh = declarationReader(compileGame)[format](exported.value)
    assert.deepEqual(fresh.ir, next.ir)
    assert.ok(compareGames(next, fresh).equal)
    for (const [damage, after] of [
      [10, [70, 210]],
      [7, [79, 237]],
    ]) {
      const run = fresh.create()
      assert.deepEqual(read(run), [100, 300])
      run.send('hit', damage)
      assert.deepEqual(read(run), after)
    }
  }
  console.log(
    variant,
    '2 callers, contract, snapshot.plan, schema.invalid, unchanged 60/120, fresh JSON+YAML 70/210 and 79/237',
  )
}
