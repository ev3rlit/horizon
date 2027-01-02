// Post-review diagnostics. No ratings are inferred from the two unranked labels.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { maps } from './maps.mjs'
const folder = join(process.argv[2], 'private')
const read = (file) => JSON.parse(readFileSync(join(folder, file)))
const { ids } = read('assignment.json')
const order = read('order.json')
const plan = read('frozen.json')
const { records } = read('results.json')
assert.equal(plan.reference.id, 'herringbone_parquet')
assert.equal(plan.round, '02')
assert.deepEqual(Object.keys(ids), ['A', 'B', 'C', 'D'])
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length

// Compare absolute luminance changes on the two diagonals within each column pair.
// Both measurements use the same square and only valid endpoints.
function contrast({ luma, side }, d) {
  let diff = 0,
    total = 0
  for (let x = 0; x < side - d; x++) {
    let a = 0,
      b = 0
    for (let y = 0; y < side - d; y++) {
      const i = y * side + x,
        j = i + d * side
      a += Math.abs(luma[i] - luma[j + d])
      b += Math.abs(luma[i + d] - luma[j])
    }
    diff += Math.abs(a - b)
    total += a + b
  }
  assert.ok(total > 0)
  return diff / total
}
const rows = []
for (const [label, dir] of Object.entries(ids)) {
  const r = records.find((row) => row.dir === dir)
  assert.equal(r.blind, label)
  assert.ok(order.some((o) => o.dir === dir && o.model === r.model && o.effort === r.effort))
  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(folder, dir, 'submission/final.json')))
      .digest('hex'),
    r.sha256,
  )
  const raw = read(dir + '/maps/appearance.json')
  assert.deepEqual(raw, r.appearance)
  const errors = raw.flatMap((x) => x.scales.map((s) => s.featureDistance))
  assert.equal(errors.length, 6)
  for (const key of ['512-0', '512-1', '512-2', '1024-0', '256-0']) {
    const side = Number(key.split('-')[0])
    const path = dir + '/maps/' + key
    const data = maps(join(folder, path + '.f32'))
    const refPath = 'reference/' + side + '-0'
    const ref = maps(join(folder, refPath + '.f32'))
    assert.equal(data.side, side)
    assert.equal(ref.side, side)
    const current = read(path + '.json'),
      target = read(refPath + '.json')
    const p = r.statistics[key].pattern?.luma
    const row = {
      condition: key,
      label,
      model: r.model,
      effort: r.effort,
      userRank: { B: 1, A: 2 }[label] ?? '',
      render: key === '512-0' ? 1000 * mean(errors) : '',
      pbr: mean(
        ['heightRoughness', 'heightLuma', 'roughnessLuma'].map((k) =>
          Math.abs(current.correlations[k] - target.correlations[k]),
        ),
      ),
      gradientTV: p?.gradientTV ?? '',
      powerTV: p?.powerTV ?? '',
      xMAE: p?.xMAE ?? '',
      yMAE: p?.yMAE ?? '',
      micro: current.luminance.sd.micro,
      referenceMicro: target.luminance.sd.micro,
      irKiB: r.cost.bundleBytes / 1024,
    }
    for (const d of [1, 2, 4, 8, 16]) row['diagPx' + d] = contrast(data, d)
    row.diagAt64th = contrast(data, side / 64)
    row.refAt64th = contrast(ref, side / 64)
    rows.push(row)
  }
}
console.log(Object.keys(rows[0]).join(','))
for (const row of rows)
  console.log(
    Object.values(row)
      .map((x) => (typeof x === 'number' ? Number(x.toFixed(8)) : x))
      .join(','),
  )
