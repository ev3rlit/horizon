// An independent reader. No engine, fixture, runner or aggregation code is imported.
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { auditTraces, coverage, owners } from './traces.mjs'

const dir = import.meta.dirname
const parsed = (path) => JSON.parse(readFileSync(path))
export const sha = (body) => createHash('sha256').update(body).digest('hex')
const baseline = parsed(join(dir, '../03/baseline.json'))
const evidence = parsed(join(dir, '../03/evidence.json'))
const limits = {
  run: 8,
  hello: 8,
  install: 16,
  advance: 8,
  prepare: 8,
  checkpoint: 32,
  finish: 8,
  release: 8,
  attach: 32,
}
export function sealed() {
  assert.equal(sha(readFileSync(join(dir, '../03/evidence.json'))), baseline.sealedEvidence.sha256)
  for (const [path, h] of Object.entries(evidence))
    assert.equal(sha(readFileSync(join(dir, '..', path))), h, path)
}
export function matrix(host) {
  const expected = new Map()
  const cases = (family, kind, n, workers, details = {}) => {
    const id = [kind, n, workers, ...Object.values(details)].join('-')
    const warm = family === 'meter' ? 50 : 20
    expected.set(id, {
      family,
      cfg: { id, kind, n, workers, ...details, warm, count: warm === 50 ? 500 : 100 },
    })
  }
  for (const n of [32, 1025, 8192])
    for (const adds of [1, 8, 32]) for (const k of ['stock', 'batch']) cases('meter', k, n, 0, { adds })
  cases('meter', 'stock', 8192, 0, { adds: 0 })
  for (const exclude of ['dependency', 'record', 'effects', 'target', 'division'])
    cases('meter', 'fallback', 1025, 0, { adds: 1, exclude })
  for (const n of [1, 10, 100]) {
    cases('world', 'sync', n, 0)
    for (const w of [1, 2, 4]) if (w <= n) cases('world', 'resident', n, w)
  }
  for (const k of ['skew', 'worldProfile']) cases('world', k, 100, 4)
  for (const reason of ['build', 'observation', 'unsupported', 'unmeasured'])
    cases('world', 'worldAuto', 10, 4, { reason })
  if (host === 'web') {
    cases('screen', 'screen', 100, 4)
    cases('execution', 'executionProfile', 32, 4)
  }
  for (const mode of ['prepare', 'sessions']) {
    const width = mode === 'sessions' ? 4 : 2
    for (const n of width === 4 ? [8, 32] : [4, 16, 32, 64]) {
      cases('execution', 'auto', n, width, { mode })
      cases('execution', 'prior', n, 0, { mode })
      for (let w = 1; w <= width; w *= 2) cases('execution', mode, n, w)
    }
  }
  for (const n of [16, 32]) cases('joint', 'joint', n, 4)
  return expected
}
const hash = (s) => assert.match(s, /^[a-f0-9]{64}$/)
const finite = (xs) => {
  for (const x of xs) assert(Number.isFinite(x) && x >= 0, 'invalid sample ' + x)
}
function summary(r, n, expected) {
  assert.equal(r.length, n)
  if (expected) assert.deepEqual(r, expected)
  for (const row of r) {
    assert.equal(row.length, 3)
    assert(row.every(Number.isFinite) && row[1] <= row[2])
  }
}
function packets(trace, elapsed, seen, cap) {
  const { host, front, untilReply, commit, managed } = trace
  finite([host, front, untilReply, commit, managed])
  assert(
    host <= elapsed + 0.005 && Math.abs(front + untilReply + commit - elapsed) < 0.005 && managed <= cap,
    'timing conservation',
  )
  let moved = 0
  const work = []
  for (const p of trace.packets) {
    assert.equal(p.length, 17)
    const [
      kind,
      slot,
      gen,
      lease,
      req,
      phase,
      rows,
      bytes,
      reply,
      transfer,
      issued,
      sent,
      start,
      end,
      arrived,
      done,
      cpu,
    ] = p
    assert(kind === 0 || kind === 1)
    assert(gen > 0 && lease > 0 && slot >= 0 && slot < 16 && req > 0)
    assert(
      bytes > 0 &&
        reply > 0 &&
        transfer <= reply &&
        bytes <= limits[phase] * 1048576 &&
        reply <= limits[phase] * 1048576,
      'payload ' + phase,
    )
    finite([rows, bytes, reply, transfer, issued, sent, arrived, done, cpu])
    assert(
      issued <= sent &&
        sent <= arrived &&
        arrived <= done &&
        done <= elapsed + 0.01 &&
        Number.isFinite(start) &&
        end >= start,
      'packet timestamps',
    )
    const k = lease + '/' + slot + '/' + gen
    assert(req > (seen.get(k) ?? 0), 'duplicate or reordered receipt ' + k + '/' + req)
    seen.set(k, req)
    moved += transfer
    if (rows > 0) work.push({ kind, slot, start, end })
  }
  return { moved, work }
}
function verifyRun(cfg, family, host, side, run) {
  const { count, warm, n, workers, kind } = cfg,
    total = count + warm
  const cap = (host === 'web' ? 128 : 256) * 1048576
  hash(run.hash)
  assert.equal(run.elapsed.length, count)
  finite(run.elapsed)
  if (family === 'meter') {
    const batch = side === 'B' && kind === 'batch'
    assert.equal(run.steps, total)
    assert.equal(run.blocks.length, 5)
    finite(run.blocks)
    if (kind !== 'stock' || side === 'B') {
      assert.equal(run.selection.batch, batch ? total : 0)
      assert.equal(run.selection.scalar, batch ? 0 : total)
      assert.equal(run.selection.rows, batch ? total * n : 0)
      assert.equal(run.selection.peakBytes, batch ? 16 * n : 0)
      assert.equal(run.selection.last, batch ? 'batch' : 'scalar')
      const reasons = {
        division: 'dependency',
        dependency: 'dependency',
        record: 'observer',
        effects: 'effects',
        target: 'target',
      }
      if (!batch)
        assert.equal(
          run.selection.excluded.reason,
          kind === 'fallback' && side === 'B' ? reasons[cfg.exclude] : 'disabled',
        )
    }
    if (cfg.exclude === 'record') assert.equal(run.recorded, total)
    return
  }
  if (family !== 'execution') {
    assert.deepEqual(
      run.ticks,
      Array.from({ length: total }, (_, i) => 87 + i),
    )
    if (kind === 'sync') {
      assert.equal(run.proof.checked, n * total)
      return
    }
  }
  if (kind === 'sync') assert.fail('missing ticks')
  const { stopped } = run
  for (const k of ['used', 'retiring', 'pending', 'alive', 'bytes'])
    assert.equal(stopped[k], 0, 'leak ' + k)
  assert(stopped.high <= cap)
  assert.equal(run.timing.length, count)
  const overlap = { 0: 0, 1: 0, across: 0 },
    seen = new Map()
  const actualWidth =
    family === 'joint'
      ? side === 'A'
        ? 8
        : 4
      : side === 'A' || ['prior', 'worldAuto', 'auto'].includes(kind)
        ? 0
        : workers
  assert.equal(stopped.launched, actualWidth, 'unexpected worker boot')
  if (family !== 'joint') {
    const startup = run.startup ?? run.init
    packets(startup, run.open + (run.setup ?? 0), seen, cap)
    for (const phase of ['hello', 'install'])
      assert.equal(startup.packets.filter((p) => p[5] === phase).length, actualWidth, phase)
  }
  for (let i = 0; i < count; i++) {
    coverage(run, cfg, family, side, i)
    const interval = run.timing[i],
      elapsed = run.elapsed[i]
    const sample = kind === 'joint' && side === 'A' ? run.world[i] : elapsed
    const { moved, work } = packets(interval, sample, seen, cap)
    for (const k of [0, 1, 'across']) {
      if (
        work.some((a) =>
          work.some(
            (b) =>
              a.slot !== b.slot &&
              (k === 'across' ? a.kind !== b.kind : a.kind === k && b.kind === k) &&
              Math.max(a.start, b.start) < Math.min(a.end, b.end),
          ),
        )
      )
        overlap[k]++
    }
    if (kind === 'prepare' && side === 'B') assert.equal(moved, 8 * n * n, 'field transfer')
    if (kind === 'joint' && side === 'A') {
      const trace = run.terrainTiming[i]
      const duration = trace.front + trace.untilReply + trace.commit
      packets(trace, duration, seen, cap)
      assert(Math.abs(elapsed - sample - duration) < 0.005)
    }
    if (kind === 'joint' && side === 'B') {
      assert(elapsed >= run.world[i] && elapsed >= run.execution[i])
      const world = new Set(work.filter((r) => r.kind === 0).map((r) => r.slot))
      const batch = new Set(work.filter((r) => r.kind === 1).map((r) => r.slot))
      assert.deepEqual([...world].sort(), [0, 1])
      assert.deepEqual([...batch].sort(), [2, 3])
    }
  }
  hash(run.oracle)
  if (family === 'execution') {
    const sessions = kind === 'prepare' || cfg.mode === 'prepare' ? 1 : 4
    assert.equal(run.last, total)
    assert.equal(run.proof.grid, n * n)
    assert.equal(run.proof.fields, 2)
    if (run.selection.selected !== 'P0') {
      assert.equal(run.selection.pending, 0)
      assert.equal(run.selection.state, 'open')
      assert.equal(run.selection.lastPublished, total)
      assert(run.selection.bytes <= cap)
    }
    assert.equal(run.proof.rounds, total)
    assert.equal(run.proof.checked, run.proof.verified.A + run.proof.verified.B)
    assert(run.proof.verified.B >= total * 2 * sessions)
    if (kind !== 'prior') assert(run.proof.verified.A >= total * 2 * sessions)
    assert.equal(run.summaries.length, total)
    for (const row of run.summaries) summary(row, sessions)
    const pick =
      kind === 'auto' || side === 'A' || kind === 'prior'
        ? kind === 'prior' && side === 'A'
          ? 'P0'
          : 'serial'
        : sessions === 1
          ? 'prepare'
          : 'sessions'
    assert.equal(run.selection.selected, pick)
    assert.equal(run.selection.workers, ['sessions', 'prepare'].includes(pick) ? workers : 0)
    if (kind === 'auto' && side === 'B') assert.equal(run.selection.reason, 'unmeasured')
    if (kind === 'executionProfile' && side === 'B') assert.equal(run.selection.reason, 'measured')
    if (side === 'B' && workers > 1 && pick !== 'serial') assert(overlap[1] > 0, 'no work overlap')
  } else if (family === 'joint') {
    owners(run.worldPlacement, 12, side === 'A' ? 4 : 2)
    assert.equal(run.proof.worlds, total * 24)
    assert.equal(run.proof.grids.length, 2)
    for (const grids of run.proof.grids) assert(grids >= 8 * total)
    assert.equal(run.world.length, count)
    assert.equal(run.execution.length, count)
    assert.equal(run.summaries.length, total)
    for (const row of run.summaries) summary(row, 4)
    if (side === 'B') assert(overlap.across > 0, 'no overlap between services')
    else assert(run.handoff > 0)
  } else {
    assert.equal(run.proof.checked, 2 * n * total)
    owners(run.placement, n, side === 'B' && kind !== 'worldAuto' ? workers : 0)
    assert.equal(run.placement.selected, side === 'B' && kind !== 'worldAuto' ? 'resident' : 'serial')
    if (side === 'B' && kind === 'worldProfile') assert.equal(run.placement.reason, 'measured')
    if (side === 'B' && kind === 'worldAuto')
      assert.equal(
        run.placement.reason,
        ['build', 'observation'].includes(cfg.reason) ? 'profile-mismatch' : cfg.reason,
      )
    assert.equal(run.commits.length, total)
    assert.equal(run.commits[0], 89)
    assert.equal(run.proof.rounds, total)
    assert(run.bytes > 0 && run.bytes <= 32 * 1048576)
    for (let i = 1; i < total; i++) assert.equal(run.commits[i], run.commits[i - 1] + 1)
    if (side === 'B' && workers > 1 && kind !== 'worldAuto') assert(overlap[0] > 0, 'no village overlap')
    if (family === 'screen') {
      assert(run.gpu)
      assert.deepEqual(
        run.modes,
        Array.from({ length: 100 }, (_, i) => (i % 20 < 10 ? 'grid' : 'pair')),
      )
      assert.equal(run.submitted.length, 100)
      assert.equal(run.late.length, 100)
      run.submitted.forEach((v, i) => assert(v >= run.elapsed[i]))
    }
  }
}
export function verify(doc, stage, host, id) {
  const { meta, cfg, pairs } = doc
  assert.equal(meta.stage, stage)
  assert.equal(meta.platform, host)
  const expected = matrix(host).get(id)
  assert(expected, 'unknown condition ' + id)
  assert.deepEqual(cfg, expected.cfg)
  assert.equal(meta.family, expected.family)
  assert.equal(meta.head, baseline.revision)
  assert.equal(meta.cpu, baseline.machine.cpu)
  assert.equal(meta.node, baseline.machine.node)
  assert.equal(meta.baseline, baseline.build.sha256)
  assert.equal(meta.units, 'us')
  for (const [k, name] of [
    ['release', 'release'],
    ['arch', 'arch'],
    ['os', 'os'],
    ['cores', 'threads'],
    ['memory', 'memory'],
  ])
    assert.equal(meta[k], baseline.machine[name], name)
  assert.equal(meta.conditionSet, sha(readFileSync(join(dir, 'conditions.mjs'))))
  assert.equal(meta.tsc, baseline.packages.typescript)
  assert.equal(meta.power, meta.started.power)
  if (host === 'web') assert.equal(meta.chrome, baseline.machine.chrome)
  if (meta.family !== 'meter') hash(meta.hashes.worker)
  assert.equal(meta.pilot, false)
  assert(meta.context.resolutionUs > 0 && Number.isFinite(meta.context.resolutionUs))
  assert.equal(meta.isolation, host === 'web')
  hash(meta.source)
  hash(meta.hashes.main)
  if (host === 'web') assert(meta.context.isolated && meta.context.secure && meta.chrome)
  assert(doc.complete && !doc.pending && !doc.error)
  assert.equal(pairs.length, 5)
  auditTraces(doc)
  for (const [i, p] of pairs.entries()) {
    assert.equal(p.order, ['AB', 'BA', 'AB', 'BA', 'AB'][i])
    assert.equal(p.number, i + 1)
    assert.equal(p.remaining, 0)
    assert.equal(p.point.power, meta.power)
    assert.equal(p.stopped.power, meta.power)
    assert.equal(p.A.hash, p.B.hash)
    assert.equal(p.A.hash, pairs[0].A.hash)
    if (p.A.oracle) assert.equal(p.A.oracle, p.B.oracle)
    for (const side of ['A', 'B']) verifyRun(cfg, meta.family, host, side, p[side])
    if (p.A.summaries) assert.deepEqual(p.A.summaries, p.B.summaries)
    if (p.A.snapshot) assert.equal(p.A.snapshot, p.B.snapshot)
  }
}
export function readCondition(stage, host, id) {
  const file = join(dir, 'data', stage, host, id + '.json.gz')
  if (!existsSync(file)) return
  const data = readFileSync(file)
  const report = JSON.parse(gunzipSync(data))
  if (report.complete) verify(report, stage, host, id)
  return { report, sha256: sha(data) }
}
