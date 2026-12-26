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
  else assert.equal(command.error.code, 'empty')
}
assert.deepEqual(recovery.command, direct.recovery[1].command)
assert.deepEqual(recovery.plan.spent, { potions: 1, mana: 0 })
assert.deepEqual([recovery.immediate.values.hp, recovery.final.values.hp], [50 + 30, 50 + 30 - 10])
assert.deepEqual([recovery.reach, recovery.at], ['met', 'missed'])

const units = 2
const debit = units * 4
const state = { stock: 8 - units, cash: 20 - debit, items: units }
assert.deepEqual(purchase.state, state)
assert.deepEqual(purchase.initial.observation.values, state)
assert.deepEqual(purchase.outputs, [units])
assert.deepEqual([purchase.initial.ledger.requests, purchase.initial.ledger.spent.coin], [1, debit])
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
  const file = new URL('docs/measurements/interface-intent/' + stage + '/context.json', root)
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(direct, saved.direct)
  assert.deepEqual(together, saved.demo)
}
console.log('Recovery and purchase agree in isolation, together, and with both archived controls.')
