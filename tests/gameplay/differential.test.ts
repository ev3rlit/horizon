import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { recordTrace } from './trace.js'
const read = (file: string) => JSON.parse(readFileSync(new URL(file + '.json', import.meta.url), 'utf8'))
for (const id of [
  'period-includes-expiry',
  'shield-mitigation',
  'bonus-capped-consumption',
  'cast-refund',
])
  test('gas-ts 0.5.0 · ' + id + ' · every committed and refused command in order', () => {
    const fixture = read('fixtures/' + id)
    const expected = read('traces/' + id)
    const actual = recordTrace(fixture)
    assert.equal(actual.length, expected.length)
    for (const [index, record] of expected.entries())
      assert.deepEqual(
        actual[index],
        record,
        id + ' command ' + (index + 1) + ' ' + fixture.commands[index].op,
      )
  })
