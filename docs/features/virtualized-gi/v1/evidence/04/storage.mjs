// Runtime.getHeapUsage provides isolated JS heap measures. They exclude native
// driver heaps, alignment, and any releases still queued on the GPU. A bracket
// spanning a resize, reallocation, device epoch or policy is not a joint sample.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { hash, fixture } from '../03/collect.mjs'
import { dist } from './ledger.mjs'

export function snapshot(sample) {
  const { before: a, after: b, heap, policy, agreed, action } = sample
  assert.deepEqual(a.errors, [])
  assert.deepEqual(b.errors, [])
  assert(b.at >= a.at)
  for (const v of [a, b]) {
    assert(v.created >= v.returned && v.created - v.returned === v.count.buffer + v.count.texture)
    for (const n of [v.bytes.texture, v.bytes.buffer, v.resources])
      assert(Number.isSafeInteger(n) && n >= 0)
    assert.equal(v.policy, policy)
    assert.equal(v.pipeline, policy)
    assert(v.bytes.texture + v.bytes.buffer >= v.resources)
  }
  const same =
    a.revision === b.revision && a.frame === b.frame && a.policy === b.policy && a.epoch === b.epoch
  assert.equal(agreed, same)
  if (!same) return null
  assert.deepEqual(a.bytes, b.bytes)
  assert.deepEqual(a.native, b.native)
  const gpu = b.bytes.texture + b.bytes.buffer
  const cpu = heap.usedSize + heap.backingStorageSize
  assert(Number.isFinite(cpu) && cpu > 0)
  return {
    action,
    policy,
    gap: b.at - a.at,
    gpu,
    js: heap.usedSize,
    backing: heap.backingStorageSize,
    cpu,
    total: cpu + gpu,
  }
}
export function allocation(r) {
  const spec = fixture.views.find((s) => s.id === r.id)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.size, spec.size)
  const samples = r.samples
    .map((s) => {
      const target = s.action === 'edit' ? 1 : 0
      for (const v of [s.before, s.after]) {
        assert.deepEqual(
          [v.native, v.frame, v.source, v.api],
          [spec.size, spec.stillView[target], spec.source[target], r.api],
        )
        if (s.policy === 'virtual') assert(v.selection)
      }
      return snapshot(s)
    })
    .filter(Boolean)
  assert(r.samples.length === 33 && samples.length > 0)
  const phases = Object.fromEntries(
    ['open', 'first', 'first+2s', 'edit', 'undo', 'return', 'second', 'second+2s'].map((name) => {
      const set = samples.filter((s) => s.action === name)
      return [
        name,
        {
          n: set.length,
          peak: set.toSorted((a, b) => b.total - a.total)[0] ?? null,
          gpu: dist(set.map((s) => s.gpu)),
          gap: dist(set.map((s) => s.gap)),
        },
      ]
    }),
  )
  const a = phases.open.peak
  const peak = samples.filter((s) => s.policy === 'virtual').toSorted((a, b) => b.total - a.total)[0]
  const gpuTop = r.peaks.at(-1)
  return {
    total: r.samples.length,
    stable: samples.length,
    phases,
    delta: peak && a ? peak.total - a.total : null,
    peak: peak ?? null,
    physical: null,
    missing: Object.entries(phases)
      .filter(([, v]) => !v.n)
      .map(([k]) => k),
    peakApi: gpuTop,
    deltaApi: gpuTop && a ? gpuTop.total - a.gpu : null,
  }
}
function summarize(label) {
  const dir = join(import.meta.dirname, 'storage', label)
  const all = []
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json.gz'))
    .sort()) {
    const b = readFileSync(join(dir, file))
    const r = JSON.parse(gunzipSync(b))
    const row = { file, sha256: hash(b), id: r.id, api: r.api, build: r.build, errors: r.errors.slice() }
    try {
      Object.assign(row, allocation(r))
    } catch (e) {
      if (!row.errors.length) row.errors.push(String(e).slice(0, 450))
    }
    console.log(
      label,
      row.api,
      row.id,
      row.stable,
      row.delta == null ? null : (row.delta / 2 ** 20).toFixed(2),
      row.deltaApi == null ? null : (row.deltaApi / 2 ** 20).toFixed(2),
      row.errors[0] ?? '',
    )
    all.push(row)
  }
  writeFileSync(
    join(import.meta.dirname, 'reports', label + '-storage.json'),
    JSON.stringify(all, null, 2) + '\n',
  )
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const label of process.argv.slice(2)) summarize(label)
