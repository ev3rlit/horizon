// Replay the winning material of every pixel, including the lower half of
// each frame. This verifier needs no renderer, GPU, or copy of the scene.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
const here = fileURLToPath(new URL('.', import.meta.url))
const root = process.argv[2] ?? join(here, 'current')
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const original = read(join(here, '../wilderness/coverage.json'))
const { layers, reports } = read(join(root, 'coverage.json'))
const checks = read(join(root, 'checks.json'))
const { bundle } = read(join(here, 'manifest-second.json'))
const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9]
const names = Object.keys(layers)
assert.deepEqual(names, [...Object.keys(original.layers), 'shoots'])
assert.equal(new Set(Object.values(layers)).size, names.length)
assert.equal(reports.length, 4)
assert.equal(checks.length, 4)
const plants = (l) =>
  ['detail', 'blades', 'ears', 'tufts', 'forbs', 'bank', 'sward', 'prairie'].reduce(
    (n, k) => n + l[k],
    0,
  )
const print = (x) => x.toFixed(3)
for (const h of [1080, 2160]) {
  const w = (h * 16) / 9,
    n = w * h
  const labels = gunzipSync(readFileSync(join(root, 'masks-' + h + '.bin.gz')))
  assert.equal(labels.length, ids.length * n)
  let delta = 0
  for (const [index, api] of ['webgpu', 'webgl2'].entries()) {
    const matches = (r) => r.api === api && r.size[1] === h
    const map = reports.find((r) => matches(r.hardware))
    const old = original.reports.find((r) => matches(r.hardware))
    const check = checks.find(matches)
    assert.ok(map && check && old)
    for (const item of [map.hardware, check]) {
      assert.deepEqual([item.size, item.trees, item.bundle, item.reach], [[w, h], 101023, bundle, 2])
      assert.ok(
        !item.renderer.isFallbackAdapter && !/swiftshader|llvmpipe/i.test(JSON.stringify(item.renderer)),
      )
    }
    assert.deepEqual(
      check.shots.map((s) => s.id),
      ids,
    )
    assert.deepEqual(
      map.views.map((s) => s.id),
      ids,
    )
    assert.equal(check.strides.length, 13)
    assert.ok(check.wind.changedPixels > 0.04 * h * h && check.restore.mae < 0.05)
    for (const [i, b] of check.strides.entries()) {
      if (i === 0) continue
      const a = check.strides[i - 1]
      assert.ok(Math.abs(Math.hypot(b.x - a.x, b.z - a.z) / (b.time - a.time) - 42) < 0.001)
    }
    const ground = [],
      oldGround = []
    for (const { id, pixels, lower } of map.views) {
      const all = new Uint32Array(16),
        half = new Uint32Array(16)
      for (let i = 0; i < n; i++) {
        const pair = labels[(id - 1) * n + i]
        const k = (pair >> (index * 4)) & 15
        all[k]++
        if (i >= n / 2) half[k]++
        if (!index && (pair & 15) !== pair >> 4) delta++
      }
      for (const [observed, histogram] of [
        [pixels, all],
        [lower, half],
      ]) {
        assert.deepEqual(Object.keys(observed), names)
        assert.deepEqual(
          [...histogram],
          Array.from({ length: 16 }, (_, i) => (i < names.length ? observed[names[i]] : 0)),
        )
      }
      if ([1, 2, 3, 4, 7, 8].includes(id)) {
        assert.ok(plants(lower) > n * 0.125)
        ground.push(print((200 * plants(lower)) / n))
        oldGround.push(print((200 * plants(old.views[id - 1].lower)) / n))
      }
      if (id === 9) assert.ok(pixels.shoots > n * 0.05)
    }
    console.log(
      api,
      h,
      'lower grass % 1/2/3/4/7/8',
      oldGround.join('/'),
      'to',
      ground.join('/'),
      'leaf 9 %',
      print((100 * map.views[8].pixels.shoots) / n),
    )
  }
  console.log(w, h, 'pairs', labels.length, 'different API labels', delta)
}
for (const api of ['webgpu', 'webgl2']) {
  const [color, mask] = read(join(here, 'compare-' + api + '-2160.json'))
  assert.deepEqual([color.layers, mask.layers], [false, true])
  for (const group of [color, mask]) {
    assert.deepEqual(
      group.hardware.map((s) => s.bundle),
      [read(join(here, 'manifest-first.json')).bundle, bundle],
    )
    assert.deepEqual(
      group.records.map((r) => r.id),
      [1, 3, 9],
    )
    for (const row of group.records) {
      assert.equal(row.pixels, 3840 * 2160)
      assert.equal(row.candidates[0], row.candidates[1])
      assert.ok(row.triangles[1] < row.triangles[0])
      assert.equal(row.over3, 0)
      if (group.layers) assert.equal(row.changed, 0)
    }
  }
}
const editor = read(join(root, 'editor.json'))
assert.deepEqual(
  [editor.hardware.api, editor.hardware.size, editor.hardware.trees],
  ['webgpu', [1920, 1080], 101023],
)
assert.deepEqual(
  editor.rows.map((r) => [r.field, r.view]),
  [
    ['blades', 1],
    ['ears', 1],
    ['forbs', 7],
    ['tufts', 1],
    ['wind', 1],
    ['blades', 2],
    ['wind', 3],
  ],
)
for (const r of editor.rows) {
  assert.ok(r.changed && r.identicalOnRestore && r.previous !== r.value)
  assert.ok(
    r.path.includes('planting.ts') &&
      r.path.endsWith(r.field === 'wind' ? 'meadow.wind' : r.field + '.height'),
  )
}
console.log('editor changes/restores', editor.rows.length)
