import assert from 'node:assert/strict'
import test from 'node:test'
import { compileGame } from 'everlight-engine/composition'
import { abilities, book, options, plan } from './charter'

// Only player inputs and the engine clock. No adapter, UI, pilot, or manual
// world updates. Recompile the transported declaration, including its rules.
const compiled = compileGame(JSON.parse(JSON.stringify(plan.ir)), options)
const placements = [[2, 5], [2], [5], [4, 7], [3, 6, 4]]
const signals: Record<number, string>[] = [
  { 295: 'south' },
  { 153: 'south' },
  { 213: 'north', 364: 'south', 505: 'south' },
  { 288: 'north' },
  { 216: 'north', 296: 'north', 487: 'north' },
]
for (const finalBell of [true, false])
  test('engine alone resolves ' + (finalBell ? 'victory' : 'the whale breach'), () => {
    const run = compiled.create({ seed: 73 })
    const game = run.processor(book)
    try {
      for (const [wave, spots] of placements.entries()) {
        assert.equal(game.state.phase, 'plan')
        for (const spot of spots) {
          const old = game.state.towers.find((t) => t.spot === spot)
          assert.ok(
            game.command(
              'order',
              old
                ? { op: 'upgrade', spot, id: old.id }
                : { op: 'build', spot, kind: spot === 2 ? 'fire' : 'bolt' },
            ),
          )
        }
        assert.ok(game.command('start'))
        const departure = run.tick
        for (const [step, lane] of Object.entries(signals[wave])) {
          if (!finalBell && wave === 4 && Number(step) === 487) continue
          run.advanceToTick(departure + Number(step) * 50_000)
          assert.ok(game.command('order', { op: 'ring', lane }))
        }
        // End each advance exactly at a game sample, including the last one.
        for (let i = 0; i < 1700 && !game.read('terminal') && game.state.watch === wave; i++)
          run.advanceToTick(run.tick + 50_000)
      }
      assert.equal(game.state.phase, finalBell ? 'victory' : 'loss')
      assert.equal(game.state.kills, finalBell ? 109 : 108)
      assert.equal(run.processor(abilities).actor('Beacon').read('Health'), finalBell ? 8 : 0)
      assert.equal(game.state.lastBreach, finalBell ? null : 'whale')
    } finally {
      run.dispose()
    }
  })
