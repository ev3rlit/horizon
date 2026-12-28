// Check geometry between endpoints without timing or drawing the hashing work.
// The reference and candidate commands run in separate Node processes and exports.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { receipt } from '../receipt.mts'
import { schedule } from '../../../../../../examples/procedural-modeling/pickup/comparison-v5.ts'

const [dir, evidence] = process.argv.slice(2)
const revision = readFileSync(resolve(dir, 'revision'), 'utf8').trim()
const baseline = '6493ad430d8f03e27d0adde7c145d78fe14283d5'
const load = (name: string) =>
  import(pathToFileURL(resolve(dir, 'examples/procedural-modeling/pickup', name + '.ts')).href)
const { defaults } = await load('parameters')
const lengths = Array.from({ length: 51 }, (_, i) => 1580 + 10 * i)
assert.equal(defaults.bedLength, lengths[0])
type Hashes = Record<number, string>
if (!evidence) {
  assert.equal(revision, baseline)
  const { truck } = await load('truck')
  function hashes(preview: boolean) {
    const expected: Hashes = {}
    const session = truck()
    try {
      for (const bedLength of lengths) {
        const state = session.evaluate({ ...defaults, bedLength }, preview)
        expected[bedLength] = receipt(state).sha256
      }
      assert.equal(new Set(Object.values(expected)).size, lengths.length)
      return expected
    } finally {
      session.dispose()
    }
  }
  console.log(
    JSON.stringify({ revision, defaults, preview: hashes(true), detail: hashes(false) }, null, 2),
  )
} else {
  const ref = JSON.parse(readFileSync(evidence, 'utf8'))
  assert.equal(ref.revision, baseline)
  assert.notEqual(revision, baseline)
  assert.deepEqual(defaults, ref.defaults)
  const { loadPickup, projectTruck } = await load('declarative')
  const session = projectTruck(await loadPickup())
  let previews = 0,
    details = 0
  const seen = new Set<number>()
  function check(bedLength: number, preview: boolean) {
    const model = session.evaluate({ ...defaults, bedLength }, preview)
    const quality = preview ? 'preview' : 'detail'
    assert.equal(model.dimensions.bedLength, bedLength)
    assert.equal(model.preview, preview)
    assert.equal(receipt(model).sha256, ref[quality][bedLength], quality + ' ' + bedLength)
    if (preview) {
      previews++
      seen.add(bedLength)
    } else details++
  }
  try {
    for (let i = 0; i < 6; i++) {
      const from = i % 2 ? 2080 : 1580
      for (const { value, type } of schedule(from, 3660 - from).slice(1))
        check(value, type === 'mouseMoved')
    }
    assert.deepEqual(seen, new Set(lengths))
    assert.deepEqual([previews, details], [300, 6])
    // Exercise releasing at *every* intermediate length as well, separately.
    for (const bedLength of lengths.slice(1, -1)) check(bedLength, false)
    assert.equal(details, 55)
    console.log(
      revision,
      previews,
      'previews,',
      details,
      'details,',
      seen.size,
      'lengths match',
      baseline,
    )
  } finally {
    session.dispose()
  }
}
