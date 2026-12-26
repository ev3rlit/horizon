// Run explicitly after the core and CLI builds. No wall-clock samples are collected here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkRow, reference } from '../scripts/interface-intent/p2-protocol.mjs'
import { checkView, sample } from '../scripts/interface-intent/p2-sample.mjs'

test('P2 04A · a logical clock separates setup, reconnect and 16 reads on the original transports', async () => {
  let tick = 0n
  const row = await sample(0, () => ++tick)
  const { gapNs } = checkRow(row, 0)
  assert.deepEqual(
    row.builds,
    reference.results.map((r) => r.builds),
  )
  assert.deepEqual(
    row.counts,
    reference.scopes.map((s) => s.builds),
  )
  assert.deepEqual(
    row.excess,
    reference.scopes.map((s) => s.excess),
  )
  assert.deepEqual(row.readNs, Array(16).fill(1))
  assert.deepEqual([row.setupNs, row.connectNs, row.switchNs, row.elapsedNs, gapNs], [1, 1, 1, 33, 16])
})

test('P2 04A · reject stale and cross-subject bases, substituted owners and extra fields before aliasing', () => {
  const id = 'shop-test'
  const bases = new Map()
  const ada = crypto.randomUUID(),
    bo = crypto.randomUUID()
  const reply = (i, basis) => ({ ok: true, value: { ...reference.scopes[i].view, id, basis } })
  assert.equal(checkView(reply(0, ada), id, 'Ada-0', bases), 0)
  assert.throws(() => checkView(reply(1, ada), id, 'Bo-0', bases))
  assert.equal(checkView(reply(1, bo), id, 'Bo-0', bases), 1)
  assert.throws(() => checkView(reply(0, bo), id, 'Ada-0', bases))
  assert.throws(() => checkView(reply(2, ada), id, 'Ada-1', bases))
  assert.throws(() => checkView(reply(1, bo), 'shop-other', 'Bo-0', bases))
  const leaked = reply(1, bo)
  leaked.value.values = { ...leaked.value.values, cash: 12 }
  assert.throws(() => checkView(leaked, id, 'Bo-0', bases))
  assert.throws(() => checkView({ ...reply(1, bo), reason: 'private' }, id, 'Bo-0', bases))
})
