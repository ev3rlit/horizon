// Inspect original timings without a GPU. No browser-submit timestamp is a display timestamp.
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = process.argv[2] ?? fileURLToPath(new URL('raw', import.meta.url))
const grids = [
  [1080, 1920],
  [1920, 1080],
  [1280, 1920],
  [2582, 1080],
  [1400, 1960],
]
const cases = new Set(),
  hashes = new Set()
function q(v, k = 0.5) {
  const a = v.slice().sort((a, b) => a - b)
  return a.length ? a[Math.ceil(k * a.length) - 1] : null
}
const files = readdirSync(root)
  .filter((f) => f.endsWith('.json.gz'))
  .sort()
assert(files.length)
console.log(
  'mode,index,api,trial,segment,N,fps,p95gap,p99gap,p95submitToDone,p99submitToDone,firstMs,freezeMs,previewMs,viewMs,firstAfterInputMs,p50encode,p50camera,gpuCount,gpuP50,gpuP95,sameClock,uploadBytes,miss,hit',
)
for (const file of files) {
  const {
    job: j,
    hash,
    errors,
    data: d,
    adapter,
  } = JSON.parse(gunzipSync(readFileSync(join(root, file))))
  assert.deepEqual(errors, [])
  assert(adapter && !/swiftshader|llvmpipe|software/i.test(adapter))
  assert.equal(j.frames, 720)
  assert.deepEqual(j.size, grids[j.index])
  const key = [j.mode, j.index, j.api, j.repeat].join(',')
  assert(!cases.has(key))
  cases.add(key)
  hashes.add(hash)
  const expected =
    j.mode === 'live' && j.shot === 1 ? ['cold', 'revisit'] : ['cold', 'revisit', 'edit', 'undo']
  const resources = Object.fromEntries(d.resources.map(([id, size]) => [id, size]))
  for (const name of j.mode === 'live'
    ? ['scan.depth', 'scan.color']
    : [
        'scene.depth',
        'gbuffer.albedo',
        'gbuffer.normal',
        'gbuffer.material',
        'gbuffer.motion',
        'scene.color',
        'scene.resolved',
        'display.color',
      ]) {
    assert.deepEqual(resources[name]?.slice(0, 2), j.size, name)
  }
  assert.deepEqual(
    d.segments.map((s) => s.name),
    expected.slice(0, d.segments.length),
  )
  if (!d.segments.at(-1).incomplete) assert.equal(d.segments.length, expected.length)
  for (const s of d.segments) {
    const a = s.rows
    assert.deepEqual(s.grid.renderSize, j.size)
    assert.deepEqual(s.grid.outputSize, j.size)
    assert(a.length <= 720 && (s.incomplete || a.length === 720))
    const gaps = [],
      lag = [],
      encoding = [],
      move = []
    a.forEach(([n, start, after, submit, done], i) => {
      assert.equal(n, i)
      assert(start >= s.start && start <= after && after <= submit && submit <= done && done <= s.end)
      if (i > 0) {
        gaps.push(done - a[i - 1][4])
        assert(gaps.at(-1) >= 0)
      }
      if (i >= 2) assert(start >= a[i - 2][4])
      lag.push(done - submit)
      encoding.push(submit - after)
      move.push(after - start)
    })
    const gpu = s.timings.filter((t) => t[1] != null).map((t) => t[1])
    const first = a[0]?.[4]
    const met = s.metrics
    const cols = [
      a.length,
      a.length === 720 ? 719000 / (a.at(-1)[4] - first) : null,
      q(gaps, 0.95),
      q(gaps, 0.99),
      q(lag, 0.95),
      q(lag, 0.99),
      first - (s.name === 'cold' ? d.before : s.start),
      s.frozen - s.start,
      s.inputReady - s.frozen,
      s.ready - (s.inputReady ?? s.start),
      first - (s.inputReady ?? s.start),
      q(encoding),
      q(move),
      gpu.length,
      q(gpu),
      q(gpu, 0.95),
      gaps.filter((v) => v === 0).length,
      met['render.streaming.upload.bytes'],
      met['render.pipeline.cache.miss'],
      met['render.pipeline.cache.hit'],
    ]
    console.log(
      [key, s.name, ...cols.map((n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : ''))].join(
        ',',
      ),
    )
  }
}
console.error(files.length, 'reports,', hashes.size, 'bundles')
