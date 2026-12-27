import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { aerialSignals, auditRoad, orderEvidence, readers, timedGl, verifiedPairs } from './road.mjs'

const data = JSON.parse(
  gunzipSync(
    readFileSync('docs/features/graphics/v1/measurements/recovery/webgl2-720-temporal-baseline.json.gz'),
  ),
)
const sample = data.runs[0].data.measures[60]

test('the qualified GL road recovers all four cost series and the historical 720p images', async () => {
  const rows = Object.values(await auditRoad({ heights: [720] }))
  assert.equal(rows.length, 4)
  assert.equal(
    rows.reduce((n, v) => n + v.count, 0),
    133431,
  )
  for (const r of rows) {
    assert.equal(r.stats.valid, 1200)
    assert(r.max <= 0.001 && r.ratio.max < 1 && r.cross99 <= 1)
  }
})

test('reject the wrong layer, reader, submission, or timing even when the summary is unchanged', () => {
  assert(timedGl(sample, true, false) > 0)
  for (const change of [
    (r) => r.timing.submissions[0]++,
    (r) => r.timing.batches.find((b) => b.labels.includes('atmosphere.aerial')).labels.fill('road.hit'),
    (r) => r.timing.rawQueryMs++,
    (r) => (r.timing.batches[0].signalMs += r.idleMs),
    (r) => r.shadowReads[0].revision++,
    (r) => (r.shadowReads[2].pass = r.shadowReads[0].pass),
  ]) {
    const r = structuredClone(sample)
    change(r)
    assert.throws(() => timedGl(r, true, false))
  }
  assert.throws(() => timedGl(sample, false, false))
})
test('a partial integral has its own required read of the published shadow pair', () => {
  const r = structuredClone(sample)
  assert.throws(() => readers(r, true))
  r.shadowReads.push({ ...r.shadowReads[0], pass: 'atmosphere.aerialPrefixes' })
  readers(r, true)
  assert.throws(() => readers(r, false))
  r.shadowReads.at(-1).mix = 0
  assert.throws(() => readers(r, true))
})

test('a mixed group cannot be attributed to the aerial integration alone', () => {
  const batches = [
    { labels: ['atmosphere.aerial', 'atmosphere.aerial'], signalMs: 5 },
    { labels: ['other', 'atmosphere.aerial'], signalMs: 7 },
    { labels: ['atmosphere.aerialPrefixes'], signalMs: 11 },
    { labels: ['other'], signalMs: 17 },
  ]
  const r = aerialSignals([{ timing: { batches } }])
  assert.equal(r.layers.p50, 2)
  assert.equal(r.isolatedMs.p50, 5)
  assert.equal(r.sharedMs.p50, 18)
})

test('both corrected resolutions pass image checks yet miss the cost target', async () => {
  const rows = await auditRoad({ versions: 'registered' })
  for (const h of [720, 1080])
    for (const mode of ['temporal', 'taa']) {
      const a = rows['webgl2-' + h + '-' + mode + '-baseline']
      const b = rows['webgl2-' + h + '-' + mode + '-covered']
      assert.equal(b.same, 120)
      assert.equal(b.stats.valid, 1200)
      assert.equal(b.deviation, a.deviation)
      assert(b.reveal < a.reveal)
      assert(b.adoption.image && !b.adoption.enough && !b.adoption.pass)
    }
})

test('all four spatial settings preserve every display byte and pass the moving controls', async () => {
  const rows = await auditRoad({ versions: 'registered', paired: verifiedPairs })
  for (const h of [720, 1080])
    for (const mode of ['native', 'spatial']) {
      const k = 'webgl2-' + h + '-' + mode + '-'
      const baseline = rows[k + 'baseline'],
        candidate = rows[k + 'prefix']
      assert.deepEqual([candidate.same, candidate.stats.valid], [240, 1200])
      assert.equal(candidate.stats.peak - baseline.stats.peak, 229376)
      assert(candidate.adoption.pass)
      assert.equal(candidate.adoption.orders.length, 2)
      assert(candidate.adoption.orders.every(({ idle50, idle95 }) => idle50 <= 0.95 && idle95 <= 1.1))
    }
})

test('AB/BA requires the timing and the light read at each frame, even with unchanged totals', () => {
  const open = (version) =>
    JSON.parse(
      gunzipSync(
        readFileSync(
          'docs/features/graphics/v1/measurements/recovery/webgl2-720-native-' + version + '.json.gz',
        ),
      ),
    )
  const source = (version) => {
    const { capture } = open(version)
    return { id: capture.id, capture }
  }
  const a = source('baseline'),
    b = source('prefix')
  const ctx = {
    spec: { height: 720 },
    mode: 'native',
    version: 'prefix',
    verify: () => {},
    local: false,
  }
  const original = open('prefix.controls')
  const check = (orders) => orderEvidence(orders, ctx, a, b)
  assert.equal(check(original).length, 2)
  for (const mutate of [
    (v) => v.timing.submissions[0]++,
    (v) => v.timing.rawQueryMs++,
    (v) => v.shadowReads.pop(),
    (v) => v.cycles[0][2]++,
    (v) => v.light[3]++,
    (v) => v.cascades++,
  ]) {
    const changed = structuredClone(original)
    mutate(changed.visits[2].data.rows[117].evidence)
    assert.throws(() => check(changed))
  }
})

test('both lighting changes keep the corrected images, including local regressions', async () => {
  const rows = await auditRoad({ heights: [720, 1080], versions: 'registered', paired: verifiedPairs })
  for (const height of [720, 1080])
    for (const mode of ['temporal', 'taa']) {
      const base = 'webgl2-' + height + '-' + mode + '-'
      const a = rows[base + 'covered'],
        b = rows[base + 'coveredSky']
      assert.equal(b.stats.peak - a.stats.peak, 229376)
      assert.equal(b.reveal, a.reveal)
      assert.equal(b.deviation, a.deviation)
      assert.deepEqual([b.adoption.priorFrames, b.adoption.priorError], [240, 0])
      assert(b.adoption.prior && b.adoption.image)
      assert.equal(b.stats.valid, 1200)
      assert(b.adoption.enough && b.adoption.pass)
    }
})
