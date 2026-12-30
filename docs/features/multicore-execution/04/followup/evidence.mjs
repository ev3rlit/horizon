import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { readCondition, verify } from '../verify.mjs'
import { archive, here, baseline, build, read, hash, plan, clockResult } from './study.mjs'

const manifests = read(join(here, 'bundles.json'))
const cached = new Map()
export function original(t) {
  const key = [t.stage, t.host, t.id].join('/')
  if (!cached.has(key)) {
    const { report, sha256 } = readCondition(t.stage, t.host, t.id)
    assert(report.complete)
    const digest = join(archive, 'tables/observations.sha256')
    assert.equal(hash(digest), plan.archive)
    assert(
      readFileSync(digest, 'utf8')
        .split('\n')
        .includes(sha256 + '  data/' + key + '.json.gz'),
    )
    cached.set(key, report)
  }
  return cached.get(key)
}
export function checkMeta(m, name) {
  const [family, platform] = name.split('-').slice(-2)
  for (const key of ['node', 'os', 'release', 'arch', 'cpu', 'memory', 'threads'])
    assert.equal(m[key], baseline.machine[key], key)
  assert.equal(m.cores, baseline.machine.threads)
  assert.equal(m.v8, '13.6.233.17-node.50')
  assert.equal(m.head, baseline.revision)
  assert.equal(m.baseline, baseline.build.sha256)
  assert.equal(m.stage, plan.stage)
  assert.equal(m.source, build.source)
  assert.equal(m.tree, build.tree)
  assert.deepEqual(m.hashes, manifests[name].hashes)
  assert.equal(m.inputs, manifests[name].inputs)
  assert.equal(m.family, family)
  assert.equal(m.platform, platform)
  assert.equal(m.isolation, platform === 'web')
  assert.equal(m.tsc, baseline.packages.typescript)
  if (platform === 'web') assert.equal(m.chrome, baseline.machine.chrome)
  assert.equal(m.conditionSet, hash(join(archive, 'conditions.mjs')))
  assert.equal(m.pilot, false)
  assert.equal(m.units, 'us')
  assert.equal(m.power, "Now drawing from 'AC Power'")
  assert.deepEqual(m.args, ['--expose-gc'])
  assert.equal(m.started.power, m.power)
  for (const file of ['plan.json', 'study.mjs', 'environment.mjs', 'prepare.mjs', 'bundles.json'])
    assert(m.scripts[file])
  for (const [file, sha] of Object.entries(m.scripts)) assert.equal(sha, hash(join(here, file)), file)
}
export function checkClock(data) {
  assert(data.complete)
  checkMeta(data.meta, 'meter-web')
  assert(data.meta.scripts['chrome.mjs'])
  assert(data.secure && data.isolated && data.cores === baseline.machine.threads)
  assert.equal(data.stopped.power, data.meta.power)
  for (const arr of [data.empty, data.consecutive]) {
    assert.equal(arr.length, plan.clockCount)
    assert(arr.every((x) => Number.isFinite(x) && x >= 0))
  }
  return clockResult(data)
}
function checkSpans(p, t) {
  const { arms, gc } = p.diagnostics
  const { warm, count } = t.cfg
  assert.deepEqual(Object.keys(arms), [...p.order])
  let cursor = 0
  for (const label of p.order) {
    const diag = arms[label]
    assert.equal(diag.actual, t.same)
    assert.equal(p[label].actual, t.same)
    assert(diag.start.ms >= cursor)
    cursor = diag.start.ms
    assert.equal(diag.spans.length, warm + count)
    for (const [i, [begin, end, user, sys]] of diag.spans.entries()) {
      assert([begin, end, user, sys].every((v) => Number.isFinite(v) && v >= 0))
      assert(begin >= cursor && end >= begin)
      cursor = end
      if (i >= warm) assert.equal(Math.round((end - begin) * 1e6) / 1e3, p[label].elapsed[i - warm])
    }
    assert(diag.end.ms >= cursor)
    cursor = diag.end.ms
  }
  for (const row of gc) assert(row.length === 4 && row.every((x) => Number.isFinite(x) && x >= 0))
}
export function checkPair(t, p, index, power) {
  const expected = original(t).pairs[0]
  assert.equal(p.number, index + 1)
  assert.equal(p.order, plan.order[index])
  assert.equal(p.remaining, 0)
  assert.equal(p.point.power, power)
  assert.equal(p.stopped.power, power)
  assert(Date.parse(p.point.at) <= Date.parse(p.stopped.at))
  assert.equal(p.A.hash, p.B.hash)
  assert.equal(p.A.hash, expected.A.hash, 'archived result')
  if (t.same) checkSpans(p, t)
  else assert(!p.diagnostics)
  for (const label of 'AB') {
    const side = t.same ?? label
    const a = p[label],
      ref = expected[side]
    assert.equal(a.elapsed.length, t.cfg.count)
    assert(a.elapsed.every((x) => Number.isFinite(x) && x >= 0))
    for (const key of [
      'oracle',
      'ticks',
      'commits',
      'summaries',
      'snapshot',
      'last',
      'steps',
      'proof',
      'selection',
    ]) {
      assert.deepEqual(a[key], ref[key], t.id + ' ' + key)
    }
    if (ref.placement) {
      for (const key of [
        'requested',
        'selected',
        'reason',
        'lastPublished',
        'owners',
        'sourcePath',
        'slots',
        'pending',
      ])
        assert.deepEqual(a.placement[key], ref.placement[key], key)
    }
    if (ref.stopped) {
      assert.equal(a.stopped.launched, ref.stopped.launched)
      for (const k of ['alive', 'pending', 'used', 'retiring', 'bytes']) assert.equal(a.stopped[k], 0, k)
      if (!a.stopped.launched) {
        assert.equal(a.timing.length, t.cfg.count)
        assert(a.timing.every((t) => t.packets.length === 0))
        assert.equal((a.startup ?? a.init).packets.length, 0)
      }
    }
    if (ref.blocks) assert(a.blocks.length === 5 && a.blocks.every((x) => Number.isFinite(x) && x >= 0))
  }
}
export function checkReport(t, r) {
  assert(r.complete && !r.pending && !r.error)
  assert.equal(r.phase, t.phase)
  assert.equal(r.mode, t.same ? 'AA' : 'AB')
  assert.deepEqual(r.cfg, t.cfg)
  checkMeta(r.meta, t.bundle)
  assert.equal(r.meta.context.resolutionUs > 0, true)
  assert.equal(r.pairs.length, 5)
  for (const [i, p] of r.pairs.entries()) checkPair(t, p, i, r.meta.power)
  if (!t.same) verify(r, 'B3', t.host, t.id)
}
