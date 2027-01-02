/** Recompute diagnostics, without pooling frames across independent sessions. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { archive, apis, passes, checkGroup } from './archive'
import { inspectSubmissions, type Submission } from '../radiance-continuous-check'
import { summarizeLedger, sha } from '../radiance-continuous-ledger'
import { median } from './measure'

const [series, dir, output, subset] = process.argv.slice(2)
const raw = series === 'continuous'
assert(raw || series === 'hosts')
// A focused motion control must never be accepted as a complete host matrix.
assert(subset === undefined || (!raw && subset === 'standalone-motion'))
const hosts = raw || subset ? ['standalone'] : ['standalone', 'editor']
const kinds = subset ? (['motion'] as const) : (['motion', 'still'] as const)
const keys = apis.flatMap((api) =>
  hosts.flatMap((host) => kinds.flatMap((kind) => passes.map((trial) => ({ api, trial, host, kind })))),
)
const filenames = keys.map(
  ({ api, trial, host, kind }) => [series, api, trial, host, kind].join('-') + '.json',
)
const store = archive(dir, filenames, (name, i) => {
  if (!raw) return readFileSync(join(dir, name), 'utf8')
  const { api, trial, kind } = keys[i]
  const path = join(dir, kind === 'motion' || trial === 1 ? 'continuous' : 'still-' + trial)
  const files = readdirSync(path).filter(
    (f) =>
      f.startsWith([api, trial, kind].join('-') + '-') &&
      f.endsWith('.json') &&
      !f.endsWith('.summary.json'),
  )
  assert.equal(files.length, 1)
  const text = readFileSync(join(path, files[0]), 'utf8')
  const saved = JSON.parse(readFileSync(join(path, files[0].replace('.json', '.summary.json')), 'utf8'))
  assert.deepEqual(summarizeLedger(text), saved)
  return text
})
const runs = keys.map(({ api, host, kind, trial }, i) => {
  const text = store.get(filenames[i])
  const data = JSON.parse(text)
  const rows: Submission[] = data.rows
  assert.equal(api, data.api)
  assert.equal(trial, data.trial)
  assert.equal(kind, data.kind)
  assert.equal(host, raw ? data.view : data.host)
  assert.equal(data.seed, 703)
  assert.equal(raw ? data.simulationHz : data.hz, 60)
  assert.equal(data.inputHash, sha(JSON.stringify(rows.map((r) => r.tick))))
  const first = rows[0].frame
  const summary = raw
    ? summarizeLedger(text)
    : inspectSubmissions(
        kind,
        rows.map((r) =>
          r.gpuFrame !== null && r.gpuFrame < first ? { ...r, gpuMs: null, gpuFrame: null } : r,
        ),
      )
  if (!raw) {
    assert.deepEqual(data.summary, summary)
    assert.equal(data.ratio, 1)
    assert.equal(first, data.first.frame + 1)
    assert.equal(data.box.width, 1920)
    assert.equal(data.box.height, 1080)
    assert.deepEqual(data.first.size, [1920, 1080])
    assert.equal(data.first.bytes, 526776)
    assert.equal(rows[0].uploadBytes, kind === 'still' ? 32 : 0)
    assert(rows.slice(1).every((r) => r.uploadBytes === (kind === 'still' ? 0 : 32)))
  }
  assert.equal(summary.display.status, 'display.unknown')
  assert.equal(summary.changes, kind === 'motion' ? 719 : 0)
  const { overall, raf, submit, gpuMissing, frames } = summary
  const setup = raw ? data.openToFirstSubmitMs : data.readyMs
  const { cpuMs, gpuMs, estimatedBytes, uploadBytes, sampledHeapChange } = overall
  return {
    api,
    host,
    kind,
    trial,
    session: data.session,
    origin: data.timeOrigin,
    browser: data.browser,
    fingerprint: raw ? data.build : data.fixture,
    hash: sha(text),
    frames,
    setup,
    firstUpload: rows[0].uploadBytes,
    restUpload: uploadBytes - rows[0].uploadBytes,
    elapsed: raf.durationMs,
    rafHz: raf.fps,
    raf95: raf.intervalMs.p95,
    returnHz: submit.fps,
    return95: submit.intervalMs.p95,
    cpuMs,
    gpuMs,
    gpuMissing,
    estimatedBytes,
    sampledHeapChange,
    display: summary.display.status,
  }
})
for (const key of ['session', 'origin'] as const)
  assert.equal(new Set(runs.map((r) => r[key])).size, runs.length)
for (const key of ['browser', 'fingerprint'] as const)
  assert.equal(new Set(runs.map((r) => r[key])).size, 1)
const groups = keys
  .filter((k) => k.trial === 1)
  .map(({ api, kind, host }) => {
    const group = runs.filter((r) => r.api === api && r.kind === kind && r.host === host)
    checkGroup(group)
    const p95 = (k: 'cpuMs' | 'gpuMs') =>
      group.every((r) => r[k] !== null) ? median(group.map((r) => r[k]!.p95)) : null
    return {
      api,
      kind,
      host,
      cpu95: p95('cpuMs'),
      gpu95: p95('gpuMs'),
      frames: group.map((r) => r.frames),
      missing: group.reduce((n, r) => n + r.gpuMissing, 0),
      setup: median(group.map((r) => r.setup)),
      firstUpload: group.map((r) => r.firstUpload),
      restUpload: group.map((r) => r.restUpload),
      display: 'display.unknown',
    }
  })
store.save(output)
console.log(JSON.stringify({ groups, runs }, null, 2))
