// Receive JSON in a new process. Replay the input prefix independently to establish trust.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runFord, due } from './ford-execution.ts'
for (const { tick, shown, saved } of JSON.parse(readFileSync(0, 'utf8'))) {
  const replay = runFord()
  for (let i = 1; i <= (tick === 23 ? 3 : 11); i++) {
    replay.step(i)
    if (i < 11 && (tick !== 23 || shown)) replay.consume([...replay.unread])
  }
  if (tick !== 23) {
    replay.offer(12)
    if (tick === 120) replay.advance(due(120) - due(119))
  }
  const expected = replay.save()
  replay.close()
  const next = runFord(saved, expected)
  try {
    const first = next.world.read()
    assert.equal(first.scope.generation, 8)
    assert.equal(first.tick, tick)
    assert.deepEqual(first.outputs, [])
    assert.deepEqual(
      next.unread.map((x) => x.tick),
      tick === 23 ? (shown ? [] : [23]) : tick === 119 ? [] : [120],
    )
    for (const e of next.unread) assert.equal(e.source.scope.generation, 7)
    next.advance(due(tick === 23 ? 24 : 122) - first.at)
    if (tick === 23) {
      assert.deepEqual(first.state.pending, [23])
      assert.deepEqual(next.world.read().state.pending, [])
    } else {
      const items = next.tape.flatMap((c) => c.outputs.filter((o) => o.source.at(-1) === 'collected'))
      assert.deepEqual(
        items.map((s) => s.revision),
        tick === 119 ? [192] : [],
      )
      assert.deepEqual(
        next.unread.map((x) => x.source.revision),
        [192],
      )
    }
  } finally {
    next.close()
  }
}
