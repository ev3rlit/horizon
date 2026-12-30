// Reuse 04's private, per-arm verifier verbatim. Do not invoke its five-pair
// aggregator for the new protocol, or change the archived verifier on disk.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { tasks } from '../followup/study.mjs'
import { original } from '../followup/evidence.mjs'
import { auditTraces } from '../traces.mjs'
import { details, actual, slots, productMetric, baseline, build, archive, hash } from './schedule.mjs'
import { armHealth, safe } from './environment.mjs'
import { clockGuard, envelope } from '../../02/measurement/model.mjs'
import { join } from 'node:path'

const url = new URL('../verify.mjs?single-arm', import.meta.url)
const hook = registerHooks({
  load(specifier, context, next) {
    if (specifier !== url.href) return next(specifier, context)
    return {
      format: 'module',
      shortCircuit: true,
      source: readFileSync(url, 'utf8') + '\nexport { verifyRun }\n',
    }
  },
})
const { verifyRun } = await import(url.href).finally(() => hook.deregister())
export function reference(id) {
  const t = tasks.find((t) => t.id === id)
  assert(t)
  return original(t)
}
export const ns = (xs) =>
  xs.map((us) => {
    const value = Math.round(us * 1000)
    assert(Number.isSafeInteger(value) && us === value / 1000 && us >= 0)
    return value
  })
export function verifyArms(slot, pair) {
  const { cfg, family } = details(slot.id)
  const expected = reference(slot.id).pairs[0]
  assert.equal(pair.order, slot.order)
  assert.equal(pair.A.hash, pair.B.hash)
  auditTraces({ meta: { family }, cfg, audit: pair.audit })
  for (const label of slot.order) {
    const choice = actual(slot, label)
    const a = pair[label]
    assert.equal(a.actual, choice)
    verifyRun(cfg, family, 'node', choice, a)
    for (const field of [
      'hash',
      'proof',
      'oracle',
      'summaries',
      'steps',
      'commits',
      'ticks',
      'last',
      'snapshot',
      'selection',
      'placement',
      'bytes',
    ]) {
      assert.deepEqual(a[field], expected[choice][field], slot.id + ' ' + label + ' ' + field)
    }
    for (const name of [
      'first',
      'close',
      'before',
      'after',
      ...Object.keys(a).filter((k) =>
        ['setup', 'prelude', 'split', 'compile', 'open', 'installed', 'beforeSplit', 'peak'].includes(k),
      ),
    ]) {
      assert(Number.isFinite(a[name]) && a[name] >= 0, 'invalid ' + name)
    }
    if (cfg.kind === 'worldProfile' && choice === 'B') {
      for (const [i, t] of a.timing.entries()) {
        const runs = t.packets.filter((p) => p[5] === 'run')
        assert.equal(runs.length, 4)
        assert(runs.every((p) => p[6] === 25))
        assert.equal(t.packets.filter((p) => p[5] === 'checkpoint').length, i === 20 || i === 84 ? 4 : 0)
      }
    }
  }
}
export function checkDevice(m) {
  const { threads, chrome, ...rest } = baseline.machine
  assert.deepEqual(m, {
    ...rest,
    threads,
    cores: threads,
    v8: '13.6.233.17-node.50',
    args: ['--expose-gc'],
  })
}
export const nameOf = (slot) => (slot.role === 'trace' ? 'aa-' : '') + details(slot.id).family + '-node'
export function checkIdentity(m, slot, doc) {
  checkDevice(m.machine)
  const name = nameOf(slot)
  assert.equal(m.name, name)
  assert.deepEqual(m.hashes, doc.bundles[name].hashes)
  assert.equal(m.tree, build.tree)
  assert.equal(m.build, build.source)
  assert.equal(m.head, baseline.revision)
  assert.equal(m.lockfile, baseline.lockfile.sha256)
  assert.equal(m.conditionSet, hash(join(archive, 'conditions.mjs')))
  assert.deepEqual(m.cfg, details(slot.id).cfg)
  assert(m.identity.pid > 0 && m.identity.birth > 0 && m.identity.parent > 0 && m.origin > 0)
}
function checkTrace(record, label, cfg) {
  const { gc, spans } = record.trace
  const a = record.arms[label]
  assert(gc.every((row) => row.length === 4 && row.every((v) => Number.isFinite(v) && v >= 0)))
  const xs = spans[label]
  assert.equal(xs.length, 4 * (cfg.warm + cfg.count))
  let prev = a.start.ms
  for (let i = 0; i < cfg.warm + cfg.count; i++) {
    const [start, end, user, sys] = xs.slice(i * 4, i * 4 + 4)
    assert(start >= prev && end >= start && end <= a.end.ms)
    assert(Number.isSafeInteger(user) && Number.isSafeInteger(sys) && user >= 0 && sys >= 0)
    if (i >= cfg.warm) assert.equal(Math.round((end - start) * 1e6), record.ns[label][i - cfg.warm])
    prev = end
  }
}
export function checkResult(slot, record, preClock) {
  const { pair, arms, after, postClock } = record
  assert.deepEqual(slot, slots[slot.no - 1])
  assert.deepEqual(Object.keys(arms), [...slot.order])
  assert.equal(Boolean(record.trace), slot.role === 'trace')
  safe(after)
  verifyArms(slot, pair)
  const flags = []
  let last = 0
  for (const label of slot.order) {
    const arm = arms[label]
    assert.equal(arm.choice, actual(slot, label))
    assert(arm.start.ms >= last)
    last = (arm.padded ?? arm.end).ms
    assert.deepEqual(ns(pair[label].elapsed), record.ns[label])
    if (record.trace) checkTrace(record, label, details(slot.id).cfg)
    flags.push(armHealth(arm))
  }
  const health = flags.includes('unknown') ? 'unknown' : flags.includes('busy') ? 'busy' : 'clear'
  const guards = [preClock, postClock].map(clockGuard)
  assert(guards.every(Boolean), 'clock inadequate')
  const guard = Math.max(...guards)
  const band = envelope(productMetric(slot), record.ns.A, record.ns.B, health, guard)
  return { no: slot.no, block: slot.block, order: slot.order, health, guard, ...band }
}
export function measuredClock(raw) {
  const a = raw.consecutive.filter((t) => t > 0).sort((x, y) => x - y)
  const pick = (xs) => xs[Math.ceil(xs.length * 0.95) - 1]
  return {
    positive: a.length,
    minimumNs: a[0] ?? null,
    positive95: pick(a) ?? null,
    empty95: pick(raw.empty.toSorted((x, y) => x - y)),
    guard: clockGuard(raw),
  }
}
