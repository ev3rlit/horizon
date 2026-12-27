// Cross-check the standalone examples in clean Node processes. No benchmark or timer.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const root = new URL('../../', import.meta.url)
function run(...args) {
  const text = execFileSync(process.execPath, ['--import', 'tsx', ...args], {
    cwd: root,
    encoding: 'utf8',
  })
  return JSON.parse(text)
}

const recovery = run(
  '--input-type=module',
  '-e',
  "import { demoScout } from './examples/interface-intent/scout.ts'; console.log(JSON.stringify(demoScout()))",
)
const purchase = run(
  '--input-type=module',
  '-e',
  "import { demoShop } from './examples/interface-intent/shop.ts'; console.log(JSON.stringify(demoShop()))",
)
const together = run('examples/interface-intent/headless.ts')
assert.deepEqual(together, { recovery, purchase })
const direct = run('examples/interface-intent/direct.ts')
const probe = run('examples/interface-intent/headless.ts', 'probe')
for (const input of ['recovery', 'purchase']) {
  const { commit, reads, onCommit, afterReads, excess, records } = probe[input]
  assert.deepEqual([commit, reads, onCommit, afterReads, excess, records], [1, 8, 1, 1, 0, 2])
}

// Derive the expected states from direct.ts inputs before consulting any reported verdict.
const starts = [
  [40, 100, 1],
  [50, 100, 1],
  [50, 120, 1],
  [50, 100, 0],
]
assert.equal(direct.recovery.length, starts.length)
for (const [index, [hp, max, bottles]] of starts.entries()) {
  const { command, immediate, final } = direct.recovery[index]
  const used = Math.min(1, bottles)
  const healed = hp + 30 * used
  const expected = (value) => ({ hp: value, potions: bottles - used, satisfied: value * 5 >= max * 4 })
  assert.deepEqual(immediate, expected(healed))
  assert.deepEqual(final, expected(healed - 10))
  assert.equal(command.ok, used === 1)
  if (used)
    assert.deepEqual(
      command.value.outputs.map(({ name, value }) => [name, value]),
      [
        ['consumed', bottles - used],
        ['healed', healed],
      ],
    )
  else {
    assert.equal(command.error.code, 'empty')
    assert.equal(command.error.context.committed, false)
  }
}
assert.deepEqual(recovery.command, direct.recovery[1].command)
assert.deepEqual(recovery.plan.spent, { potions: 1, mana: 0 })
const [start, maxHp, initialBottles] = starts[1]
const used = initialBottles - recovery.immediate.values.potions
assert.equal(used, 1)
const health = [start, start + 30 * used, start + 30 * used - 10]
const met = health.map((hp) => 5 * hp >= 4 * maxHp)
assert.deepEqual([recovery.immediate.values.hp, recovery.final.values.hp], health.slice(1))
assert.deepEqual(
  recovery.evidence,
  met.map((condition, commit) => ({
    commit,
    timeUs: commit === 2 ? 1_000_000 : 0,
    condition,
  })),
)
assert.equal(recovery.reach, met.includes(true) ? 'met' : 'missed')
assert.equal(recovery.at, met.at(-1) ? 'met' : 'missed')

// Reconcile the live output and inventory with a single buy(2), not the claimed verdict.
assert.deepEqual(purchase.outputs, [2])
const units = purchase.outputs.reduce((sum, value) => sum + value, 0)
const debit = units * 4
const state = { stock: 8 - units, cash: 20 - debit, items: units }
assert.deepEqual(purchase.state, state)
assert.deepEqual(purchase.initial.observation.values, state)
assert.deepEqual(purchase.initial.result.effects, {
  'cash.debit': debit,
  'stock.remove': units,
  'items.add': units,
  'supplied.emit': 1,
})
assert.deepEqual(
  [purchase.initial.ledger.requests, purchase.initial.ledger.spent.coin],
  [purchase.outputs.length, debit],
)
assert.equal(purchase.initial.request.id, 'R1')
assert.equal(purchase.initial.receipt.result.ok, true)
assert.equal(purchase.initial.evaluation.verdict, 'met')
assert.deepEqual(
  [purchase.delayed, purchase.fresh],
  [
    { timeUs: 20000, sampleUs: 0, items: 0, cash: state.cash },
    { timeUs: 50000, sampleUs: 50000, items: units, cash: state.cash },
  ],
)
assert.equal(purchase.confirmed, 'applied')
assert.deepEqual(direct.purchase, {
  state,
  outputs: [units],
  receipt: purchase.initial.receipt,
  frames: [purchase.delayed, purchase.fresh],
})

for (const stage of ['04a', '04b-1']) {
  const file = new URL('docs/measurements/interface-intent/bound/' + stage + '/context.json', root)
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(direct, saved.direct)
  assert.deepEqual(together, saved.demo)
}
console.log('Recovery and purchase agree in isolation, together, and with both archived controls.')
