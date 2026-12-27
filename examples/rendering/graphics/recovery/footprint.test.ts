import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { archived, footprint, separate } from './footprint'

test('the largest four regressions strike foreground on a ray whose unjittered centre sees ground', () => {
  const values = JSON.parse(
    readFileSync('docs/features/graphics/v1/measurements/recovery/footprint.json', 'utf8'),
  )
  const replay = ([720, 1080] as const).flatMap((h) =>
    (['temporal', 'taa'] as const).map((mode) => archived(h, mode)),
  )
  assert.deepEqual(values, replay)
  for (const { h, mode, rows, worst } of replay) {
    assert.equal(
      Object.values(rows).reduce((n, r) => n + r.n, 0),
      h === 720 ? 13974 : 14730,
    )
    assert.equal(worst.kind, 'foreground')
    assert.equal(worst.age, 0)
    assert.ok(rows.boundary.before > rows.boundary.after)
    assert.ok(rows.foreground.after > rows.boundary.after)
    assert.equal(footprint(h, mode, worst.seq, worst.y * ((h * 16) / 9) + worst.x), 'foreground')
  }
  assert.equal(replay[2].rows.tie.n, 256)
  assert.deepEqual([replay[3].worst.seq, replay[3].worst.x, replay[3].worst.y], [195, 1065, 624])
})
test('missing frames cannot lower a footprint error percentile', () => {
  assert.throws(() => separate(720, 'temporal', [], [], [], []), /Incomplete/)
})
