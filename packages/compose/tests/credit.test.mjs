import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, game, records, rows } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  gameplay,
  gameplayPorts,
  attributeSet,
  contribution,
} from 'everlight-engine/gameplay'
import { compose, command, credit, lower } from '@everlight/compose'

test('credit changes only the GAS base under a temporary contribution, including after restore', () => {
  const abilities = AbilityRuntime.processor()
  const ledger = rows.rules(
    records('Ledger', 1, z.strictObject({ id: z.int() })),
    gameplayPorts(abilities),
  )
  const program = lower(
    compose(
      command('award', true, credit('Account', 'Funds', 5)),
      command('cap', true, credit('Account', 'Funds', 7, 105)),
      command('spend', true, credit('Account', 'Funds', -3)),
    ),
  )
  const plan = compileGame(
    game(
      gameplay({
        definitions: [
          attributeSet('Wallet', { id: 'Funds', base: 98, min: 0 }),
          contribution('Temporary', 'Funds', 10, { duration: 1 }),
        ],
        actors: [{ id: 'Account', attributes: ['Wallet'] }],
      }),
      ledger.declare({ id: 1 }, program),
    ),
    { processors: [abilities, ledger] },
  )
  const original = plan.create()
  const account = (run) => run.processor(abilities).actor('Account')
  try {
    const actor = account(original)
    assert.equal(actor.apply('Temporary').status, 'Succeeded')
    assert.equal(actor.read('Funds'), 108)
    assert.ok(original.processor(ledger).command('award'))
    assert.equal(actor.readBase('Funds'), 103)
    assert.equal(actor.read('Funds'), 113)
    const copy = plan.restore(JSON.parse(JSON.stringify(original.snapshot())))
    try {
      assert.ok(copy.processor(ledger).command('cap'))
      assert.equal(account(copy).read('Funds'), 115)
      assert.ok(copy.processor(ledger).command('spend'))
      copy.advanceToTick(1_100_000)
      original.advanceToTick(1_100_000)
      assert.equal(account(copy).read('Funds'), 102)
      assert.equal(actor.read('Funds'), 103)
    } finally {
      copy.dispose()
    }
  } finally {
    original.dispose()
  }
})
