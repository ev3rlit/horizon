import test from 'node:test'
import assert from 'node:assert/strict'
import { tale } from './tale'
import { turnOver, side } from './paper'

test('reflections are involutions and leave the crease fixed', () => {
  for (let i = 0; i < side * side; i++)
    for (const axis of ['across', 'down'] as const) assert.equal(turnOver(turnOver(i, axis), axis), i)
  assert.equal(turnOver(12, 'down'), 12)
})
test('one crease makes the archer shoot itself; preview, cancel and duplicate submit do not spend ink', () => {
  const t = tale()
  const before = t.run.snapshot()
  const move = { action: 'across', revision: 0 } as const
  const seen = t.preview(move)!
  assert.equal(t.preview({ action: 'down', revision: 0 })!.end.figures.length, 1)
  assert.equal(seen.beats[0].sheet.at, 18)
  assert.equal(seen.beats[0].sheet.figures[0].at, 16)
  assert.deepEqual(seen.beats[0].sheet.marks[0].cells, [16])
  assert.equal(seen.beats[1].sheet.figures[0].hp, 0)
  assert.deepEqual(before, t.run.snapshot())
  assert.deepEqual(t.play(move), seen)
  assert.equal(t.paint().ink, 1)
  assert.equal(t.state.phase, 'cleared')
  assert.equal(t.hero.readTagCount('Paper'), 0)
  assert.equal(t.api.resources().owners, 1)
  const end = t.run.snapshot()
  assert.equal(t.play(move), undefined)
  assert.deepEqual(end, t.run.snapshot())
  t.run.dispose()
})
