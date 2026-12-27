// Compare closed 05 visits against the same API's 04 capture. Never open a browser here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'

const [baseline, current, flag] = process.argv.slice(2)
assert(current, 'verify-smoke-v3.mjs <04/rd/measured> <05/visits> [--diagnose]')
assert(flag === undefined || flag === '--diagnose')
const diagnostic = flag === '--diagnose'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const journal = readFileSync(join(current, 'visits.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
const partial = readdirSync(current).filter((file) => file.endsWith('.partial.json'))
let conflict
if (partial.length) {
  assert(diagnostic && partial.length === 1)
  const last = journal.pop()
  const failed = JSON.parse(readFileSync(join(current, partial[0])))
  assert.equal(last.event, 'start')
  assert.equal(partial[0], last.file + '.' + failed.run + '.partial.json')
  assert.deepEqual([failed.partial, failed.api, failed.scene], [true, last.api, last.scene])
  assert.match(failed.error, /^Error: A GPU test or headless browser is already in use, pid \d+$/)
  assert(!failed.session)
  conflict = { file: last.file, started: last.time, run: failed.run, reason: failed.error }
}
if (conflict) assert(journal.length < 20 && journal.length % 2 === 0)
else assert.equal(journal.length, 20)

// Only the stationary interval (0..6) is in scope. Measure all RGB channels, including zeros.
function difference(left, right) {
  let changed = 0,
    sum = 0,
    max = 0,
    worst = null
  const bins = new Uint32Array(256)
  for (let i = 0; i < right.length; i++) {
    if (i % 4 === 3) {
      assert.equal(left[i], right[i], 'alpha')
      continue
    }
    const delta = Math.abs(left[i] - right[i])
    bins[delta]++
    sum += delta
    if (delta) changed++
    if (delta > max) {
      max = delta
      worst = {
        x: (i >> 2) % 320,
        y: Math.floor(i / 1280),
        channel: 'RGB'[i % 4],
        from: left[i],
        to: right[i],
      }
    }
  }
  const count = 320 * 180 * 3
  let rank = Math.ceil(count * 0.99),
    p99 = 0
  while ((rank -= bins[p99]) > 0) p99++
  return { changed, mean: sum / count, p99, max, worst }
}
const sessions = new Set(),
  runs = new Set()
const visits = []
let previous = 0
outer: for (const api of ['webgpu', 'webgl2'])
  for (const mode of ['field', 'sky', 'cells', 'smoke', 'short']) {
    const file = api + '-' + mode + '.json'
    if (!journal.length && conflict) {
      assert.equal(file, conflict.file)
      assert(Date.parse(conflict.started) >= previous)
      break outer
    }
    const [start, end] = journal.splice(0, 2)
    assert.deepEqual([start.event, end.event, start.file, end.file], ['start', 'complete', file, file])
    const day = mode === 'short' || mode === 'smoke'
    for (const entry of [start, end])
      assert.deepEqual(
        [entry.api, entry.scene, entry.params],
        [api, day ? 'day' : mode, day ? ['base', mode] : []],
      )
    assert(Date.parse(start.time) >= previous)
    previous = Date.parse(end.time)
    assert(previous >= Date.parse(start.time))
    for (const [seen, key] of [
      [sessions, end.session],
      [runs, end.run],
    ]) {
      assert(key && !seen.has(key))
      seen.add(key)
    }
    const [a, b] = [baseline, current].map((dir) => JSON.parse(readFileSync(join(dir, file))))
    assert.notEqual(a.adapter.key.session, end.session)
    assert.notEqual(a.adapter.key.run, end.run)
    assert.equal(b.kind, start.scene)
    assert.deepEqual(b.adapter.key, { run: end.run, session: end.session, generation: end.generation })
    assert.deepEqual(
      [b.api, b.kind, b.browser, b.adapter.adapter, b.adapter.viewport],
      [api, a.kind, a.browser, a.adapter.adapter, a.adapter.viewport],
    )
    assert(!b.adapter.adapter.fallback)
    assert.deepEqual(
      [b.stats.buffers, b.stats.textures, b.stats.submissions],
      [0, 0, a.stats.submissions],
    )
    const evidence = {
      file,
      started: start.time,
      closed: end.time,
      run: end.run,
      session: end.session,
      generation: end.generation,
      submissions: b.stats.submissions,
      sha256: digest(readFileSync(join(current, file))),
    }
    if (b.kind !== 'day') {
      assert.deepEqual(b.data, a.data)
      evidence.data = digest(JSON.stringify(b.data))
    } else {
      assert.deepEqual([b.data.tape, b.data.config, b.data.extent], [a.data.tape, a.data.config, mode])
      assert.deepEqual(b.data.tape, { seed: 17, attackAt: 10000, windChangeAt: 250000, final: 500000 })
      assert.equal(b.data.runs.length, 1)
      assert.deepEqual(b.anomalies, [{ orphan: 0, duplicate: 0, late: 0 }])
      const run = b.data.runs[0]
      assert.equal(run.role, 'capture')
      assert(run.readyMs >= 0 && run.readyMs < 55000)
      const names = Array.from({ length: mode === 'smoke' ? 1 : 7 }, (_, i) => i + '.png')
      assert.equal(run.sequence.length, names.length)
      for (const dir of [baseline, current])
        assert.deepEqual(readdirSync(join(dir, file + '.frames')).sort(), names)
      const history = ({
        seq,
        through,
        tick,
        revision,
        drift,
        position,
        direction,
        sky,
        published,
        age,
        renderSize,
        outputSize,
        cycles,
        activePasses,
        upload,
        submissions,
      }) => ({
        seq,
        through,
        tick,
        revision,
        drift,
        position,
        direction,
        sky,
        published,
        age,
        renderSize,
        outputSize,
        cycles,
        activePasses,
        upload,
        submissions,
      })
      assert.deepEqual(run.sequence.map(history), a.data.runs[0].sequence.map(history))
      evidence.history = digest(JSON.stringify(run.sequence.map(history)))
      evidence.frames = run.sequence.map((row, seq) => {
        const [left, right] = [baseline, current].map((dir) =>
          PNG.sync.read(readFileSync(join(dir, file + '.frames', names[seq]))),
        )
        assert.deepEqual([right.width, right.height, left.width, left.height], [320, 180, 320, 180])
        const rgb = difference(left.data, right.data)
        if (!diagnostic) assert.equal(rgb.changed, 0, file + ' ' + seq + ' RGB')
        assert.equal(row.seq, seq)
        assert.equal(row.individual.length, 1)
        const [timing] = row.individual
        assert.equal(row.submissions.length, 1)
        if (seq) assert(timing.submission > run.sequence[seq - 1].submissions[0])
        assert.deepEqual(
          [timing.run, timing.session, timing.generation, timing.seq, timing.submission],
          [end.run, end.session, end.generation, seq, row.submissions[0]],
        )
        assert.equal(timing.gpu === null, !!timing.missing)
        assert.deepEqual(
          [timing.display, timing.displayGeneration, timing.view, timing.order],
          ['yardDisplay', 1, 'eye0', 0],
        )
        assert(row.idleMs >= 0 && row.idleMs < 15000)
        const observed = timing.missing ? null : timing.submission
        if (!timing.missing) assert(Number.isFinite(timing.gpu) && timing.gpu >= 0)
        assert.deepEqual(
          [row.observed, row.timed, row.gpu, row.missing],
          [observed, observed, timing.gpu, timing.missing ?? null],
        )
        return {
          seq,
          submission: timing.submission,
          missing: timing.missing,
          rgba: digest(right.data),
          rgb,
        }
      })
    }
    visits.push(evidence)
  }
assert.equal(journal.length, 0)
console.log(
  JSON.stringify(
    {
      diagnostic,
      conflict,
      browser: visits.length ? JSON.parse(readFileSync(join(current, visits[0].file))).browser : null,
      visits,
    },
    null,
    2,
  ),
)
