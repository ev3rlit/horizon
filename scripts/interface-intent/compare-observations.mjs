import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { coreHash } from './prepare.mjs'
import { base, controls, json } from './protocol.mjs'

// Compare archived builds without invoking the measurement driver or timing any operation.
const [stage, baseline, candidate] = process.argv.slice(2)
assert.ok(
  /^04b-[123]$/.test(stage) && baseline && candidate,
  'Expected stage, baseline core directory and candidate core directory',
)
async function compiler(root, digest) {
  assert.equal(coreHash(root), digest)
  return (await import(pathToFileURL(resolve(root, 'interface/index.js')).href)).compileInterface
}
const actualJs = json(resolve(base, stage, 'context.json')).build.off.js
const reference = await compiler(baseline, controls.sourceJs)
const compileInterface = await compiler(candidate, actualJs)

const spec = {
  target: 'Unit',
  clock: 'turn',
  fields: {
    hp: { meaning: 'health', unit: 'point' },
    cap: { meaning: 'health', unit: 'point' },
    stock: { meaning: 'stock', unit: 'item' },
  },
  actions: { use: { min: 1, max: 1, effects: ['change'] } },
  goal: { id: 'well', fields: ['hp', 'cap'], ratio: ['hp', 'cap'] },
}
const policies = [
  { subject: 'Ada', revision: 1, fields: ['hp', 'cap', 'stock'], actions: ['use'] },
  { subject: 'Ada', revision: 2, fields: ['hp', 'cap'], actions: [] },
  { subject: 'Bo', revision: 1, fields: ['stock'], actions: [] },
  { subject: 'Bo', revision: 2, fields: ['hp', 'cap'], actions: [] },
]

// Each trace has an initial publication and read, one refresh, then two reads after recovery.
function trace(plan, first, second, startHp, finalHp, event) {
  let hp = startHp,
    stock = 3,
    policy = first,
    commit = 1,
    timeUs = 0,
    pending = ''
  const owner = {
    run: 'same',
    generation: 1,
    reads: ['Unit.hp', 'Unit.cap'],
    access: () => policy,
    stamp: () => ({ commit, timeUs }),
    act: () => false,
    read(id) {
      if (id === 'hp' && pending === 'fail') throw Error('private')
      if (id === 'cap' && pending === 'revoke') policy = policies[2]
      if (id === 'cap' && pending === 'write') commit++
      return id === 'hp' ? hp : id === 'cap' ? 100 : stock
    },
    condition: () => hp >= 80 && timeUs < 10,
  }
  const port = plan.open(owner),
    out = []
  const stop = port.subscribe((view) => out.push(view))
  out.push(port.observe())
  // Change a non-goal field even when the stamp and the predicate inputs stay equal.
  stock--
  hp = finalHp
  policy = second
  pending = event
  if (event === 'commit') commit++
  if (event === 'clock') timeUs = 10
  port.refresh()
  pending = ''
  out.push(port.observe(), port.observe())
  stop()
  port.close()
  assert.equal(out.length, 5)
  assert.deepEqual(out[0], out[1])
  assert.deepEqual(out[3], out[4])
  if (second.fields.includes('hp') && ['fail', 'revoke', 'write'].includes(event)) {
    assert.equal(out[2].condition, null)
    assert.equal(out[2].goal, undefined)
    if (event !== 'fail') assert.deepEqual(out[2].values, {})
  }
  if (policy.fields.includes('hp')) {
    assert.equal(out[3].condition, finalHp >= 80 && event !== 'clock')
  }
  for (const view of out) {
    if (view.subject === 'Bo' && view.revision === 1) {
      assert.equal(view.condition, null)
      assert.equal(view.goal, undefined)
      assert.deepEqual(view.actions, {})
      assert.ok(Object.keys(view.values).every((key) => key === 'stock'))
    }
  }
  return out
}

const previous = reference(spec)
const current = compileInterface(spec)
const hpValues = [79, 80, 81]
const events = ['sameStamp', 'commit', 'clock', 'fail', 'revoke', 'write']
let count = 0,
  observations = 0
for (const from of policies)
  for (const to of policies)
    for (const start of hpValues)
      for (const end of hpValues)
        for (const event of events) {
          const args = [from, to, start, end, event]
          const expected = trace(previous, ...args)
          const actual = trace(current, ...args)
          assert.deepEqual(actual, expected, JSON.stringify(args))
          count++
          observations += actual.length
        }
assert.equal(count, 864)
console.log({ stage, count, observations, expectedJs: controls.sourceJs, actualJs })
