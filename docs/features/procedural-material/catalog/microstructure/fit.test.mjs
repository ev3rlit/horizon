import assert from 'node:assert/strict'
import { test } from 'node:test'
import { project } from './fit.mjs'
import { sparsePower } from './moments.mjs'
import { checkLedger, submit, records, ceiling } from './ledger.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('an independent spectral projection chooses a coarse normal and a fine pigment regardless of bank order', () => {
  const coarse = [0, 0, 1],
    fine = [1, 0, 0],
    middle = [0, 1, 0]
  const bank = [coarse, fine, middle].map((v) => ({ normal: v, luma: v }))
  for (const filters of [bank, bank.toReversed()]) {
    const finePaint = project(coarse, [6, 0, 4], filters, 'luma')
    const broadForm = project(fine, [2, 0, 8], filters, 'normal')
    assert.equal(finePaint.filter, bank[1])
    assert.equal(broadForm.filter, bank[0])
    assert.ok(Math.abs(finePaint.power - 0.6) < 0.001 && Math.abs(broadForm.power - 0.8) < 0.001)
    assert.ok(Number.isFinite(finePaint.error) && Number.isFinite(broadForm.error))
    assert.equal(project(fine, fine, filters, 'luma').power, 0)
  }
  assert.throws(() => project(fine, fine, [{ luma: [0] }], 'luma'), /invalid spectral projection/)
  assert.throws(() => project(fine, [1, NaN, 2], bank, 'luma'), /invalid spectral projection/)
})

test('charged submissions survive link failure and replay. The chain rejects tampering and unexpected strategies', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ev-detail-'))
  const entry = {
    id: 'wall',
    change: 4,
    recipe: 'paired',
    component: 'structure',
    version: 'a'.repeat(64),
    key: 'b'.repeat(64),
    params: { gain: 0.5 },
  }
  try {
    assert.equal(ceiling, 19456)
    assert.throws(
      () =>
        submit(folder, (charge) => {
          assert.equal(charge(entry).serial, 1)
          throw Error('interrupted')
        }),
      /interrupted/,
    )
    submit(folder, (charge) => {
      assert.equal(charge(entry).serial, 1)
      for (let i = 0; i < 3; i++)
        assert.equal(charge({ ...entry, recipe: 'r' + i, key: String(i).repeat(64) }).serial, i + 2)
      assert.throws(() => charge({ ...entry, recipe: 'extra', key: 'c'.repeat(64) }))
    })
    const rows = records(join(folder, 'submissions.jsonl'))
    assert.equal(checkLedger(rows).charged.size, 4)
    assert.throws(() => checkLedger(rows.toReversed()))
    assert.throws(() => checkLedger(rows.slice(1)))
    rows[1].params.gain = 0.55
    assert.throws(() => checkLedger(rows))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a sparse response retains the substrate and finds two nonnegative complementary bands', () => {
  const fit = sparsePower(
    [1, 0, 0],
    [
      [0, 2, 0],
      [0, 0, 4],
      [1, 0, 0],
    ],
    [2, 1, 3],
  )
  assert.deepEqual(fit.indices, [1, 0])
  assert.ok(fit.residual.every((x) => Math.abs(x) < 0.001))
  assert.ok(fit.weights.every((x) => x >= 0))
  assert.deepEqual(sparsePower([1, 0], [[0, 1]], [0, 0]).weights, [0])
  assert.throws(() => sparsePower([1, 0], [[0, NaN]], [0, 1]))
})
