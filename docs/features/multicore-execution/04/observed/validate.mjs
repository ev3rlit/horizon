import assert from 'node:assert/strict'
import { actual, baseline, details, nameOf } from './plan.mjs'
import { verifyArms, reference, ns, checkDevice } from '../retest/evidence.mjs'
import { safe, armHealth } from '../retest/environment.mjs'

export function verifyPair(slot, pair) {
  if (slot.host === 'node') return verifyArms(slot, pair)
  const { family, cfg } = details(slot.id)
  assert.equal(family, 'meter')
  assert.equal(pair.order, slot.order)
  const original = reference(slot.id).pairs[0]
  for (const label of slot.order) {
    const a = pair[label]
    const choice = actual(slot, label)
    assert.equal(a.actual, choice)
    assert.equal(a.steps, cfg.count + cfg.warm)
    assert.equal(a.hash, original[choice].hash)
    assert.deepEqual(a.selection, original[choice].selection)
    assert.equal(a.elapsed.length, cfg.count)
    assert.equal(a.blocks.length, 5)
    for (const x of [...a.blocks, ...a.elapsed, a.first, a.close, a.setup, a.compile])
      assert(Number.isFinite(x) && x >= 0)
  }
  assert.equal(pair.A.hash, pair.B.hash)
}
export function check(slot, d, reg) {
  assert.deepEqual(d.slot, slot)
  assert.deepEqual(d.cfg, details(slot.id).cfg)
  checkDevice(d.machine)
  assert.equal(d.bundle, slot.host === 'web' ? 'meter-web' : nameOf(slot))
  assert.deepEqual(d.hashes, reg.programs[d.bundle].hashes)
  assert(d.pid > 0 && d.origin > 0)
  if (slot.host === 'web') {
    assert(d.isolated && d.secure)
    assert.equal(d.chrome, baseline.machine.chrome)
    assert.equal(d.cores, baseline.machine.threads)
  }
  for (const p of [d.before, d.after]) safe(p)
  for (const probe of [d.pre, d.post]) {
    for (const key of ['consecutive', 'empty']) {
      assert.equal(probe[key].length, 8192)
      assert(probe[key].every((x) => Number.isSafeInteger(x) && x >= 0))
    }
  }
  verifyPair(slot, d.pair)
  assert.deepEqual(Object.keys(d.arms), [...slot.order])
  let previous = 0
  for (const side of slot.order) {
    const a = d.arms[side]
    assert.equal(a.choice, actual(slot, side))
    assert(a.start.ms >= previous && a.end.ms >= a.start.ms)
    previous = (a.padded ?? a.end).ms
    if (slot.host === 'node') armHealth(a)
    ns(d.pair[side].elapsed)
  }
  if (slot.role !== 'trace') assert(!d.trace)
  else {
    assert(d.trace.gc.every((row) => row.length === 4 && row.every((t) => Number.isFinite(t) && t >= 0)))
    for (const side of slot.order) {
      const values = d.trace.spans[side]
      assert.equal(values.length, 4 * (d.cfg.warm + d.cfg.count))
      let last = d.arms[side].start.ms
      for (let i = 0; i < values.length; i += 4) {
        const [begin, end, user, kernel] = values.slice(i, i + 4)
        assert(begin >= last && end >= begin && end <= d.arms[side].end.ms && user >= 0 && kernel >= 0)
        last = end
        if (i / 4 >= d.cfg.warm)
          assert.equal(Math.round((end - begin) * 1e6) / 1e3, d.pair[side].elapsed[i / 4 - d.cfg.warm])
      }
    }
  }
}
