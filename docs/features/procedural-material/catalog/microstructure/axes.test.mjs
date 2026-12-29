import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compare, edits, size, strokes } from './axes.mjs'
import { inspectStroke } from './axes-proof.mjs'
import { hash } from '../improvement/reference.mjs'

const entry = { id: 'sample' }
const n = size ** 2 * 4
function frame(shared = 0, elevation = 0) {
  const result = {
    color: new Uint8Array(n),
    normal: new Uint8Array(n),
    height: new Uint8Array(n),
    orm: new Uint8Array(n),
    rangeM: [-0.002, 0.001 + elevation * 0.00001],
  }
  result.color[0] = shared
  result.normal[n - 2] = elevation
  result.height[8] = elevation
  result.orm[5] = elevation
  return result
}
function observe(change) {
  const maps = [frame(), frame(51), frame(51, 8), frame(38, 8), frame(51, 9), frame(0, 9), frame()]
  change?.(maps)
  return {
    entry,
    runs: maps.map((m) => ({
      pixels: [m.color, m.normal, m.orm, m.height].map((p) => hash(p)),
      rangeM: m.rangeM,
    })),
    differences: edits.map(({ a, b }) => compare(maps[a], maps[b])),
  }
}
test('bound the same four strokes for both kinds of bakes', () => {
  assert.throws(() => strokes(NaN))
  assert.throws(() => strokes(0))
  const path = strokes(0.000012)
  assert.equal(path[2].normalDepthM, 0.000006)
  assert.equal(strokes(0.05)[4].normalDepthM, 0.0009)
  assert.deepEqual(path[0], { ...path[6], normalSizeM: path[0].normalSizeM })
  assert.notEqual(path[0].normalSizeM, path[6].normalSizeM)
  assert.deepEqual(inspectStroke(observe(), entry), [])
})
test('allow filtering of display roughness with geometry, catch single-pixel crosstalk', () => {
  const edit = observe((runs) => {
    runs[3].orm[4] = 1
    runs[3].orm[5]++
    runs[3].orm[6] = 2
    runs[3].color[7] = 3
    runs[6].rangeM[1] += 1e-9
  })
  const issues = inspectStroke(edit, entry)
  assert.deepEqual(
    issues.map((e) => e.key),
    ['alpha', 'occlusion', 'displayRoughness', 'metallic', 'rangeM'],
  )
  assert.deepEqual(issues[1], { id: 'sample', i: 1, key: 'occlusion', pixels: 1, max: 1, sum: 1 })
})
test('do not mistake unresponsive controls or incomplete frames for a clean separation', () => {
  const flat = observe((runs) => {
    runs[4] = runs[2]
    runs[5] = frame(0, 8)
  })
  assert.deepEqual(
    inspectStroke(flat, entry).map((e) => [e.key, e.silent]),
    [
      ['normal', true],
      ['height', true],
    ],
  )
  const forged = observe()
  forged.differences[0].color = [0, 0, 0]
  assert.throws(() => inspectStroke(forged, entry))
  assert.throws(() => compare(frame(), { ...frame(), normal: new Uint8Array(2) }))
})
