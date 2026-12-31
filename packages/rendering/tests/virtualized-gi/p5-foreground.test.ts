import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isolatedForeground } from '../../src/lighting/foreground-samples'
import { admission } from '../../src/lighting/cache-budget'

const labels = ['geometry.draw', 'lighting.observeSurface', 'lighting.ambient', 'present']
function whole(submission: number, gpu = 11, names = labels) {
  return {
    submission,
    timing: {
      submission,
      frame: submission,
      deviceGeneration: 1,
      gpu,
      passes: names.map((label) => ({ label, milliseconds: null as number | null, begin: 0, end: 0 })),
    },
  }
}
const filled = () => {
  const samples = isolatedForeground()
  for (let i = 1; i <= 59; i++) samples.observe(whole(i))
  assert.equal(samples.count(), 59)
  assert.equal(samples.take(true), undefined)
  samples.observe(whole(60))
  assert.equal(samples.count(), 60)
  return samples
}
test('P5 clean completed whole queries bound one step. Repeated, future and stale receipts do not regenerate it', () => {
  const s = filled()
  assert.equal(s.take(true), 11)
  assert.equal(s.take(true), undefined)
  s.observe({ ...whole(60), submission: 61 })
  assert.equal(s.take(true), undefined)
  s.observe({ ...whole(65), submission: 62 })
  s.observe({ ...whole(61), submission: 64 })
  assert.equal(s.take(true), undefined)
  s.observe({ ...whole(63), submission: 65 })
  assert.equal(s.take(true), 11)
  s.observe(whole(66))
  assert.equal(s.take(false), undefined)
  assert.equal(s.take(true), undefined)
  s.observe(whole(67))
  s.observe({ submission: 68, timing: null })
  assert.equal(s.take(true), undefined)
})
test('P5 spent, edited and device-lost observations cannot cross a session or a counter reset', () => {
  const s = filled()
  const r = whole(61)
  r.timing.deviceGeneration++
  s.observe(r)
  assert.equal(s.take(true), undefined)
  s.observe(whole(11))
  assert.equal(s.take(true), undefined)
  const reset = isolatedForeground()
  reset.observe({ ...whole(69), submission: 70 })
  assert.equal(reset.count(), 0)
  assert.equal(reset.take(true), undefined)
})
test('P5 mixed queries, absent stages, invalid duration and resolved intervals never enter the isolated window', () => {
  const s = filled()
  let seq = 61
  for (const label of [
    'probes.face0',
    'lighting.collectReceivers',
    'lighting.readReceivers',
    'lighting.partial',
    'lighting.publish',
    'lighting.hitPublish',
    'lighting.filter2',
    'lighting.layerIndirect',
  ]) {
    s.observe(whole(seq++, 8, [...labels, label]))
    assert.equal(s.take(true), undefined)
  }
  for (const missing of labels.slice(1)) {
    s.observe(
      whole(
        seq++,
        8,
        labels.filter((id) => id !== missing),
      ),
    )
    assert.equal(s.take(true), undefined)
  }
  for (const ms of [-1, NaN, Infinity]) {
    s.observe(whole(seq++, ms))
    assert.equal(s.take(true), undefined)
  }
  const r = whole(seq++)
  r.timing.passes[0]!.milliseconds = 1
  s.observe(r)
  assert.equal(s.take(true), undefined)
  s.observe(whole(seq++, 8))
  assert.equal(s.take(true), 11)
})
test('P5 overload veto, p95, current spike, queue and the existing foreground allowance survive isolation', () => {
  const s = filled()
  const permit = (pending: number, ms: number, seq: number) => {
    s.observe(whole(seq, ms))
    return admission({ pending, timer: true, mainMs: s.take(true), jobMs: 0.25 })
  }
  assert.equal(permit(2, 11, 61).reason, 'queue')
  assert.equal(permit(0, 14, 62).allowed, 0)
  assert.equal(permit(0, 13.91, 63).reason, 'estimate')
  assert.equal(permit(0, 13.5, 64).availableMs, 0.5)
  for (let i = 65; i <= 68; i++) assert.equal(permit(0, 18, i).allowed, 0)
  assert.equal(permit(0, 9, 69).allowed, 0)
  for (let i = 70; i <= 129; i++) s.observe(whole(i, 10))
  assert.equal(s.take(true), 10)
})
