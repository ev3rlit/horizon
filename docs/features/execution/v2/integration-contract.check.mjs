// Independent arithmetic for the joint 02 vectors. No engine, renderer or product test imports.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const load = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
const input = load('integration-input.json')
const expected = load('integration-expected.json')
const { offers, frames, ground, sky } = input
const [wheelHz, ruleHz, weatherHz] = input.rates
const due = (n) => Math.round((n * 1000000) / wheelHz)
const final = frames.at(-1)[0]
const rule = (n) => n % (wheelHz / ruleHz) === 0
const weather = (n) => n % (wheelHz / weatherHz) === 0
const ticks = Array.from({ length: final + 1 }, (_, n) => n)
const consume = (source, at) =>
  ticks.find((n) => n > 0 && (source === 'drive' || rule(n)) && due(n) >= at)

assert.equal(input.version, expected.version)
assert.deepEqual(input.rates, [120, 60, 10])
assert.deepEqual(ground.rowMm, [0, 0, 400, 400, 400, 400, 400, 400, 400])
assert.equal(ground.rows, ground.rowMm.length)
assert.deepEqual([ground.interpolation, ground.boundary, ground.step], ['linear', 'clamp', 1])
const accepted = [],
  duplicates = []
for (const [i, [seq, raw, source, rev, body]] of offers.entries()) {
  const at = raw - input.originUs
  const old = accepted.find((a) => a.source === source && a.rev === rev)
  if (old) {
    assert.deepEqual([at, body], [old.at, old.body])
    duplicates.push(i + 1)
    continue
  }
  assert.ok(at > due(frames[seq - 1][0]))
  const n = consume(source, at)
  assert.ok(n <= final)
  accepted.push({ id: i + 1, source, at, rev, body, n })
}
accepted.sort((a, b) => a.at - b.at || a.rev - b.rev)
assert.deepEqual(
  accepted.map((a) => a.id),
  expected.acceptedRaw,
)
assert.deepEqual(duplicates, expected.duplicateRaw)
assert.deepEqual(
  accepted.map((a) => [a.id, a.n]),
  expected.consumed,
)
for (const [us, n] of expected.sampleCases) assert.equal(consume('sample', us), n)

// Closed-form ramp in millimetres, independent of the field and triangle implementations.
function point(x, inside = ground.inside) {
  const h = Math.round(Math.min(400, Math.max(0, (x - 1000) * 0.4)))
  const d = inside >= 0.5 ? Math.max(0, ground.levelMm - h) : null
  return [h, d, d !== null && d > input.deepAboveMm]
}
for (const [x, inside, ...rest] of expected.depthCases) assert.deepEqual(point(x, inside), rest)
let [x, z] = input.startMm
let wet = input.weather[0]
let contact = false,
  count = 0,
  collected = false,
  returned = false
let pending = []
const allEvents = [],
  ruleReads = [],
  commits = []
for (const n of ticks) {
  const reads = accepted.filter((a) => a.n === n)
  const drive = reads.find((a) => a.source === 'drive')?.body
  if (drive && !drive.brake) x += input.stepMm * drive.steer * drive.throttle
  const wheels = Object.entries(input.wheelsMm).map(([id, [dx, dz]]) => [
    id,
    x + dx,
    z + dz,
    ...point(x + dx),
  ])
  assert.ok(wheels.slice(1).every((p) => p[4] === 0))
  const inWater = wheels[0][4] > 0
  const events = []
  if (contact !== inWater) {
    events.push([n, inWater ? 'enter' : 'leave', 'FL'])
    pending.push(n)
    contact = inWater
  }
  const before = wet[1]
  const work = []
  if (n > 0) {
    work.push('pose')
    if (rule(n)) {
      work.push('state')
      ruleReads.push(...pending.map((p) => [n, p]))
      pending = []
      for (const { source, body } of reads) {
        if (source === 'sample') {
          assert.equal(collected, false)
          collected = true
          events.push([n, 'collected', body.station])
        }
        if (source === 'home') {
          returned = true
          events.push([n, 'returned', body.marker])
        }
      }
    }
    if (weather(n)) {
      work.push('wet')
      wet = input.weather.findLast(([at]) => at <= due(n))
    }
  }
  count += work.length + events.length
  allEvents.push(...events)
  commits.push({
    scope: input.scope,
    tick: n,
    at: due(n),
    revision: count,
    ground: [ground.revision, ground.levelRevision, ground.maskRevision],
    wheels,
    before,
    weather: wet.slice(1),
    consumed: reads.map((a) => a.id),
    work,
    events,
    pending,
    collected,
    returned,
    stopped: false,
  })
  pending = [...pending]
}
assert.deepEqual(allEvents, expected.events)
assert.deepEqual(ruleReads, expected.ruleReads)
for (const [n, ...row] of expected.anchors) {
  const c = commits[n]
  const [, x, , h, d, deep] = c.wheels[0]
  assert.deepEqual([c.at, x, h, d, deep, c.before, c.weather[0], c.revision], row)
}
let part = 0,
  start = 0,
  completed = 0,
  visible = 0
const displays = frames.map(([n, budget], seq) => {
  const period = (tick) => Math.floor((due(tick) * sky.hz) / 1000000)
  const ready = part > 0 || period(n) > period(start)
  const charge = ready ? Math.min(budget, sky.parts - part) : 0
  if (!part && charge) start = n
  part += charge
  if (part === sky.parts) {
    part = 0
    completed = seq
    visible = start
  }
  const parts = seq === 0 ? sky.parts : charge
  const submits = input.views.length + Number(parts > 0)
  return [seq, n, n + 1, parts, charge, part, completed, visible, submits]
})
assert.deepEqual(displays, expected.display)
const branches = input.branches.map(({ id, seq, ...change }) => {
  const [, atTick, publication, parts] = displays[seq]
  const c = commits[atTick]
  if ('newGeneration' in change) {
    assert.ok(change.newGeneration > c.scope.generation)
    return {
      id,
      atTick,
      first: [change.newGeneration, atTick, 1, 0],
      rulePending: c.pending,
      feedbackPending: change.accepted ? [] : c.events.map(([n]) => n),
      next: [atTick + 1, 2],
    }
  }
  if ('wrongRevision' in change) {
    assert.notEqual(change.wrongRevision, c.ground[0])
    return {
      id,
      atTick,
      kept: [atTick - 1, publication - 1],
      accepted: [],
      republish: [atTick, publication],
    }
  }
  const stages = [...(parts ? ['S'] : []), ...input.views]
  const index = stages.indexOf(change.rejectBefore ?? change.unknown)
  assert.ok(index >= 0)
  return {
    id,
    atTick,
    accepted: stages.slice(0, index),
    unknown: change.unknown ? [change.unknown] : [],
    retry: change.unknown ? [] : stages.slice(index),
  }
})
assert.deepEqual(branches, expected.branches)
const rows = { '--commits': commits, '--frames': displays, '--branches': branches }
const [option, file] = process.argv.slice(2)
if (option) {
  assert.ok(Object.hasOwn(rows, option))
  if (file) {
    const actual = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.deepEqual(actual, rows[option])
  } else {
    for (const row of rows[option]) console.log(JSON.stringify(row))
  }
} else {
  console.log(
    JSON.stringify({
      commits: commits.length,
      outputs: count,
      accepted: accepted.length,
      duplicates: duplicates.length,
      events: allEvents,
      frames: displays.length,
      branches: branches.length,
      submits: displays.reduce((sum, r) => sum + r[8], 0),
    }),
  )
}
