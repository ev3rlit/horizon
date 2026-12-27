// Re-evaluate the adoption conditions using only the portable evidence, independent of the engine.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const median = (values) => {
  assert.equal(values.length, 3)
  assert(values.every((v) => Number.isFinite(v) && v >= 0))
  return values.toSorted((a, b) => a - b)[1]
}
const sum = (numbers) => numbers.reduce((s, n) => s + n, 0)
const count = (record) => {
  const fields = Object.values(record)
  assert(fields.every((n) => Number.isSafeInteger(n) && n >= 0))
  return sum(fields)
}
const digest = (v) => assert.match(v, /^[a-f0-9]{64}$/)

// Inputs are in chronological order, one record per raw-file digest. The
// integer unit preserves the rank at the recorded clock resolutions. Uploads
// use [consecutive frames, host bytes per frame] pairs, never an average.
export function verifySamples({ cpu, gpu, samplesSha256 }, text) {
  assert.equal(createHash('sha256').update(text).digest('hex'), samplesSha256)
  const rows = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  const samples = new Map(rows.map((row) => [row.sha256, row]))
  assert.equal(samples.size, rows.length)
  for (const record of [
    ...cpu.records,
    ...gpu.records,
    ...(gpu.interruption ? [gpu.interruption] : []),
  ]) {
    const series = samples.get(record.sha256)
    assert(series)
    samples.delete(record.sha256)
    const { elapsedNs, uploads, firstTick } = series
    assert.equal(
      series.trial,
      record.api ? record.name : [record.name, record.round, record.key].join('-'),
    )
    const gpuRun = !!record.api
    const partial = record === gpu.interruption
    const frames = partial ? record.ticks : gpuRun ? 240 : 1200
    assert.equal(firstTick, gpuRun ? 1 : 120)
    assert.equal(elapsedNs.length, frames)
    assert(elapsedNs.every((n) => Number.isSafeInteger(n) && n > 0))
    if (!partial) {
      const p95 = elapsedNs.toSorted((a, b) => a - b)[gpuRun ? 227 : 1139]
      assert.equal(p95, Math.round((gpuRun ? record.ms : record.p95) * 1e6))
    } else {
      assert.equal(elapsedNs.at(-1), Math.round(record.lastReturned.ms * 1e6))
      assert.equal(elapsedNs.at(-2), Math.round(record.lastNormal.ms * 1e6))
    }
    if (gpuRun) {
      assert(
        uploads.every(
          (pair) => pair.length === 2 && pair.every((n) => Number.isSafeInteger(n) && n > 0),
        ),
      )
      assert.equal(sum(uploads.map(([ticks]) => ticks)), frames)
      assert.equal(sum(uploads.map(([ticks, bytes]) => ticks * bytes)), record.bytes)
    } else assert.deepEqual(uploads, [])
  }
  assert.equal(samples.size, 0)
}
export function verifyCPU({ machine, changed, output, records }) {
  assert.deepEqual([machine.warm, machine.count, machine.hz, machine.seed], [120, 1200, 60, 17])
  assert.deepEqual(machine.inputs, { D2: [32], D3: [4096, 16], D5: [1024, 64] })
  for (const v of [machine.workload, machine.runner, machine.rules, ...Object.values(output)]) digest(v)
  assert.deepEqual(Object.keys(output).sort(), ['D2', 'D3', 'D5'])
  assert.equal(new Set(changed.map((c) => c.path)).size, 4)
  for (const c of changed) {
    digest(c.before)
    digest(c.after)
    assert.notEqual(c.before, c.after)
  }
  assert.equal(records.length, 18)
  assert.equal(new Set(records.map((r) => r.sha256)).size, records.length)
  const totals = []
  for (const name of ['baseline', 'candidate1']) {
    const results = [1, 2, 3].map((round) =>
      ['D2', 'D3', 'D5'].map((key) => {
        const r = records.find((r) => r.name === name && r.round === round && r.key === key)
        assert(r && r.error >= 0 && r.error <= 1e-4 && r.p95 > 0 && Number.isFinite(r.p95))
        digest(r.sha256)
        return r.p95
      }),
    )
    totals.push({
      sum: median(results.map(sum)),
      byCase: [0, 1, 2].map((i) => results.map((r) => r[i])),
    })
  }
  const [a, b] = totals
  assert(b.sum <= 0.9 * a.sum)
  for (const [i, col] of b.byCase.entries()) assert(median(col) <= Math.max(...a.byCase[i]))
  return { baseline: a.sum, improved: b.sum }
}
// Verify the archived local trace with an event sweep independent of the Python parser.
export function verifyMetal({ control, metal }) {
  assert.deepEqual([control.bits, control.timestampBits], [64, 0])
  assert.equal(metal.rows.length, control.rows.length)
  for (const sha of Object.values(metal.xml)) digest(sha)
  const ids = new Set()
  let maxDifferenceNs = 0,
    overlapping = 0,
    overLimit = 0
  for (const [i, record] of metal.rows.entries()) {
    const row = control.rows[i]
    assert.equal(row.disjoint, false)
    assert.equal(sum(record.buffers.map((b) => b.encoders)), row.targets)
    const boundaries = []
    let expectedSum = 0
    for (const { id, encoders, createdNs, beginNs, endNs } of record.buffers) {
      assert(!ids.has(id))
      ids.add(id)
      assert([createdNs, beginNs, endNs, encoders].every(Number.isSafeInteger))
      assert(createdNs <= beginNs && beginNs < endNs && encoders > 0 && encoders <= 16)
      boundaries.push([beginNs, 1], [endNs, -1])
      expectedSum += endNs - beginNs
    }
    let covered = 0,
      last = 0,
      active = 0
    for (const [now, delta] of boundaries.sort(([a], [b]) => a - b)) {
      if (active > 0) covered += now - last
      active += delta
      last = now
    }
    assert.deepEqual(
      [expectedSum, covered, expectedSum - covered, expectedSum - row.nanoseconds],
      [record.sumNs, record.unionNs, record.overlapNs, record.differenceNs],
    )
    maxDifferenceNs = Math.max(maxDifferenceNs, Math.abs(record.differenceNs))
    if (record.overlapNs > 0) overlapping++
    if (row.nanoseconds / 1e6 > Math.max(row.completionMs, row.collectionMs) + 0.35) overLimit++
  }
  // Observed values for this recording, never tolerance changes for the device.
  assert.deepEqual([ids.size, maxDifferenceNs, overlapping, overLimit], [16, 42, 4, 1])
}
function verifyInterruption(s, sessions, records) {
  const session = sessions.at(-1)
  assert.equal(session.passed, false)
  assert.equal(session.stats, null)
  assert.deepEqual(s.key, session.key)
  assert.deepEqual([s.api, s.stage, s.generation], [session.api, session.stage, session.used])
  assert.equal(s.priorJob, records.at(-1).name)
  assert.equal(s.reason, 'pending-retention-at-snapshot')
  assert.equal(s.error, 'Error: missing frame ' + [s.name, s.ticks])
  assert(s.ticks > 1 && s.ticks < 240 && Number.isSafeInteger(s.ticks))
  assert.equal(s.missing, 240 - s.ticks)
  assert.equal(s.bytes, count(s.transfers))
  assert.equal(s.bytes, s.ticks * s.lastReturned.bytes)
  assert(!('ms' in s || 'p95' in s))
  digest(s.startSha256)
  digest(s.sha256)
  const { views } = s.config
  const normal = s.lastNormal,
    last = s.lastReturned
  assert.deepEqual([normal.tick, last.tick], [s.ticks - 1, s.ticks])
  assert.deepEqual([normal.retained.groups, last.retained.groups], [0, 1])
  assert.deepEqual([normal.retained.samples, last.retained.samples], [1, 2])
  assert.equal(last.retained.historyBytes, normal.retained.historyBytes * 2)
  assert(last.accepted[0].submission > normal.accepted.at(-1).submission)
  assert(s.resources.submissions >= last.accepted.at(-1).submission)
  assert(s.resources.textures > 0 && s.resources.buffers > 0)
  for (const frame of [normal, last]) {
    assert(frame.ms > 0 && frame.ms <= frame.completionMs && frame.completionMs <= 15000)
    assert(frame.bytes > 0 && frame.bytes === last.bytes)
    assert.deepEqual(
      [frame.accepted.length, frame.quality.length, frame.retained.views],
      [views, views, views],
    )
    for (const [i, q] of frame.quality.entries()) {
      assert.equal(q.id, 'eye' + i)
      assert.equal(q.id, frame.accepted[i].view)
      assert(q.error >= 0 && q.error <= 1e-4 && q.history >= 0 && q.history <= 1e-4)
      assert(q.badSigns === 0 && q.uv >= 0 && q.uv <= 1e-5 && q.reactive >= 0 && q.reactive <= 1 / 255)
      for (const m of [q.body, q.shadow]) assert(m.interior > 0 && m.miss === 0 && m.stale === 0)
    }
  }
}

export function verifyGPU({ used, limit, sessions, records, interruption, decisions }) {
  assert.equal(limit, 72)
  const attempts = interruption ? [...records, interruption] : records
  assert(used <= limit && used === attempts.length)
  assert.equal(new Set(attempts.map((r) => r.name)).size, used)
  assert.equal(new Set(attempts.map((r) => r.sha256)).size, used)
  assert.deepEqual(
    attempts.map((r) => r.generation),
    Array.from({ length: used }, (_, i) => i + 1),
  )
  if (interruption) verifyInterruption(interruption, sessions, records)
  assert.equal(Math.ceil(used / 12), sessions.length)
  const apis = ['webgpu', 'webgl2']
  const order = ['cpu', 'vertex', 'indexed'].flatMap((stage) => apis.map((api) => api + '-' + stage))
  const scheduled = sessions.map((s) => s.api + '-' + s.stage)
  assert.deepEqual(
    scheduled,
    order.filter((key) => scheduled.includes(key)),
  )
  assert.equal(new Set(sessions.map((s) => s.key.run)).size, sessions.length)
  assert.equal(new Set(sessions.map((s) => s.key.session)).size, sessions.length)
  assert.equal(new Set(sessions.map((s) => s.browser)).size, 1)
  for (const [index, current] of sessions.entries()) {
    assert.equal(current.charged, index * 12)
    assert.equal(current.used, Math.min(used, index * 12 + 12))
    assert.equal(current.passed, !interruption || index !== sessions.length - 1)
    digest(current.guardSha256)
    digest(current.daySha256)
    if (current.api === 'webgl2') {
      const elapsed = current.elapsed
      assert.equal(elapsed.length, 71)
      assert.equal(new Set(elapsed.map((r) => r.submission)).size, 71)
      let rejected = 0,
        both = 0,
        valid = 0
      for (const r of elapsed) {
        if (r.missing) continue
        assert(Number.isSafeInteger(r.nanoseconds) && r.nanoseconds >= 0 && r.passCount > 0)
        const ms = r.nanoseconds / 1e6
        const first = ms > r.collectionMs + 0.35
        const second = ms > r.completionMs + 0.35
        assert.equal(r.rejectedAt, first ? 'query' : second ? 'completion' : null)
        if (first) rejected++
        if (first && second) both++
        if (!first && !second) valid++
      }
      assert.deepEqual(
        [valid, rejected, both],
        [current.day.valid ?? 0, current.queryRange, current.exceededBoth],
      )
    }
    assert.deepEqual(current.environment, sessions[0].environment)
    const matching = sessions.filter(
      (s) => s.stage === current.stage || (current.stage !== 'indexed' && s.stage !== 'indexed'),
    )
    assert(matching.every((s) => s.bundle === current.bundle))
    if (current.api === 'webgl2' && current.stage === 'cpu') {
      assert(current.control && !current.control.unsupported && current.metal)
      const { rows, mode, draws, width, height } = current.control
      assert.deepEqual([mode, draws, width, height], ['tiles', 64, 160, 90])
      assert.deepEqual(
        rows.map((r) => r.targets),
        [1, 16, 32, 64, 64, 32, 16, 1],
      )
      for (const r of rows) {
        assert(!r.flush && r.pixel[1] === 255 && r.pixel[3] === 255)
        assert(Number.isSafeInteger(r.nanoseconds) && r.nanoseconds >= 0)
        assert(r.collectionMs >= r.completionMs && r.completionMs > 0)
      }
      verifyMetal(current)
    }
  }
  const selected = { webgpu: null, webgl2: null },
    comparisonsByApi = []
  for (const api of apis) {
    const series = sessions.filter((s) => s.api === api)
    const comparisons = []
    const first = series[0]
    assert(first && !first.adapter.fallback)
    let base
    for (const stage of ['cpu', 'vertex', 'indexed']) {
      const current = series.find((s) => s.stage === stage)
      if (selected[api] || (!current && interruption && stage === 'indexed')) {
        assert(!current)
        continue
      }
      assert(current)
      assert.equal(current.browser, first.browser)
      assert.deepEqual(current.adapter, first.adapter)
      assert.deepEqual(current.environment, first.environment)
      if (current.passed) assert.equal(current.stats.buffers + current.stats.textures, 0)
      assert.equal(count(current.day), 71)
      digest(current.bundle)
      const target = []
      let slot = current.charged
      for (const round of [1, 2, 3])
        for (const views of [1, 2])
          for (const joints of [2, 64]) {
            if (++slot > current.used) {
              assert(!current.passed)
              continue
            }
            const name = [api, stage, round, joints, views].join('-')
            const r = attempts[slot - 1]
            assert(r && r.name === name && r.api === api && r.stage === stage && r.round === round)
            assert.deepEqual(r.config, { path: stage, joints, views })
            if (r === interruption) continue
            digest(r.sha256)
            assert(
              r.ms > 0 &&
                r.prepare >= 0 &&
                r.submission >= 0 &&
                r.completion >= r.ms &&
                r.completion <= 15000,
            )
            assert(r.bytes > 0 && r.bytes === count(r.transfers))
            for (const name of ['vertices', 'indices', 'meshes', 'instances', 'deformations'])
              assert(r.transfers['scene.' + name] > 0)
            assert.equal((r.transfers['scene.vertexOperands'] ?? 0) > 0, stage !== 'cpu')
            assert(r.initialBytes > 0 && r.retained > 0 && r.historyBytes > 0)
            assert(r.setupBytes >= 0 && r.uv >= 0 && r.uv <= 1e-5)
            if (stage === 'indexed') assert(r.layoutMs > 0 && r.layoutBytes === 321584)
            const { eyes, miss, stale, signs, reactive } = r.quality
            assert.deepEqual([eyes, miss, stale, signs], [240 * views, 0, 0, 0])
            assert(reactive >= 0 && reactive <= 1 / 255)
            assert(
              r.error >= 0 &&
                r.error <= 1e-4 &&
                r.history >= 0 &&
                r.history <= 1e-4 &&
                r.contact >= 0 &&
                r.contact <= 1e-3,
            )
            assert.equal(count(r.group), 240)
            assert.equal(count(r.queries), 240 * views)
            if (views === 1) assert.deepEqual(r.group, r.queries)
            for (const k of ['identity', 'lost', 'replaced']) assert(!(r.queries[k] || r.group[k]))
            if (api === 'webgl2') {
              assert.deepEqual(r.passCounts, [14])
              assert.equal(r.rejectedAtCompletion + r.rejectedAtQuery, r.queries.range ?? 0)
              if (views === 2) assert.equal(r.group.multiple, 240)
            }
            if (joints === 64 && views === 2) target.push(r)
          }
      if (!current.passed) continue
      const bytes = median(target.map((r) => r.bytes)),
        ms = median(target.map((r) => r.ms))
      if (stage === 'cpu') base = { bytes, limit: Math.max(...target.map((r) => r.ms)) }
      else {
        const pass = bytes < base.bytes && ms <= base.limit
        comparisons.push({ stage, bytes, ms, limit: base.limit, cpuBytes: base.bytes, pass })
        if (pass) selected[api] = { stage, bytes, ms, base }
      }
    }
    comparisonsByApi.push({ api, comparisons, selected: selected[api]?.stage ?? null })
    assert(selected[api] || interruption || used === limit)
  }
  assert.deepEqual(decisions, comparisonsByApi)
  return selected
}
