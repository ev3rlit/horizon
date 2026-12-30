import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { audit, counts } from './layers.mjs'
import {
  percentile,
  summarize,
  unpack,
  verifyTrial,
} from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'

const rows = () => unpack(fileURLToPath(new URL('A.json.gz', import.meta.url)))
test('check both instrumented frames against the native inputs and the original rays', () => {
  const reference = unpack(fileURLToPath(new URL('A.layers.json.gz', import.meta.url)))
  const data = structuredClone(reference)
  const visit = 'probe.visits.webgpu.1.0.json'
  const second = data[visit].frames[1]
  // Pruning work is allowed. Silently omitting a secondary ray is not.
  second.stats.counters[6]--
  const [first] = counts(data, reference)
  assert.equal(first.rays, 9980695)
  assert.equal(first.transportMs, 1399.652352)
  data['probe.base.webgpu.1.0.json'].frames[0].gpu.valid = false
  assert.equal(counts(data, reference)[0].transportMs, null)
  second.stats.counters[2]--
  assert.throws(() => counts(data, reference), /rays/)
  second.stats.counters[2]++
  data[visit].bundle = 'a'.repeat(64)
  assert.throws(() => counts(data, reference), /bundle/)
  delete data[visit]
  assert.throws(() => counts(data, reference), /missing/)
})
test('independent films and history-bearing canvases both have to match', () => {
  const reference = unpack(fileURLToPath(new URL('A.layers.json.gz', import.meta.url)))
  const data = structuredClone(reference)
  assert.deepEqual(audit(data, reference), {
    checked: 390,
    pixels: 79901600,
    presented: 6,
    changes: [],
  })
  data['audit.base.webgpu.1.0.json'].frames[3].layers.indirect = '1'.repeat(64)
  const probe = data['probe.base.webgl2.2.0.json']
  probe.image.sha256 = '2'.repeat(64)
  assert.deepEqual(audit(data, reference).changes, [
    ['webgpu', 1, 184, 'indirect'],
    ['webgl2', 2, 185, 'canvas'],
  ])
  probe.frames[1].stats.historyFrames = 1
  assert.throws(() => audit(data, reference))
})
test('the 274th ordered interval is the p95 of 288, including fifteen misses', () => {
  const times = Array.from({ length: 288 }, (_, i) => 288 - i)
  assert.equal(percentile(times), 274)
  assert.equal(percentile([...Array(273).fill(32), ...Array(15).fill(34)]), 34)
  assert.equal(percentile([...Array(274).fill(32), ...Array(14).fill(34)]), 32)
  assert.throws(() => percentile([]))
  assert.throws(() => percentile([1, NaN, 3]))
})
test('no warm-up substitution or concatenation of truncated runs', () => {
  const data = rows()
  const { items } = summarize(data)
  const name = 'fixed.webgpu.structure'
  assert.equal(items[name].full, null)
  assert.equal(items[name].thirty, false)
  assert.equal(items[name].impossible, true)
  assert.equal(items[name].sample.count.median, 16)
  assert.throws(() => summarize(data.filter((r) => r.run !== 0)))
  assert.throws(() => summarize([...data, data[0]]))
  const partial = data.find((r) => !r.complete)
  assert.throws(() => verifyTrial({ ...partial, complete: true }))
})
test('paired speed and standalone speed cover different frame counts when a run ends early', () => {
  const baseline = rows()
  const candidate = unpack(fileURLToPath(new URL('B3.json.gz', import.meta.url)))
  const name = 'moving.webgpu.structure'
  const standalone = summarize(candidate).items[name]
  const paired = summarize(candidate, baseline).items[name]
  assert.equal(standalone.paired.count, 112)
  assert.equal(paired.paired.count, 46)
  assert.equal(paired.paired.before.count.median, 46)
  assert.equal(paired.paired.after.count.median, 46)
  assert.equal(paired.full, null)
  assert.equal(paired.thirty, false)
  assert.deepEqual(paired.sameEnds, [null, null, null, null])
})
test('reject a smaller canvas, path holes, repeated time, invalid histories and switched workloads', () => {
  const sample = rows()[0]
  for (const mutate of [
    (r) => {
      r.size[0]--
    },
    (r) => {
      r.frames[0].paths--
    },
    (r) => {
      r.frames[0].stats.historyFrames = 8
    },
    (r) => {
      r.frames[1].frame = 0
    },
    (r) => {
      r.frames[1].viewKey = r.frames[0].viewKey
    },
    (r) => {
      r.frames[1].stats.uploads = 1
    },
    (r) => {
      r.frames[2].stats.readbackBytes = 64
    },
    (r) => {
      r.frames[3].interval = 0.25
    },
    (r) => {
      r.policy.maxBounces--
    },
    (r) => {
      r.policy.iterations--
    },
    (r) => {
      r.image.bytes--
    },
    (r) => {
      r.durationMs = 90001
    },
    (r) => {
      r.device += ' software'
    },
  ]) {
    const copy = structuredClone(sample)
    mutate(copy)
    assert.throws(() => verifyTrial(copy), String(mutate))
  }
})
test('compare only identical input windows and actual driver generations', () => {
  const baseline = rows()
  for (const mutate of [
    (r) => {
      r.frames[3].viewKey = 'a'.repeat(64)
    },
    (r) => {
      r.chrome = 'another'
    },
    (r) => {
      r.source = '0'.repeat(64)
    },
  ]) {
    const candidate = structuredClone(baseline)
    mutate(candidate[0])
    assert.throws(() => summarize(candidate, baseline), String(mutate))
  }
})
