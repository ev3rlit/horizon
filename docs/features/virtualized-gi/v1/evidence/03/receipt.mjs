// Rebuild the compact V0 receipt from the local products and raw browser jobs.
// Do not combine captures from differently built products or count a failed job.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { collect, fixture, hash } from './collect.mjs'
import { validateVirtual } from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const root = process.argv[2]
assert(root, 'Pass a V0 archive containing standalone, editor and runs')
const product = (host) => {
  const dir = join(root, host)
  const digest = createHash('sha256')
  for (const relative of readdirSync(dir, { recursive: true })
    .filter((n) => /\.(html|js|css|wasm)$/.test(n))
    .sort())
    digest
      .update(relative)
      .update('\0')
      .update(readFileSync(join(dir, relative)))
  return digest.digest('hex')
}
const builds = { standalone: product('standalone'), editor: product('editor') }
const dir = join(root, 'runs')
const reports = []
for (const filename of readdirSync(dir)
  .filter((f) => f.endsWith('.json.gz'))
  .sort()) {
  const raw = readFileSync(join(dir, filename))
  const record = JSON.parse(gunzipSync(raw))
  const { host, build, view, api, mode, adapter, chrome, admittedAt, size, system, requested } = record
  assert.equal(build, builds[host])
  assert.equal(requested, 'V')
  assert.deepEqual(record.errors, [])
  const expected = fixture.views.find((v) => v.id === view)
  assert.deepEqual(size, expected.size)
  assert.equal(record.input, hash(JSON.stringify(expected)))
  const check = ({ name, sha256 }) => {
    const bytes = readFileSync(join(dir, name))
    assert.equal(hash(bytes), sha256, name)
    return bytes
  }
  const item = {
    filename,
    sha256: hash(raw),
    host,
    api,
    view,
    mode,
    size,
    adapter,
    chrome,
    admittedAt,
    power: system.power,
  }
  if (mode === 'display') {
    item.steps = record.steps.map((s) => {
      if (s.image) check(s.image)
      return [s.step, s.stats?.policy ?? null, s.stats?.published ?? null, s.stats?.support ?? null]
    })
    assert.deepEqual(
      item.steps.map((s) => s[0]),
      ['open', 'move', 'edit', 'undo', 'direct', 'hybrid', 'virtual', 'close', 'reopen', 'live'],
    )
    assert.deepEqual(
      item.steps.slice(4, 7).map((s) => s[1]),
      ['direct', 'hybrid', 'virtual'],
    )
    item.actualDisplay = null
    item.pixel = !!record.pixel
  } else if (mode === 'layers') {
    const { stats, coverage, closure, frame, files, count, elapsedMs } = record.capture
    validateVirtual(stats)
    assert.equal(frame.sourceKey, expected.source[0])
    assert.equal(frame.viewKey, expected.stillView[0])
    assert.equal(closure.pass, true)
    const data = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, check(v)]))
    const n = size[0] * size[1]
    assert.equal(data.surface.length, n)
    assert.equal(data.confidence.length, 4 * n)
    assert.equal(closure.channels, 3 * n)
    let visible = 0,
      nonzero = 0,
      covered = 0,
      indirectAtSupported = 0
    for (let i = 0; i < n; i++) {
      const c = data.confidence.readFloatLE(i * 4)
      visible += data.surface[i]
      nonzero += Number(c > 0)
      covered += Number(c >= 0.8)
      if (c > 0 && [0, 4, 8].some((offset) => data.indirect.readFloatLE(i * 12 + offset) > 0))
        indirectAtSupported++
    }
    assert.deepEqual([visible, nonzero, covered], [coverage.visible, coverage.nonzero, coverage.covered])
    Object.assign(item, {
      count,
      elapsedMs,
      coverage,
      indirectAtSupported,
      closure,
      virtual: stats.virtual,
      published: stats.published,
      bound: stats.support,
      budget: stats.budget,
    })
  } else {
    assert.equal(mode, 'timing')
    const timing = collect(record)
    assert.deepEqual(timing.events, record.timing.events)
    Object.assign(item, {
      frames: record.raw.frames,
      full: timing.full,
      strictPolicy: timing.strictPolicy,
      events: timing.events,
    })
  }
  reports.push(item)
}
assert(reports.length > 0)
const baseline = JSON.parse(readFileSync(new URL('build.json', import.meta.url)))
const diagnostics = {}
for (const mode of ['receiver', 'split']) {
  const dir = new URL(mode + '/', import.meta.url)
  diagnostics[mode] = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((filename) => {
      const bytes = readFileSync(new URL(filename, dir))
      const row = JSON.parse(bytes)
      assert.equal(row.bundle, baseline.bundles[mode].current)
      assert.deepEqual(row.errors, [])
      assert.equal(row.time, 7.68)
      return { filename, sha256: hash(bytes) }
    })
}
console.log(JSON.stringify({ builds, diagnostics, reports }, null, 2))
