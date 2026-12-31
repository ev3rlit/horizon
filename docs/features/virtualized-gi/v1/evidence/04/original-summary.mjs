// Independent A01 checks. No V cache, support or B supplier is inferred from this atmosphere run.
import { gunzipSync } from 'node:zlib'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { dist } from './ledger.mjs'
import { fixture, hash } from '../03/collect.mjs'
import { measure } from '../../../../../../packages/rendering/src/lighting/metrics.ts'
import { unionLength } from '../../../../../../packages/rendering/src/device/shared/timing.ts'
export function verifyOriginal(input) {
  const { id, size, api, trial, raw, summary, admittedAt, end, errors } = input
  const v = fixture.views.find((v) => v.id === id)
  assert(v && ['webgpu', 'webgl2'].includes(api) && ['1', '2', '3'].includes(trial))
  assert.deepEqual(errors, [])
  assert(Date.parse(end) >= Date.parse(admittedAt) && Date.parse(end) - Date.parse(admittedAt) <= 90000)
  assert.equal(raw.status, 'done')
  assert.deepEqual(size, v.size)
  assert.deepEqual(raw.size, v.size)
  assert.equal(raw.frames, 720)
  assert.equal(raw.api, api)
  assert.deepEqual(raw.rows.length, 4 * 720)
  const table = new Map()
  for (const [i, r] of raw.rows.entries()) {
    assert.deepEqual(r.completion, { submission: r.stats.submitted, epoch: r.stats.epoch })
    assert(i === 0 || r.stats.submitted > raw.rows[i - 1].stats.submitted)
    for (const key of ['visibility', 'depth', 'surface', 'lighting', 'composite', 'present'])
      assert.deepEqual(r.grids[key], v.size)
    const t = r.stats.timing
    if (t && t.deviceGeneration === r.stats.epoch && t.gpu != null && t.passes?.length) {
      const passes = t.passes.filter((p) => Number.isFinite(p.milliseconds))
      if (passes.length) table.set(t.deviceGeneration + '.' + t.submission, unionLength(passes))
    }
  }
  const fresh = measure(raw, fixture.segments)
  assert.deepEqual(JSON.parse(JSON.stringify(fresh)), summary)
  const phases = fixture.segments.map((phase, i) => {
    const rows = raw.rows.filter((r) => r.segment === phase)
    const digest = hash(
      rows.map((r) => JSON.stringify([r.id, r.time, r.sourceKey, r.viewKey]) + '\n').join(''),
    )
    assert.equal(rows.length, 720)
    assert.equal(digest, v.motion[Number(phase === 'edit')])
    const gpu = dist(rows.map((r) => table.get(r.stats.epoch + '.' + r.stats.submitted)))
    return {
      ...fresh.segments[i],
      digest,
      completedFrames: rows.length,
      main: gpu,
      allocated: dist(rows.map((r) => r.stats.allocatedBytes)).max,
    }
  })
  return { phases, first: fresh.first }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = (process.argv[2] ?? 'A01') + '-A01',
    root = join(import.meta.dirname, 'raw', id),
    target = join(import.meta.dirname, 'timing', id)
  mkdirSync(target, { recursive: true })
  const seen = new Set(),
    summary = [],
    table = ['view,api,trial,valid,phase,done,fps,p95Ms,mainP95Ms,mainN,firstDoneMs,display']
  for (const f of readdirSync(root)
    .filter((f) => f.endsWith('.json.gz'))
    .sort()) {
    const file = readFileSync(join(root, f)),
      r = JSON.parse(gunzipSync(file))
    const x = {
      file: f,
      id: r.id,
      api: r.api,
      trial: r.trial,
      bundle: r.bundle,
      chrome: r.chrome,
      admittedAt: r.admittedAt,
      end: r.end,
      hash: hash(file),
      valid: false,
      received: r.raw?.rows?.length ?? 0,
      errors: [...r.errors],
    }
    try {
      Object.assign(x, verifyOriginal(r))
      x.valid = true
    } catch (err) {
      if (!x.errors.length) x.errors.push(String(err).slice(0, 480))
    }
    const key = [x.api, x.id, x.trial].join('.')
    assert(!seen.has(key))
    seen.add(key)
    summary.push(x)
    for (const a of x.phases ?? [{}])
      table.push(
        [
          x.id,
          x.api,
          x.trial,
          x.valid,
          a.segment,
          a.completedFrames,
          a.completed?.fps,
          a.completed?.p95,
          a.main?.p95,
          a.main?.n,
          x.first?.doneMs,
          a.display,
        ].join(','),
      )
  }
  writeFileSync(join(target, 'summary.csv'), table.join('\n') + '\n')
  writeFileSync(join(target, 'runs.json'), JSON.stringify(summary, null, 2) + '\n')
  console.log(
    id,
    summary.length,
    summary.filter((r) => r.valid).length,
    summary.find((r) => !r.valid)?.errors,
  )
}
