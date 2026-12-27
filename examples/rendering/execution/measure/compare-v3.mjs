// Re-read the two full captures per API and setting. Equality of repeated
// measurements is an observation, never a reason to discard the second visit.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const sizes = [
  ['half', 'referenceHalf'],
  ['base', 'reference'],
  ['base720', 'reference720'],
  ['base1080', 'reference1080'],
]

export function comparisons() {
  const work = []
  for (const [base, reference] of sizes) {
    const filename = (api, name, n) => [api, name, n].join('-') + '.json'
    for (const name of [base, reference]) {
      for (const api of ['webgpu', 'webgl2'])
        work.push(['code', filename(api, name, 1), filename(api, name, 2)])
      for (const i of [1, 2])
        work.push(['api', filename('webgpu', name, i), filename('webgl2', name, i)])
    }
    for (const api of ['webgpu', 'webgl2'])
      for (const i of [1, 2])
        work.push(['baseline', filename(api, reference, i), filename(api, base, i)])
  }
  return work
}

export function compareAll(read) {
  const inputs = {}
  const pairs = []
  for (const [mode, left, right] of comparisons()) {
    const result = read(left, right, mode)
    assert.equal(result.mode, mode)
    assert.equal(result.reference.file, left)
    assert.equal(result.candidate.file, right)
    for (const image of [result.reference, result.candidate]) {
      assert(image.native && image.regionsSha256)
      inputs[image.file] ??= image
      assert.deepEqual(inputs[image.file], image)
    }
    const { fixed, missing, absent, groups } = result.regions
    pairs.push({ mode, left, right, summary: result.summary, fixed, missing, absent, groups })
  }
  assert.equal(Object.keys(inputs).length, 32)
  return { inputs, pairs }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { quality } = await import('./quality.ts')
  const root = process.argv[2]
  assert(root, 'compare-v3.mjs <directory with 32 full captures>')
  const summary = compareAll((a, b, mode) => quality(join(root, a), join(root, b), mode))
  console.log(JSON.stringify(summary, null, 2))
}
