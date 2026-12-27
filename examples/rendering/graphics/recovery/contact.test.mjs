import assert from 'node:assert/strict'
import test from 'node:test'
import { band, inspectContact } from './contact.mjs'

test('contact is sampled below the marker on both APIs, including the streaks missed by scanlines', () => {
  const rows = inspectContact()
  assert.equal(Object.keys(rows).length, 16)
  for (const [h, n, taa, up] of [
    [720, 15521, 12, 28],
    [1080, 34606, 4, 22],
  ]) {
    for (const api of ['webgpu', 'webgl2']) {
      const id = api + '-' + h + '-'
      const a = rows[id + 'temporal']
      assert.equal(a.approach.n, n)
      assert.equal(a.approach.p95, up)
      assert.equal(rows[id + 'taa'].approach.p95, taa)
      assert.equal(rows[id + 'spatial'].approach.p95, 1)
      assert.equal(a.braking.p95, 1)
      assert(a.approach.brighter / a.approach.large > 0.95)
      if (api === 'webgl2')
        for (const mode of ['temporal', 'taa'])
          assert.deepEqual(rows[id + mode + '-covered'], rows[id + mode])
    }
    assert.deepEqual(band(h, 239), band(h, 299))
    assert.notDeepEqual(band(h, 228), band(h, 239))
  }
  assert.throws(() => band(720, 225))
  assert.throws(() => band(180, 239))
})
