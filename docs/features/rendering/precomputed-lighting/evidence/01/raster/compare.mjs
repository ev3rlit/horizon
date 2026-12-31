// Compare the cost of refreshing with the same lighting. Requires cost.mjs reports only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dir = process.argv[2] ?? fileURLToPath(new URL('cost', import.meta.url))
function stats(values) {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b)
  const n = a.length
  const p50 = n ? (a[Math.floor((n - 1) / 2)] + a[Math.floor(n / 2)]) / 2 : null
  return [n, p50, a[Math.ceil(0.95 * n) - 1] ?? null]
    .map((v) => (v === null ? '-' : Math.round(v * 1000) / 1000))
    .join('/')
}
for (const api of ['webgpu', 'webgl2']) {
  const { job, data, errors } = JSON.parse(
    gunzipSync(readFileSync(join(dir, 'cost-1-' + api + '-336-0.json.gz'))),
  )
  assert.deepEqual(errors, [])
  assert.equal(job.api, api)
  assert.deepEqual(data.grid, [
    [1920, 1080],
    [1920, 1080],
  ])
  assert.equal(data.blocks.length, 56)
  const base = data.blocks[23]
  assert.equal(base.sh.length, 36)
  assert.equal(base.pixelHash.length, 32)
  const blocks = data.blocks.slice(24)
  for (const [n, b] of blocks.entries()) {
    assert.equal(b.b, n + 24)
    assert.equal(b.refresh, [1, 2].includes(n % 4))
    assert.equal(b.settle, false)
    assert.equal(b.rows.length, 6)
    // Test both ends of each pair. After the first refresh three half-precision
    // coefficients differ, and after the second refresh they return exactly.
    const changes = b.sh.flatMap((v, i) => (v === base.sh[i] ? [] : [[i, v - base.sh[i]]]))
    assert.deepEqual(
      changes,
      n % 4 === 1
        ? [
            [9, -2],
            [17, -0.015625],
            [25, 0.125],
          ]
        : [],
    )
    assert.deepEqual(b.pixelHash, base.pixelHash)
    for (const [i, row] of b.rows.entries()) {
      assert.equal(row.i, i)
      assert.equal(row.faces, Number(b.refresh))
      assert.equal(row.sh, b.refresh && i === 5)
    }
  }
  const steady = blocks.filter((b) => !b.refresh).flatMap((b) => b.rows)
  const update = blocks.filter((b) => b.refresh).flatMap((b) => b.rows)
  console.log(
    api,
    '32 matching center captures, 8 pairs with returning SH. Stats are valid count / median ms / p95 ms',
  )
  for (const [name, rows] of [
    ['steady', steady],
    ['refresh', update],
    ['steady 0..4', steady.filter((r) => r.i !== 5)],
    ['steady 5', steady.filter((r) => r.i === 5)],
    ['faces 0..4', update.filter((r) => !r.sh)],
    ['face 5 + project', update.filter((r) => r.sh)],
  ]) {
    console.log(
      name,
      'GPU frame',
      stats(rows.map((r) => r.gpu)),
      'render to idle',
      stats(rows.map((r) => r.elapsed)),
    )
  }
  for (const key of ['gpu', 'elapsed']) {
    const diffs = []
    for (let i = 0; i < blocks.length; i += 4) {
      const group = blocks.slice(i, i + 4)
      if (!group.every((b) => b.rows.every((r) => Number.isFinite(r[key])))) continue
      const sum = (b) => b.rows.reduce((sum, r) => sum + r[key], 0)
      diffs.push((sum(group[1]) + sum(group[2]) - sum(group[0]) - sum(group[3])) / 12)
    }
    console.log(key, 'change per frame across paired blocks', stats(diffs))
  }
}
