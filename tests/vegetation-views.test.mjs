import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { layerWorld, nextLayer, strata } from '../examples/studio/player/vegetation.ts'
import { alpineCase, layers, sites } from './alpine-cases.mjs'

for (const id of [...sites, '09-matterhorn']) {
  test('Player vegetation comparisons reproduce the measured controls · ' + id, () => {
    const source = JSON.parse(readFileSync('examples/studio/worlds/' + id + '.json', 'utf8'))
    const baseline = structuredClone(source)
    assert.deepEqual(
      strata.map((s) => s.id),
      layers.filter((key) => key !== 'hybrid'),
    )
    let current
    for (const layer of strata) {
      current = nextLayer(current)
      assert.equal(current, layer)
      const next = layerWorld(source, layer)
      assert.deepEqual(next, alpineCase(source, layer.id))
      assert.deepEqual(source, baseline)
    }
    assert.equal(nextLayer(current), strata[0])
    // Even externally authored worlds may have overrides. Do not drop them
    // or silently disable them in the next comparison.
    source.render.passes = { grassCache: false, turfTiling: false }
    const view = layerWorld(source, strata.at(-1))
    assert.equal(view.render.passes.turfTiling, false)
    assert.deepEqual(source.render.passes, { grassCache: false, turfTiling: false })
  })
}
test('Unrelated worlds cannot be changed by the Player vegetation shortcut', () => {
  const world = JSON.parse(readFileSync('examples/studio/worlds/06-namib.json', 'utf8'))
  assert.throws(() => layerWorld(world, strata[0]), /이끼층/)
})
