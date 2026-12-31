import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assess, range, checkCpu, checkDevice, checkRss, verifyLedger } from './evaluate.mjs'
import {
  textureBytes,
  ledger,
} from '../../../../../../packages/rendering/tools/offline/budget-resources.mjs'

test('odd mip levels, cube faces, 3D depth and multisampling are charged', () => {
  assert.equal(textureBytes(4, 5, 3, 6, 3, 1, false), (5 * 3 + 2 + 1) * 6 * 4)
  assert.equal(textureBytes(8, 4, 4, 4, 3, 1, true), (64 + 8 + 1) * 8)
  assert.equal(textureBytes(4, 20, 30, 1, 1, 4, false), 20 * 30 * 4 * 4)
  assert.throws(() => textureBytes(undefined, 2, 3, 1, 1, 1, false))
})
test('replacement, release and reacquiring a drawable are accounted once', () => {
  const book = ledger()
  book.store('b', 'buffer', 100)
  book.store('t', 'texture', 100)
  book.step(0)
  book.present('canvas', 64)
  book.store('b', 'buffer', 10)
  book.step(1)
  book.present('canvas', 64)
  book.free('t')
  book.free('t')
  const report = book.snapshot()
  assert.equal(report.presents, 2)
  assert.equal(report.bytes, 74)
  assert.equal(verifyLedger(book.changes, report), 264)
  assert.throws(() => verifyLedger(book.changes.slice(1), report))
  assert.throws(() => verifyLedger(book.changes, { ...report, peak: 265 }))
})
test('memory uses simultaneous process sums, not a sum of unrelated peaks', () => {
  const sample =
    'us,mainBytes,childBytes,childCount,missed\n0,1000,5,1,0\n50000,100,400,2,0\n100000,200,10,1,0\n'
  const r = checkRss(sample)
  assert.equal(r.peak, 1005)
  assert.equal(r.peakChild, 400)
  assert.equal(r.meanPeriodUs, 50000)
  assert.throws(() => checkRss(sample.replace('50000,100', '0,100')))
})
test('warmup does not affect median, but counts for safety. A missed prefix stays missing', () => {
  const make = (round, t) => ({
    round,
    durationS: 70,
    resource: { missing: 0 },
    values: { prepareS: t, firstTileS: t, targetS: t, publishS: t, peakGiB: 1, variance: 1 },
  })
  const rows = [make(0, 50), make(1, 15), make(2, 30), make(3, 20)]
  const a = assess('cpu', 'desert', rows)
  assert.deepEqual(a.values.prepareS, { min: 15, median: 20, max: 30 })
  assert.deepEqual(a.missed, [])
  rows[0].values.peakGiB = 11
  rows[2].values.targetS = null
  assert.deepEqual(assess('cpu', 'desert', rows).missed, ['targetS', 'memory.0', 'quality.2'])
  assert.deepEqual(range([1, null, 3]), { missed: 1 })
  assert.throws(() => range([1, NaN, 2]))
})

// Mutate private copies of actual archived observations. The unmodified control
// must first pass the very same checker, including the trace replay.
function copyTrial(t, folder, stem, traceExt) {
  const root = mkdtempSync(join(tmpdir(), 'offline-evidence-'))
  t.after(() => rmSync(root, { recursive: true }))
  mkdirSync(join(root, folder))
  const read = (ext) => readFileSync(new URL('A/' + folder + '/' + stem + ext, import.meta.url))
  const write = (ext, data) => writeFileSync(join(root, folder, stem + ext), data)
  write(traceExt, read(traceExt))
  const reset = (edit = () => {}) => {
    const row = JSON.parse(read('.json'))
    edit(row)
    write('.json', JSON.stringify(row))
  }
  reset()
  return { root, reset }
}
test('CPU report rejects a substituted prefix, an invented target and a different film', (t) => {
  const { root, reset } = copyTrial(t, 'cpu', '1-structure', '.csv.gz')
  const verify = () => checkCpu(root, 'structure', 1)
  assert.equal(verify().reachedSPP, 256)
  for (const mutate of [
    (row) => {
      row.prefixes[1].sha256 = row.prefixes[0].sha256
    },
    (row) => {
      row.prefixes[1].errors.bridge.nrmse = 0
    },
    (row) => {
      row.targetS = row.prefixes[1].seconds
    },
    (row) => {
      row.publication.key = 'other'
    },
  ]) {
    reset(mutate)
    assert.throws(verify)
  }
})
test('preview report rejects a missing presentation, drifted camera or understated peak', (t) => {
  const { root, reset } = copyTrial(t, 'gpu', 'webgl2.structure.1', '.changes.json.gz')
  const verify = () => checkDevice(root, 'webgl2', 'structure', 1)
  assert.equal(verify().readbacks.length, 2)
  for (const mutate of [
    (row) => {
      row.resources.presents--
    },
    (row) => {
      row.elapsedMs.pop()
    },
    (row) => {
      row.camera.position[0] += 0.01
    },
    (row) => {
      row.resources.peak--
    },
    (row) => {
      row.p95Ms /= 2
    },
  ]) {
    reset(mutate)
    assert.throws(verify)
  }
})
