// Read only the frozen outputs. Compare against the separate block-sum and edge sort diagnostics.
import assert from 'node:assert/strict'
import { observeConditions } from '../../../scripts/composable-learning/conditions.mjs'
import { context, dir, temp, read, validate, events, sha } from '../reconstruction/common.mjs'
import { decoded } from '../structure/score.mjs'

validate()
assert.equal(events().at(-1).sha, sha(dir + '/selection.json'))
const summary = read(dir + '/summary.json')
const edges = read(dir + '/edges.json')
const appearance = read(dir + '/appearance.json')
const options = {
  lights: ['diffuse', 'directional', 'studio'],
  regions: [
    { id: 'steep', where: [{ input: 'h', field: 'gradient', unit: 'm/m', min: 0.1 }] },
    { id: 'gentle', where: [{ input: 'h', field: 'gradient', unit: 'm/m', max: 0.1 }] },
  ],
}
let checks = 0,
  maxDelta = 0
function check(x, y) {
  const delta = Math.abs(x - y)
  assert.ok(Number.isFinite(x) && Number.isFinite(y) && delta < 1e-10, JSON.stringify({ x, y }))
  checks++
  maxDelta = Math.max(maxDelta, delta)
}
const results = []
const total = (a) => a.reduce((a, b) => a + b, 0)
for (const [i, { id }] of read(dir + '/selection.json').entries()) {
  const ctx = context(i)
  const data = read(dir + '/' + id + '-101.json')
  const record = summary.results.find((r) => r.id === id && r.seed === 101)
  const edge = edges.find((x) => x.id === id),
    lines = appearance.find((x) => x.id === id)
  let reference
  const row = { id }
  for (const name of ['reference', 'B', 'new']) {
    const doc = name !== 'reference' && {
      bundle: { digest: data[name].digest },
      render: { width: 128, height: 128, extentM: ctx.extentM },
    }
    const source = doc
      ? decoded(temp + '/' + id + '-' + name + '.f32', doc, data[name].sha256)
      : ctx.surface
    const { rows } = await observeConditions(source, options)
    for (const [axis, k] of ['X', 'Y'].entries()) {
      check(rows['render.diffuse.edge' + k].value, edge[name][axis])
      check(rows['render.diffuse.lines' + k].value, lines[name].lines[axis])
    }
    const bands = options.lights.map((k) =>
      ['mean', 'micro', 'meso', 'macro'].map((j) => rows['render.' + k + '.' + j].value),
    )
    if (!reference) reference = bands
    else
      bands.forEach((a, k) =>
        check(
          total(a.map((v, j) => Math.abs(v - reference[k][j]))) / total(reference[k]),
          record.lighting[name][k],
        ),
      )
    const values = {}
    for (const k of ['steep', 'gentle']) {
      const get = (j) => rows['region.' + k + '.' + j]
      values[k] = Object.fromEntries(
        ['share', 'tilt', 'roughness', 'tiltRoughness', 'directionalSD'].map((j) => [
          j,
          get(j).value ?? get(j).reason,
        ]),
      )
      values[k].count = get('share').n ?? 0
    }
    assert.equal(values.steep.count + values.gentle.count, 126 * 126)
    row[name] = values
  }
  results.push(row)
}
assert.equal(results.length, 6)
assert.equal(checks, 108)
console.log(JSON.stringify({ options, checks, maxDelta, results }, null, 2))
