// Cross-check the raw traces, including data not present in the 02 projection.
// No producer, renderer, scheduling or projection code is used to judge the traces.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import input from './integration-input.json' with { type: 'json' }
import expected from './integration-expected.json' with { type: 'json' }

const directory = process.env.EVERLIGHT_FORD_TRACE || mkdtempSync(join(tmpdir(), 'ford-05-'))
if (!process.env.EVERLIGHT_FORD_TRACE) {
  after(() => rmSync(directory, { recursive: true, force: true }))
  const { NODE_TEST_CONTEXT, ...env } = process.env
  execFileSync(process.execPath, ['--import', 'tsx', '--test', 'tests/execution-ford.test.ts'], {
    env: { ...env, EVERLIGHT_FORD_TRACE: directory },
  })
}
const read = (name) =>
  readFileSync(join(directory, name + '.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
const data = Object.fromEntries(
  [
    'commands',
    'requests',
    'realtime-requests',
    'commits',
    'frames',
    'submissions',
    'attempts',
    'branches',
  ].map((name) => [name, read(name)]),
)
const { scope, clock } = input
const time = (tick) => Math.floor((tick * 1_000_000 + 60) / 120)
const stamp = (at, revision, ...source) => ({ scope, clock, at, revision, source })
const stages = (row) => (row[3] ? ['S', ...input.views] : input.views)

function checkExecution(rows) {
  const { commands, requests, commits } = rows
  assert.equal(commands.length, input.offers.length)
  assert.equal(commits.length, 125)
  assert.equal(requests.length, 15)
  assert.deepEqual(
    rows['realtime-requests'],
    requests.map((r) => ({ ...r, source: 'realtime' })),
  )
  for (const [i, [, rawUs, source, revision, body]] of input.offers.entries()) {
    assert.deepEqual(commands[i], {
      rawId: i + 1,
      rawUs,
      stamp: stamp(rawUs - input.originUs, revision, source),
      body,
      status: expected.duplicateRaw.includes(i + 1) ? 'duplicate' : 'accepted',
    })
  }
  let tick = 0,
    revision = 0,
    previous = 0
  let previousWeather = { initial: 'dry' }
  const published = new Map()
  for (const [i, r] of requests.entries()) {
    // A zero-step request funds tick 23. A second request runs it without new time.
    const seq = i < 3 ? i + 1 : i
    const target = input.frames[seq][0]
    const at = time(target)
    assert.deepEqual(
      [r.source, r.us, r.maxSteps, r.failures, r.eligible],
      ['virtual', at - previous, i === 2 ? 0 : i === 3 ? 1 : undefined, [], [scope.id]],
    )
    assert.equal(r.notices.length, i === 2 ? 0 : target - tick)
    assert.deepEqual(
      r.attempts,
      r.notices.map(() => scope.id),
    )
    assert.deepEqual(r.funding, [
      {
        scope,
        from: previous,
        elapsed: at,
        seconds: (at - previous) / 1e6,
        status: 'accepted',
        reason: i === 2 ? 'shared' : 'idle',
      },
    ])
    previous = at
    for (const { turn, receipt, outputs } of r.notices) {
      const c = commits[++tick]
      assert.deepEqual(
        [c.tick, c.at, c.scope, c.ground, receipt],
        [tick, time(tick), scope, [4, 2, 3], { status: 'committed', warnings: [] }],
      )
      const units = [
        ['wheel', 1, 'pose'],
        ...(!(tick % 2) ? [['rules', 2, 'state']] : []),
        ...(!(tick % 12) ? [['weather', 12, 'wet']] : []),
      ]
      assert.equal(turn.length, units.length)
      const inputs = expected.consumed.filter(([, n]) => n === tick).map(([id]) => id)
      assert.deepEqual(c.consumed, inputs)
      const events = expected.events.filter(([n]) => n === tick)
      assert.deepEqual(c.events, events)
      const produced = []
      for (const [index, [unit, period, port]] of units.entries()) {
        const { ticket, reads } = turn[index]
        assert.deepEqual(ticket, {
          scope,
          clock,
          at: c.at,
          path: [scope.id, unit],
          run: tick / period,
          attempt: 1,
        })
        assert.equal(turn[index].seq, seq)
        for (const name of unit === 'wheel' ? ['drive'] : unit === 'rules' ? ['sample', 'home'] : []) {
          assert.deepEqual(
            reads[name],
            inputs.map((id) => commands[id - 1].stamp).filter((s) => s.source[0] === name),
          )
        }
        if (unit === 'wheel') assert.deepEqual(reads.wet, previousWeather, 'wrong previous weather')
        if (unit === 'rules') {
          assert.deepEqual(reads.pose, produced[0])
          assert.deepEqual(
            reads.contact,
            expected.ruleReads.filter(([n]) => n === tick).map(([, n]) => published.get(n)),
          )
        }
        if (unit === 'weather')
          assert.deepEqual(
            reads.state,
            produced.find((s) => s.source[2] === 'state'),
          )
        const output = (name) => stamp(c.at, ++revision, scope.id, unit, name)
        produced.push(output(port))
        if (unit === 'weather') previousWeather = produced.at(-1)
        for (const [, kind] of events) {
          const contact = kind === 'enter' || kind === 'leave'
          if (unit !== (contact ? 'wheel' : 'rules')) continue
          const source = output(contact ? 'contact' : kind)
          published.set(tick, source)
          produced.push(source)
        }
      }
      assert.deepEqual(outputs, produced)
      assert.equal(c.revision, revision)
    }
  }
  assert.deepEqual([tick, revision, published.size], [124, 200, 4])
  return expected.events.map((event) => {
    const [tick, , wheel] = event
    const position = commits[tick].wheels.find(([id]) => id === wheel)
    const location = position ? [position[1] / 1000, 0.2, position[2] / 1000] : null
    return { tick, at: time(tick), source: published.get(tick), event, location }
  })
}

function checkViews({ frames, submissions, commits }, effects) {
  assert.deepEqual(frames, expected.display)
  assert.equal(submissions.length, frames.length)
  let number = 0,
    captured = 0
  for (const [seq, row] of frames.entries()) {
    const [, tick, revision, parts] = row
    const current = commits[tick]
    const result = submissions[seq]
    assert.deepEqual(result.pin, stamp(time(tick), revision, 'published'), 'wrong published stamp')
    assert.deepEqual(result.row, row)
    assert.equal(result.completion, 'recorded-only')
    assert.deepEqual(
      result.stages,
      stages(row).map((stage) => ({ stage, frame: ++number, status: 'accepted' })),
      'duplicate or missing submission',
    )
    if (parts && (!seq || !frames[seq - 1][5])) captured = tick
    assert.equal(result.captured, captured, 'wrong sky capture')
    const events = effects.filter((e) => e.tick === tick)
    assert.deepEqual(result.events, events, 'missing or foreign event')
    const uniforms = result.uniforms.slice()
    if (parts) {
      const sky = uniforms.shift()
      const [, humidity, wind] = commits[captured].weather
      assert.deepEqual(
        [sky.captured, sky.wind, sky.humidity],
        [[captured], [wind, 0, 0], [Math.fround(humidity)]],
      )
    }
    assert.equal(uniforms.length, 2)
    for (const view of uniforms) {
      assert.deepEqual(view.moisture, [Math.fround(current.weather[1])])
      assert.deepEqual(view.water, [current.wheels[0][4] / 1000, 0.2, 0].map(Math.fround))
      for (const [id, x, z, y, d, deep] of current.wheels) {
        const h = Math.max(0, Math.min(400, ((x - 1000) * 2) / 5))
        assert.deepEqual([y, d, deep], [h, Math.max(0, 200 - h), 200 - h > 110])
        const key = id.toLowerCase()
        assert.deepEqual(
          view[key],
          [x, y, z].map((n) => Math.fround(n / 1000)),
        )
        assert.deepEqual(view[key + 'Mask'], [1, Number(d > 0), Number(deep)])
      }
      for (const [kind, key] of [
        ['enter', 'splash'],
        ['leave', 'exitPoint'],
      ]) {
        const point = events.find((e) => e.event[1] === kind)?.location
        assert.deepEqual(view[key], (point ?? [0, 0, 0]).map(Math.fround))
      }
    }
  }
  assert.equal(number, 43)
}

function checkAttempts({ branches, attempts }, effects) {
  assert.deepEqual(branches, expected.branches)
  assert.equal(attempts.length, input.branches.length)
  for (const [i, { id, seq, accepted, rejectBefore, unknown }] of input.branches.entries()) {
    const prefix = expected.display.slice(0, seq).flatMap(stages)
    const trial = attempts[i]
    const issued = []
    const submit = (stage, status = 'accepted') =>
      issued.push({ stage, frame: issued.length + 1, status })
    for (const stage of prefix) submit(stage)
    if (accepted !== false)
      for (const stage of stages(expected.display[seq])) {
        if (stage === unknown) {
          submit(stage, 'unknown')
          break
        }
        if (stage === rejectBefore) submit(stage, 'rejected')
        submit(stage)
      }
    const deferred = accepted === false || unknown
    assert.deepEqual(
      trial,
      {
        id,
        seq,
        attempts: issued,
        consumed: deferred ? [] : [effects[0]],
        pending: deferred ? [effects[0]] : seq === 5 ? [effects[1]] : [],
      },
      'invalid retry or feedback cursor',
    )
  }
}
function verify(rows) {
  const effects = checkExecution(rows)
  checkViews(rows, effects)
  checkAttempts(rows, effects)
}

test('join both raw clocks, commits, pinned views, attempts and feedback', () => verify(data))
for (const [name, mutate, reason] of [
  ['foreign world', (r) => (r.submissions[3].pin.scope.id = 'other'), /wrong published stamp/],
  ['old generation', (r) => r.submissions[3].pin.scope.generation--, /wrong published stamp/],
  ['wrong time', (r) => r.submissions[4].pin.at++, /wrong published stamp/],
  ['missing entry', (r) => r.submissions[3].events.pop(), /missing or foreign event/],
  [
    'duplicate view',
    (r) => r.submissions[3].stages.push(r.submissions[3].stages[0]),
    /duplicate or missing submission/,
  ],
  ['split restarted', (r) => (r.submissions[5].captured = 25), /wrong sky capture/],
  [
    'retry after unknown acceptance',
    (r) => r.attempts.at(-1).attempts.push({ stage: 'B', frame: 12, status: 'accepted' }),
    /invalid retry/,
  ],
])
  test('reject ' + name, () => {
    const copy = structuredClone(data)
    mutate(copy)
    assert.throws(() => verify(copy), reason)
  })
