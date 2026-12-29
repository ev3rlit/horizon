import assert from 'node:assert/strict'
import { test } from 'node:test'
import { html, representative } from './gallery.mjs'

function row(id, gain, counts = [false, true], passedAll = true) {
  return {
    id,
    changed: true,
    native: [{ emss: 80 }, { emss: 80 + gain }],
    pattern: { counts },
    passedAll,
  }
}

test('first comparison uses a median gain with a recovered repeat and all three observations passing', () => {
  const pool = [
    row('already', 7, [true, true]),
    row('unverified', 15, [false, true], false),
    row('middle', 13),
    row('low', 9),
    row('high', 19),
    row('decline', -1),
    { ...row('incomplete', 0), native: [{ emss: null }, { emss: 91 }] },
  ]
  assert.equal(representative(pool), 'middle')
  assert.equal(representative(pool.toReversed()), 'middle')
  const data = html(pool, 'test').match(/<script id="data" type="application\/json">(.*?)<\/script>/)
  assert.deepEqual(JSON.parse(data[1]), { entries: pool, revision: 'test', opening: 'middle' })
})

test('the gallery stays readable when a set has no restored period or no improved scores', () => {
  const same = { ...row('old', 0), changed: false }
  const any = row('some', 2, [false, false])
  assert.equal(representative([same]), 'old')
  assert.equal(representative([same, any]), 'some')
  assert.equal(representative([any, row('restored', 1, [false, true], false)]), 'restored')
})
