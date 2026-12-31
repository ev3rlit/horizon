// Instrumentation and independent film reads are kept out of the timed trials.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = dirname(fileURLToPath(import.meta.url))
const { views } = JSON.parse(readFileSync(join(root, '../../../fixtures/02/native.json')))
const filename = (label) => join(root, label + '.layers.json.gz')
const read = (label) => JSON.parse(gunzipSync(readFileSync(filename(label))))
const hash = /^[0-9a-f]{64}$/
const channels = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'depth',
  'normal',
  'instance',
  'material',
  'albedo',
  'roughness',
  'counts',
  'restored',
  'rgb',
]
export function audit(rows, reference) {
  const changes = []
  let checked = 0,
    pixels = 0,
    presented = 0
  for (const api of ['webgpu', 'webgl2'])
    for (const index of [0, 1, 2]) {
      const key = ['audit', 'base', api, index + 1, 0, 'json'].join('.')
      const a = reference[key],
        b = rows[key]
      for (const r of [a, b]) {
        assert.equal(r.api, api)
        assert.equal(r.index, index)
        assert.equal(r.mode, 'audit')
        assert(!r.failure && !r.errors.length && r.durationMs <= 90000)
        assert.deepEqual(r.size, views[index].size)
        assert.deepEqual(
          r.frames.map((f) => f.frame),
          [null, 0, 144, 184, 287],
        )
        for (const f of r.frames) {
          assert.equal(f.paths, r.size[0] * r.size[1])
          assert.equal(f.policy.spp, 1)
          assert.equal(f.policy.seed, 1306)
          assert.equal(f.policy.maxBounces, f.frame === null ? 8 : 3)
          assert.deepEqual(Object.keys(f.layers), channels)
          for (const field of channels) assert(hash.test(f.layers[field]))
        }
      }
      assert.deepEqual(a.host, b.host)
      assert.equal(a.chrome, b.chrome)
      assert.equal(a.device, b.device)
      assert.deepEqual(a.driver, b.driver)
      for (const [j, t] of b.frames.entries()) {
        const f = a.frames[j]
        assert.equal(f.source, t.source)
        assert.equal(f.frameKey, t.frameKey)
        assert.deepEqual(f.policy, t.policy)
        pixels += t.paths
        for (const field of channels) {
          checked++
          if (f.layers[field] !== t.layers[field]) changes.push([api, index + 1, t.frame, field])
        }
      }
      // The independent film runs start at a cut. Also compare the actual resident
      // result after the 184 -> 185 history step, including the display transform.
      const probe = ['probe', 'base', api, index + 1, 0, 'json'].join('.')
      const before = reference[probe],
        after = rows[probe]
      for (const r of [before, after]) {
        assert.equal(r.mode, 'probe')
        assert.equal(r.variant, 'base')
        assert.equal(r.api, api)
        assert.equal(r.index, index)
        assert(!r.failure && !r.errors.length && r.durationMs <= 90000)
        assert.deepEqual(r.size, views[index].size)
        assert.deepEqual(r.host, a.host)
        assert.equal(r.chrome, a.chrome)
        assert.equal(r.device, a.device)
        assert.deepEqual(r.driver, a.driver)
        assert.equal(r.image.bytes, r.size[0] * r.size[1] * 4)
        assert(hash.test(r.image.sha256))
        assert.deepEqual(
          r.frames.map((f) => f.frame),
          [184, 185],
        )
        assert.deepEqual(
          r.frames.map((f) => f.stats.historyFrames),
          [1, 2],
        )
        for (const f of r.frames) {
          assert.equal(f.paths, r.size[0] * r.size[1])
          assert.equal(f.stats.readbackBytes, 0)
        }
      }
      assert.equal(before.source, after.source)
      assert.deepEqual(before.policy, after.policy)
      assert.deepEqual(
        before.frames.map((f) => f.viewKey),
        after.frames.map((f) => f.viewKey),
      )
      presented++
      if (before.image.sha256 !== after.image.sha256) changes.push([api, index + 1, 185, 'canvas'])
    }
  return { checked, pixels, presented, changes }
}
// The separate instrumented pass can change the cost of a shader. Verify the
// input against its normal pass and compare ray counts, never its wall time.
export function counts(rows, reference) {
  const result = []
  for (const index of [0, 1, 2]) {
    const key = 'probe.visits.webgpu.' + (index + 1) + '.0.json'
    const r = rows[key]
    const normal = rows[key.replace('visits', 'base')]
    assert(r && normal, 'missing ' + key)
    assert.equal(r.variant, 'visits')
    assert.equal(r.api, 'webgpu')
    assert.equal(r.index, index)
    for (const name of ['bundle', 'policy', 'device', 'driver', 'chrome', 'source'])
      assert.deepEqual(r[name], normal[name], name)
    const size = views[index].size,
      n = size[0] * size[1]
    assert.deepEqual(r.size, size)
    assert(!r.failure && r.durationMs < 90000 && !r.errors.length)
    assert.deepEqual(
      r.frames.map((f) => f.frame),
      [184, 185],
    )
    for (const [j, f] of r.frames.entries()) {
      assert.equal(f.viewKey, normal.frames[j].viewKey)
      assert.equal(f.paths, n)
      const c = f.stats.counters
      assert.equal(c.length, 16)
      assert(c.every((x) => Number.isSafeInteger(x) && x >= 0 && x <= 0xffffffff))
      assert.equal(c[0], n)
      assert.equal(c[12], 0)
      assert(c.slice(4, 8).every((x) => x > 0))
      if (reference) {
        const original = reference[key].frames[j]
        assert.equal(f.viewKey, original.viewKey)
        assert.deepEqual(c.slice(0, 4), original.stats.counters.slice(0, 4), key + ' rays')
      }
      if (f.frame === 184) {
        const gpu = normal.frames[j].gpu
        const rays = c[0] + c[1] + c[2]
        result.push({
          index,
          paths: n,
          tlas: c[4],
          blas: c[5],
          triangles: c[6],
          meshes: c[7],
          primary: c[0],
          shadow: c[1],
          secondary: c[2],
          rays,
          perRay: { boxes: (c[4] + c[5]) / rays, triangles: c[6] / rays },
          // These durations belong to the ordinary pass, not the counter shader.
          guidesMs: gpu?.valid ? gpu['trace.guides'] : null,
          transportMs: gpu?.valid ? gpu['trace.transport'] : null,
        })
      }
    }
  }
  return result
}
function show(label, rows) {
  const result = audit(rows, label === 'A' ? rows : read('A'))
  console.log(
    label,
    result.checked,
    'channel hashes',
    result.pixels,
    'pixels',
    result.presented,
    'history canvases',
    result.changes.length,
    'different',
    JSON.stringify(counts(rows)),
  )
  if (result.changes.length) {
    console.log(JSON.stringify(result.changes.slice(0, 12)))
    if (process.argv.includes('--exact')) process.exitCode = 1
  }
}
function main() {
  if (process.argv[2] === '--pack' || process.argv[2] === '--compare') {
    const [dir, label] = process.argv.slice(3)
    const compare = process.argv[2] === '--compare'
    if (!compare) assert(/^(A|B[1-6])$/.test(label))
    const entries = readdirSync(dir)
      .filter((name) => /^(probe|audit)\.\w+\.\w+\.[123]\.\d\.json$/.test(name))
      .sort()
    const rows = Object.fromEntries(
      entries.map((name) => [name, JSON.parse(readFileSync(join(dir, name)))]),
    )
    if (compare) {
      const result = audit(rows, read('A'))
      console.log('fresh', result)
      assert.deepEqual(result.changes, [])
      return
    }
    show(label, rows)
    writeFileSync(filename(label), gzipSync(JSON.stringify(rows), { level: 9 }), { flag: 'wx' })
  } else {
    for (const name of readdirSync(root)
      .filter((f) => /^(A|B[1-6])\.layers\.json\.gz$/.test(f))
      .sort()) {
      const label = name.split('.')[0]
      show(label, read(label))
    }
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
