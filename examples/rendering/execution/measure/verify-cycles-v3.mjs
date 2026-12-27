// Independently verify accepted recording-device requests, including reads made by the last cycle.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ids = ['cloud.shadow', 'atmosphere.sky', 'cloud.dome', 'lighting.environment']
const sizes = [6, 4, 7, 1]
const lines = (file) => readFileSync(file, 'utf8').trimEnd().split('\n').map(JSON.parse)

export function checkCycles(records) {
  // Convert the 8 Hz releases into occupied slots before inspecting any recorded decisions.
  const results = []
  let cursor = 0
  for (const [fps, budget, limit] of [
    [24, 6, [2, 2, 3, 11]],
    [30, 5, [4, 3, 4, 14]],
    [60, 3, [8, 8, 9, 29]],
  ]) {
    const frames = Array.from({ length: fps * 11 }, () => [0, 0, 0, 0])
    frames[0] = sizes
    let slot = 0
    for (let release = 1; release < 88; release++) {
      slot = Math.max(slot, Math.ceil((release * fps) / 8) * budget)
      for (const [i, n] of sizes.entries()) {
        if (i === 3 && release % 4) continue
        // A final split can straddle the end of the observation window.
        for (let k = 0; k < n && slot < frames.length * budget; k++)
          frames[Math.floor(slot++ / budget)][i]++
      }
    }
    const digest = createHash('sha256')
    const gaps = [0, 0, 0, 0],
      ages = [0, 0, 0, 0],
      counts = [0, 0, 0, 0]
    const begun = [0, 0, 0, 0],
      done = [0, 0, 0, 0],
      visible = [0, 0, 0, 0],
      parts = [0, 0, 0, 0]
    let cost = 0
    for (const [seq, expected] of frames.entries()) {
      const row = records[cursor++]
      digest.update(JSON.stringify(row) + '\n')
      assert.deepEqual([row.fps, row.budget, row.seq], [fps, budget, seq])
      assert.deepEqual(
        row.decisions.map((d) => d.id),
        ids,
      )
      assert.deepEqual(
        row.decisions.map((d) => d.parts),
        expected,
        'work at ' + fps + ' fps frame ' + seq,
      )
      for (const [i, d] of row.decisions.entries()) {
        assert.equal(d.charged, seq ? expected[i] : 0)
        if (seq >= fps) cost += d.charged
        if (expected[i] && !parts[i]) begun[i] = seq
        parts[i] += expected[i]
        if (parts[i] === sizes[i]) {
          if (seq >= fps) {
            gaps[i] = Math.max(gaps[i], seq - done[i])
            counts[i]++
          }
          visible[i] = begun[i]
          done[i] = seq
          parts[i] = 0
        }
        assert.equal(row.firstPart[i], expected[i] || parts[i] ? begun[i] : null)
        assert.equal(d.part, parts[i])
        assert.equal(d.completed, done[i])
        if (seq >= fps) ages[i] = Math.max(ages[i], seq - visible[i])
      }
      if (expected[3]) checkLight(row)
    }
    const summary = records[cursor++]
    assert.deepEqual(counts, [80, 80, 80, 20])
    assert.deepEqual(
      gaps,
      ids.map((_, i) => Math.ceil(fps / (i === 3 ? 2 : 8))),
    )
    assert.deepEqual(ages, limit)
    assert.equal(cost, 1380)
    const trace = digest.digest('hex')
    assert.deepEqual(
      [
        summary.fps,
        summary.budget,
        summary.count,
        summary.gap,
        summary.age,
        summary.cost,
        summary.trace,
      ],
      [fps, budget, counts, gaps, ages, cost, trace],
    )
    results.push({ fps, budget, counts, gaps, ages, cost, trace })
  }
  assert.equal(cursor, records.length)
  return results
}

// Resource revision 2 is the initial complete result. Both producers publish four times per light period.
export function checkLight(row) {
  const light = row.decisions[3]
  const reads = row.reads.filter((r) => r.reader === ids[3])
  assert.deepEqual(new Set(reads.map((r) => r.producer)), new Set([ids[1], ids[2]]))
  for (const r of reads) {
    assert.ok(r.valid)
    assert.equal(
      r.revision,
      2 + 4 * light.tick,
      'mixed producer revision ' + r.producer + ' at ' + row.seq,
    )
  }
}

export function checkFord(commits, submissions, input) {
  const { revision, levelRevision, maskRevision, levelMm } = input.ground
  assert.equal(commits.length, 125)
  assert.equal(submissions.length, input.frames.length)
  let start = 0,
    part = 0,
    done = 0,
    visible = 0
  const completed = []
  for (const [seq, [tick, budget]] of input.frames.entries()) {
    const row = submissions[seq]
    const commit = commits[tick]
    assert.equal(commit.tick, tick)
    assert.deepEqual(
      commit.ground,
      [revision, levelRevision, maskRevision],
      'ground and water revision at tick ' + tick,
    )
    const [, x, z, height, depth] = commit.wheels[0]
    assert.equal(depth, Math.max(0, levelMm - height))
    const weather = (at) => input.weather.findLast(([us]) => us <= Math.round((at * 1e6) / 120)).slice(1)
    assert.deepEqual(commit.weather, weather(tick))
    const work = seq === 0 ? input.sky.parts : budget
    if (work && !part) start = tick
    part = (part + work) % input.sky.parts
    if (work && !part) {
      visible = start
      done = seq
      completed.push([seq, visible])
    }
    assert.equal(row.captured, start, 'sky input at tick ' + tick)
    assert.deepEqual(
      row.row,
      [seq, tick, tick + 1, work, seq ? work : 0, part, done, visible, work ? 3 : 2],
      'display at tick ' + tick,
    )
    assert.equal(row.uniforms.length, work ? 3 : 2)
    if (work) {
      const far = row.uniforms[0]
      assert.deepEqual(far.captured, [start])
      assert.deepEqual(far.humidity, [Math.fround(weather(start)[1])])
      assert.deepEqual(far.wind, [weather(start)[2], 0, 0])
    }
    for (const near of row.uniforms.slice(-2)) {
      const surface = [x, levelMm, z].map((n) => Math.fround(n / 1000))
      assert.deepEqual(near.moisture, [Math.fround(weather(tick)[1])])
      assert.deepEqual(near.water, [Math.fround(depth / 1000), surface[1], 0])
      assert.deepEqual(near.splash, tick === 23 ? surface : [0, 0, 0])
      assert.deepEqual(near.exitPoint, tick === 26 ? surface : [0, 0, 0])
    }
  }
  return completed
}

if (import.meta.main) {
  const [archive, trace, ford] = process.argv.slice(2)
  assert.ok(ford, 'verify-cycles-v3.mjs <04/rd> <new dependencies.jsonl> <ford jsonl directory>')
  const historical = lines(join(archive, 'preflight/dependencies.jsonl'))
  const mixed = historical.filter(
    (r) =>
      r.decisions?.[3].parts &&
      r.reads.some((x) => x.reader === ids[3] && x.revision !== 2 + 4 * r.decisions[3].tick),
  )
  assert.deepEqual(
    mixed.map((r) => [r.fps, r.seq]),
    Array.from({ length: 21 }, (_, i) => [30, 17 + i * 15]),
  )
  assert.throws(() => checkCycles(historical), /work at 30 fps frame 17/)
  for (const row of mixed) assert.throws(() => checkLight(row), /mixed producer revision/)
  const fresh = lines(trace)
  const corrected = checkCycles(fresh)
  const historicalMixed = mixed.map((r) => r.seq)
  const commits = lines(join(ford, 'commits.jsonl'))
  const views = lines(join(ford, 'submissions.jsonl'))
  const input = JSON.parse(
    readFileSync(
      new URL('../../../../docs/features/execution/v2/integration-input.json', import.meta.url),
    ),
  )
  const completed = checkFord(commits, views, input)
  const stale = structuredClone(commits)
  stale[24].ground[1]--
  assert.throws(() => checkFord(stale, views, input), /ground and water revision at tick 24/)
  const late = structuredClone(views)
  late[6].row[6] = 0
  late[6].row[7] = 0
  assert.throws(() => checkFord(commits, late, input), /display at tick 26/)
  console.log(
    JSON.stringify(
      { historicalMixed, corrected, completed, rejected: ['stale level', 'late sky'] },
      null,
      2,
    ),
  )
}
