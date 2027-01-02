import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { output, play, materialPath } from './play.mjs'
import { recipe } from './recipe.mjs'
const read = (file) => JSON.parse(readFileSync(output + '/' + file + '.json'))
test('Packed lava replays without a scan and the finish preserves the relief', () => {
  const doc = JSON.parse(readFileSync(materialPath))
  assert.deepEqual(recipe('finish'), doc)
  const baked = play(doc, 128)
  const plates = play(recipe('plates'), 128)
  assert.deepEqual(baked.surface.samples.heightM, plates.surface.samples.heightM)
  assert.notDeepEqual(baked.surface.samples.roughness, plates.surface.samples.roughness)
  assert.notDeepEqual(baked.surface.samples.normal, plates.surface.samples.normal)
  assert.equal(baked.sha256, play(recipe('finish'), 128).sha256)
  assert.notDeepEqual(
    baked.surface.samples.heightM,
    play(recipe('finish', 101), 128).surface.samples.heightM,
  )
})
test('Recorded structure, slope coverage and channel observations cover all three runs', () => {
  for (const file of ['report-128-29', 'report-256-29', 'report-128-101']) {
    const {
      runs: { study, plates, finish },
      seed,
    } = read(file)
    assert.equal(recipe('finish', seed).bundle.digest, finish.digest)
    assert.equal(finish.heightHash, plates.heightHash)
    assert.equal(finish.gate.status, 'pass')
    for (const id of ['region.steep.share', 'pbr.tiltRoughness', 'heightRoughness']) {
      const [target, measured] = finish.rows[id]
      assert.equal(study.rows[id][0], target)
      assert.ok(Math.abs(target - measured) < Math.abs(target - study.rows[id][1]), file + ' ' + id)
    }
  }
})
