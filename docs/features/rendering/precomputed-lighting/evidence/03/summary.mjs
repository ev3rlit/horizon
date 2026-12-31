// Re-read device receipts. Keep physical display, command completion and CPU state separate.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { measure, validatePolicy } from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const dir = process.argv[2]
assert(dir, 'Usage: node --import tsx summary.mjs <directory>')
const matrix = JSON.parse(
  readFileSync(new URL('../../fixtures/02/observations.json', import.meta.url), 'utf8'),
)
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
function quantile(list, q = 0.95) {
  const values = list.filter(Number.isFinite).sort((a, b) => a - b)
  return values.length ? values[Math.ceil(values.length * q) - 1] : null
}
const receipts = []
const builds = new Map()
for (const name of readdirSync(dir).sort()) {
  if (!name.endsWith('.json.gz')) continue
  const bytes = readFileSync(join(dir, name))
  const r = JSON.parse(gunzipSync(bytes))
  assert.equal(r.schema, 'lighting.measurement.1')
  assert.deepEqual(r.errors, [], name)
  assert(r.adapter && !/software|swiftshader|llvmpipe/i.test(r.adapter))
  assert.equal(r.build, builds.get(r.host) ?? r.build, 'Cannot combine different builds of one host')
  builds.set(r.host, r.build)
  const pin = matrix.views.find((v) => v.id === r.observation)
  assert(pin)
  const product = r.policy === 'B' ? 'hybrid' : 'direct'
  const result = {
    name,
    sha256: digest(bytes),
    mode: r.mode,
    api: r.api,
    host: r.host,
    observation: r.observation,
    policy: r.policy,
  }
  if (r.mode === 'ui') {
    const steps = r.steps.map((s) => s.step)
    for (const key of ['open', 'move', 'edit', 'undo', 'direct', 'hybrid', 'close', 'reopen', 'live'])
      assert(steps.includes(key))
    const at = (step) => r.steps.find((s) => s.step === step)
    assert.equal(at('move').viewKey, at('undo').viewKey)
    assert.notEqual(at('edit').viewKey, at('undo').viewKey)
    assert.equal(at('open').firstPolicy, 'direct')
    assert.equal(at('open').firstFrame, pin.stillView[0])
    assert.equal(at('hybrid').policy, 'hybrid')
    assert.equal(at('direct').policy, 'direct')
    for (const s of r.steps.filter((s) => s.image)) {
      assert.deepEqual(s.size, pin.size)
      const path = join(dir, name.replace('.json.gz', '-' + s.step + '.png'))
      if (existsSync(path)) assert.equal(digest(readFileSync(path)), s.image)
    }
    Object.assign(result, { steps, edit: pin.field, pixel: r.pixel?.data?.linear ?? null })
  } else if (r.mode === 'layers') {
    assert.deepEqual(r.capture.frame.size, pin.size)
    assert.equal(r.capture.frame.viewKey, pin.stillView[0])
    assert.equal(r.capture.stats.policy, product)
    const { count, startupMs, elapsedMs, completedMs, stats, provisionalCoverage, indirect } = r.capture
    Object.assign(result, {
      count,
      startupMs,
      elapsedMs,
      completedMs,
      provisionalCoverage,
      indirect,
      published: stats.published ?? 0,
    })
  } else {
    assert.equal(r.mode, 'throughput')
    assert.deepEqual(r.data.size, pin.size)
    assert.equal(r.data.frames, 720)
    assert.equal(r.data.status, 'done')
    const data = measure(r.data, matrix.segments)
    assert.deepEqual(data, r.summaries)
    const transition = validatePolicy(r.data.rows, product)
    const all = r.data.rows.map((row) => row.stats)
    // Timers can arrive late or persist across several calls to inspect().
    const samples = [
      ...new Map(all.filter((s) => s.measuredFrame != null).map((s) => [s.measuredFrame, s])).values(),
    ]
    const p95 = (key) => quantile(samples.map((s) => s[key]))
    const peak = (key) =>
      quantile(
        all.map((s) => s[key]),
        1,
      )
    Object.assign(result, {
      first: data.first,
      transition,
      samples: samples.length,
      gpuP95: p95('gpuMs'),
      mainP95: p95('mainGpuMs'),
      refreshP95: p95('refreshGpuMs'),
      refreshSamples: samples.filter((s) => Number.isFinite(s.refreshGpuMs)).length,
      published: peak('published'),
      reused: peak('reused'),
      maxWait: peak('oldestMs'),
      poolPeak: peak('allocatedBytes'),
      declaredLightingPeak: peak('lightingBytes'),
      segments: data.segments.map((s, i) => {
        const rows = r.data.rows.slice(i * 720, i * 720 + 720)
        const sha = createHash('sha256')
        for (const row of rows)
          sha.update(JSON.stringify([row.id, row.time, row.sourceKey, row.viewKey]) + '\n')
        assert.equal(sha.digest('hex'), pin.motion[s.segment === 'edit' ? 1 : 0])
        return {
          segment: s.segment,
          ...s.completed,
          throughput: s.throughput,
          display: s.display,
          ready: rows.filter((r) => r.stats.policy === product).length,
          admitted: rows.filter((r) => r.stats.admitted > 0).length,
        }
      }),
    })
  }
  receipts.push(result)
}
assert(receipts.length)
console.log(JSON.stringify({ builds: Object.fromEntries(builds), receipts }, null, 2))
