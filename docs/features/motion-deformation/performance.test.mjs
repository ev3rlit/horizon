import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { verifyCPU, verifyGPU, verifySamples } from './performance.check.mjs'

const evidence = JSON.parse(
  readFileSync(new URL('./performance-evidence.json', import.meta.url), 'utf8'),
)
const tamper = (field, change) => {
  const copy = structuredClone(evidence[field])
  change(copy)
  assert.throws(() => (field === 'cpu' ? verifyCPU(copy) : verifyGPU(copy)), { code: 'ERR_ASSERTION' })
}

test('04 evidence | recompute ranks and uploads even after a changed extract was rehashed', () => {
  const series = readFileSync(
    new URL('./performance-samples.jsonl', import.meta.url),
    'utf8',
  ).replaceAll('\r\n', '\n')
  verifySamples(evidence, series)
  const reject = (edit) => {
    const rows = series
      .trimEnd()
      .split('\n')
      .map((s) => JSON.parse(s))
    edit(rows)
    const text = rows.map((s) => JSON.stringify(s) + '\n').join('')
    const modified = { ...evidence, samplesSha256: createHash('sha256').update(text).digest('hex') }
    assert.throws(() => verifySamples(modified, text), { code: 'ERR_ASSERTION' })
  }
  reject((rows) => rows[0].elapsedNs.fill(1000))
  reject((rows) => (rows[0].firstTick = 119))
  reject((rows) => rows[18].uploads[0][1]--)
  reject((rows) => rows[19].elapsedNs.pop())
  reject((rows) => rows.at(-1).elapsedNs.push(1000))
  reject((rows) => (rows[1].sha256 = rows[0].sha256))
})

test('04 evidence | failed output, missing trial or worse CPU result prevent admission', () => {
  verifyCPU(evidence.cpu)
  tamper('cpu', (c) => c.records.pop())
  tamper('cpu', (c) => (c.records[0].error = 0.00010001))
  tamper('cpu', (c) => c.records.filter((r) => r.name === 'candidate1').forEach((r) => (r.p95 += 100)))
})

test('04 evidence | no dropped view, duplicate charge, stale shadow or hidden transfer', () => {
  verifyGPU(evidence.gpu)
  tamper('gpu', (g) => g.records[0].quality.eyes--)
  tamper('gpu', (g) => (g.records[1].generation = g.records[0].generation))
  tamper('gpu', (g) => g.records.at(-1).quality.stale++)
  tamper('gpu', (g) => g.records[0].transfers['scene.indices']--)
  tamper('gpu', (g) => (g.records[0].history = 0.000101))
  tamper('gpu', (g) => (g.records[0].contact = 0.00101))
  tamper('gpu', (g) => (g.sessions.at(-1).adapter.fallback = true))
})

test('04 evidence | group timing cannot use an unrelated or rejected elapsed value', () => {
  tamper(
    'gpu',
    (g) =>
      (g.sessions
        .find((s) => s.api === 'webgl2')
        .elapsed.find((e) => e.rejectedAt === 'query').rejectedAt = null),
  )
  tamper(
    'gpu',
    (g) => (g.records.find((r) => r.api === 'webgl2' && r.config.views === 2).group = { valid: 240 }),
  )
  tamper('gpu', (g) => (g.records[0].queries = { lost: 240 }))
  tamper('gpu', (g) => g.sessions.find((s) => s.metal).metal.rows[3].unionNs++)
  tamper('gpu', (g) => g.sessions.find((s) => s.metal).metal.rows[3].buffers[1].beginNs--)
})

test('04 evidence | a single promising cell and a rejected first candidate select neither API', () => {
  assert.deepEqual(verifyGPU(evidence.gpu), { webgpu: null, webgl2: null })
  for (const entry of evidence.gpu.decisions) {
    assert.equal(entry.comparisons.length, 1)
    const [first] = entry.comparisons
    assert(!first.pass && first.ms > first.limit && first.bytes > first.cpuBytes)
  }
  const cell = evidence.gpu.records.filter(
    (r) => r.stage === 'indexed' && r.config.views === 2 && r.config.joints === 64,
  )
  assert.equal(cell.length, 1)
  const [baseline] = evidence.gpu.decisions[0].comparisons
  assert(cell[0].bytes < baseline.cpuBytes && cell[0].ms <= baseline.limit)
  tamper('gpu', (g) => (g.decisions[0].selected = 'indexed'))
  tamper('gpu', (g) => (g.decisions[1].comparisons[0].pass = true))
  tamper('gpu', (g) => (g.decisions[0].comparisons[0].limit += 1))
  tamper('gpu', (g) => g.sessions.reverse())
})

test('04 evidence | a stopped slot remains charged, distinct from a completed trial, with its final two ticks', () => {
  const { used, records, interruption } = evidence.gpu
  assert.deepEqual(
    [used, records.length, interruption.lastNormal.tick, interruption.ticks, interruption.missing],
    [54, 53, 181, 182, 58],
  )
  tamper('gpu', (g) => (g.interruption = null))
  tamper('gpu', (g) => g.used--)
  tamper('gpu', (g) => (g.interruption.ms = 15.58))
  tamper('gpu', (g) => (g.interruption.lastReturned.retained.groups = 0))
  tamper('gpu', (g) => g.interruption.lastNormal.tick--)
  tamper('gpu', (g) => (g.interruption.missing = 0))
  tamper('gpu', (g) => g.interruption.bytes--)
  tamper('gpu', (g) => (g.interruption.key.session = 'other'))
  tamper('gpu', (g) => g.interruption.lastReturned.quality[0].body.miss++)
  tamper('gpu', (g) => (g.sessions.at(-1).passed = true))
  tamper('gpu', (g) => g.records.push(g.interruption))
})
