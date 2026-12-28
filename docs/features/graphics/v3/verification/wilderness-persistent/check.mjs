// Independent verification: read every observation and interval, without
// importing the runtime, its timing code or the runner's percentile helper.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const root = process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url))
const bytes = (name) => readFileSync(join(root, name))
const ledger = bytes('ledger.ndjson')
  .toString()
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
const reservations = ledger.filter((r) => r.state === 'reserved')
const editions = ['initial', 'first', 'second'].slice(0, reservations.length / 12)
assert.ok(reservations.length && reservations.length <= 36 && reservations.length % 12 === 0)
assert.equal(ledger.length, reservations.length * 6)
const groups = new Map()
function percentile(a, p = 0.95) {
  return a.slice().sort((l, r) => l - r)[Math.ceil(a.length * p) - 1]
}
const near = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) < 1e-6, String(a) + ' != ' + b)
const rounded = (x) => +x.toFixed(3)
function union(passes) {
  let t = 0,
    ms = 0
  for (const p of passes.filter((p) => p.milliseconds !== null).sort((a, b) => a.begin - b.begin)) {
    assert.ok(p.begin >= 0 && p.end >= p.begin)
    near(p.end - p.begin, p.milliseconds)
    ms += Math.max(0, p.end - Math.max(p.begin, t))
    t = Math.max(t, p.end)
  }
  return ms
}
const seen = new Set()
const builds = new Set()
const inventory = new Map()
let frames = 0
for (const [index, batch] of reservations.entries()) {
  assert.equal(batch.id, index + 1)
  const { api, height, trial, edition, key } = batch
  assert.equal(edition, editions[Math.floor(index / 12)])
  const manifest = JSON.parse(bytes('manifest-' + edition + '.json'))
  assert.deepEqual(
    [manifest.edition, manifest.warmup, manifest.count, manifest.wind, manifest.clock],
    [edition, 120, 600, 1, 'requestAnimationFrame ms'],
  )
  assert.deepEqual(manifest.schedule[index % 12], { api, height, trial, segments: batch.segments })
  assert.equal(manifest.schedule.length, 12)
  assert.equal(manifest.fingerprint, batch.fingerprint)
  assert.equal(manifest.bundle, batch.bundle)
  assert.deepEqual([manifest.seed, manifest.timers, manifest.view], [15807, 16, 'range'])
  assert.equal(key, [edition, api, height, trial].join('-'))
  assert.ok(['webgpu', 'webgl2'].includes(api) && [1080, 2160].includes(height))
  assert.equal(batch.segments, ['ABCD', 'BCDA', 'CDAB'][trial - 1])
  const entries = ledger.slice(index * 6, index * 6 + 6)
  assert.ok(entries.every((e) => e.id === index + 1 && e.key === key))
  assert.deepEqual(
    entries.map((x) => x.state),
    ['reserved', 'segment', 'segment', 'segment', 'segment', 'complete'],
  )
  assert.equal(entries[5].valid, true)
  for (const [j, s] of [...batch.segments].entries()) {
    const entry = entries[j + 1],
      file = bytes(entry.name)
    assert.equal(entry.valid, true)
    assert.equal(entry.name, key + '-' + s + '.json.gz')
    assert.equal(createHash('sha256').update(file).digest('hex'), entry.sha256)
    const run = JSON.parse(gunzipSync(file))
    const { facts, hardware, rows, receipts, totals } = run
    builds.add(facts.chrome)
    for (const [name, value] of Object.entries(batch)) {
      if (name !== 'at' && name !== 'state') assert.equal(facts[name], value)
    }
    assert.ok(Number.isFinite(run.startup) && run.startup > 0)
    assert.equal(facts.generation, key + '-' + s)
    assert.ok(!seen.has(facts.generation))
    seen.add(facts.generation)
    assert.equal(facts.fingerprint, manifest.fingerprint)
    assert.equal(hardware.bundle, facts.bundle)
    assert.equal(hardware.api, api)
    assert.equal(hardware.trees, 101023)
    assert.equal(hardware.reach, s === 'D' ? 8 : 2)
    assert.deepEqual(hardware.size, [(height * 16) / 9, height])
    assert.ok(
      !hardware.renderer.isFallbackAdapter &&
        !/swiftshader|llvmpipe/i.test(JSON.stringify(hardware.renderer)),
    )
    assert.deepEqual(
      [run.valid, run.segment, run.warmup, rows.length, receipts.length],
      [true, s, 120, 600, 600],
    )
    const replies = new Map(receipts.map((q) => [q.frame, q]))
    assert.equal(replies.size, 600)
    const intervals = [],
      gpu = [],
      cpu = []
    for (const [i, r] of rows.entries()) {
      assert.deepEqual(r.renderSize, hardware.size)
      assert.ok(
        !r.paused &&
          r.wind &&
          r.time > 0 &&
          r.allocatedBytes > 0 &&
          r.uploadedBytes >= 0 &&
          r.selectionMs >= 0,
      )
      assert.equal(r.frame, rows[0].frame + i)
      assert.equal(r.view, { A: 1, B: 3, C: 6, D: 1 }[s])
      assert.equal(r.submission, rows[0].submission + i)
      assert.deepEqual(r.owner, [{ submission: r.submission, view: 'range' }])
      if (i) assert.equal(r.now, rows[i - 1].next)
      const dt = +(r.next - r.now).toFixed(4)
      near(dt, r.ms)
      assert.ok(Number.isSafeInteger(r.triangles) && r.triangles > 0)
      if (edition !== 'initial') {
        assert.ok(Number.isSafeInteger(r.directTriangles) && r.directTriangles > 0)
        if (s === 'D' && api === 'webgpu') {
          const draw = r.tips
          assert.deepEqual([draw.frame, draw.submission], [r.frame, r.submission])
          assert.ok(
            Number.isSafeInteger(draw.survivors) &&
              draw.survivors >= 0 &&
              draw.survivors <= draw.candidates,
          )
          assert.ok(
            draw.candidates > 0 && draw.candidates % 256 === 0 && draw.candidates <= r.candidates,
          )
          assert.equal(draw.triangles, draw.survivors > 2 ** 21 ? draw.candidates : draw.survivors)
          assert.equal(r.triangles, r.directTriangles + draw.triangles)
        } else {
          assert.equal(r.tips, null)
          assert.equal(r.triangles, r.directTriangles)
        }
      }
      const q = replies.get(r.submission)
      assert.ok(dt > 0 && q && !q.missing && r.missing === null && q.gpu >= 0 && r.cpu >= 0)
      if (api === 'webgpu') {
        assert.ok(BigInt(q.originNs) > 0n && q.gpu <= q.collectionMs + 0.35)
        near(union(q.passes), q.gpu)
      } else {
        assert.ok(q.elapsed.nanoseconds >= 0 && q.gpu <= q.elapsed.collectionMs + 0.35)
        assert.equal(q.elapsed.passCount, q.passes.length)
        near(q.elapsed.nanoseconds / 1e6, q.gpu)
      }
      near(q.gpu, r.gpu)
      intervals.push(dt)
      gpu.push(q.gpu)
      cpu.push(r.cpu)
      frames++
    }
    const a = rows[0].pose,
      b = rows.at(-1).pose
    const travel = Math.hypot(a.x - b.x, a.z - b.z)
    assert.ok(s === 'C' ? travel > 240 : s === 'B' ? travel > 20 : travel === 0)
    const fps = 600000 / (rows.at(-1).next - rows[0].now)
    const over25 = intervals.filter((x) => x > 25).length
    const p95 = percentile(intervals),
      p99 = percentile(intervals, 0.99),
      gpu95 = percentile(gpu)
    assert.deepEqual(
      [totals.fps, totals.over25, totals.p95, totals.p99, totals.gpuP95, totals.cpuP95, totals.max],
      [rounded(fps), over25, p95, p99, rounded(gpu95), rounded(percentile(cpu)), Math.max(...intervals)],
    )
    const group = [api, height, s].join('-')
    const invKey = edition + '-' + api + '-' + height
    if (!inventory.has(invKey))
      inventory.set(invKey, {
        startup: [],
        bytes: 0,
        upload: 0,
        candidates: 0,
        distant: 0,
        selected: 0,
        fallbacks: 0,
      })
    const inv = inventory.get(invKey)
    inv.startup.push(run.startup)
    for (const row of rows) {
      inv.bytes = Math.max(inv.bytes, row.allocatedBytes)
      inv.upload = Math.max(inv.upload, row.uploadedBytes)
      inv.candidates = Math.max(inv.candidates, row.candidates)
      if (row.tips) {
        inv.distant += row.tips.candidates
        inv.selected += row.tips.triangles
        inv.fallbacks += Number(row.tips.survivors > 2 ** 21)
      }
    }
    if (!groups.has(group)) groups.set(group, {})
    const report = groups.get(group)
    const runs = (report[edition] ??= [])
    runs.push({
      fps,
      p95,
      p99,
      over25,
      max: totals.max,
      cpu: percentile(cpu),
      gpu: gpu95,
    })
  }
}
assert.equal(groups.size, 16)
assert.equal(builds.size, 1)
assert.equal(frames, reservations.length * 4 * 600)
const issues = []
console.log('groups', reservations.length, 'intervals', frames, 'valid GPU receipts', frames)
console.log(
  'api-height-scene edition minFPS p95median p99max >25 max cpu95 gpu95 gpuDelta% strict cadence',
)
for (const group of [...groups.keys()].sort()) {
  const report = groups.get(group)
  const median = (k, name) =>
    percentile(
      report[k].map((t) => t[name]),
      0.5,
    )
  for (const edition of editions) {
    const runs = report[edition]
    assert.equal(runs.length, 3)
    const peak = (k) => Math.max(...runs.map((r) => r[k]))
    const gpu = median(edition, 'gpu')
    const p95 = median(edition, 'p95')
    if (edition !== 'initial') {
      const target = group.endsWith('-D') || group.endsWith('-2160-B')
      const baseline = median('initial', 'gpu')
      if (target && gpu > baseline * 0.9)
        issues.push([edition, group, 'GPU p95 reduction below 10%', rounded(100 * (1 - gpu / baseline))])
      if (!target && p95 > Math.max(...report.initial.map((x) => x.p95)))
        issues.push([edition, group, 'p95 above baseline maximum', p95])
    }
    console.log(
      group,
      edition,
      rounded(Math.min(...runs.map((t) => t.fps))),
      p95,
      peak('p99'),
      runs.reduce((s, r) => s + r.over25, 0),
      peak('max'),
      median(edition, 'cpu'),
      rounded(gpu),
      rounded(100 * (gpu / median('initial', 'gpu') - 1)),
      p95 <= 16.67,
      runs.every((t) => t.fps >= 59.5 && t.p99 <= 16.8 && !t.over25),
    )
  }
}
console.log('Chrome', ...builds)
console.log(
  'edition-api-height startupMedianMs startupMaxMs peakDeclaredBytes peakUploadBytes peakCandidates farSubmittedPct fallbackFrames',
)
for (const [key, inv] of inventory) {
  assert.equal(inv.startup.length, 12)
  console.log(
    key,
    percentile(inv.startup, 0.5),
    Math.max(...inv.startup),
    inv.bytes,
    inv.upload,
    inv.candidates,
    inv.distant ? rounded((100 * inv.selected) / inv.distant) : '-',
    inv.fallbacks,
  )
}
for (const [edition, group, reason, value] of issues) console.log(edition + '/' + group, reason, value)
