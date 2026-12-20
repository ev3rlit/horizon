import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  clock,
  compileClock,
  rate,
  instant,
  inZone,
  calendar,
  shift,
  roundTo,
  truncateTo,
  seconds,
} from '../../../src/engine/chrono/index.js'
import { cli, processRun, root, expedition } from './process.js'
import { project } from './sessions.js'
const file = 'works/expedition.clock.yaml'
const local = clock(instant('2026-12-19T08:00:00+09:00', inZone('Asia/Seoul')), rate('1h'))
const json = (x: unknown) => JSON.stringify(x, null, 2)
const create = ['create', 'clock', '--origin', local.origin.at, '--zone', 'Asia/Seoul', '--rate', '1h']
const subject = ['clock', '-f', file]
test('compile and create the Expedition calendar with the engine, preserving authored spellings on validation', () => {
  const old = parse(readFileSync(root + file, 'utf8'))
  const compiled = compileClock(old)
  const raw = processRun(['validate', ...subject, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), old)
  assert.deepEqual(cli(['compile', ...subject]).value, compiled.ir)
  assert.deepEqual(cli([...create, '--read-only']).value, local)
  assert.deepEqual(local, compiled.ir)
  const queried = cli(['query', ...subject, '--at', '2s500ms', '--layout', '15:04:05']).value
  assert.deepEqual(queried, { elapsed: 2.5, time: '2026-12-19T10:30:00+09:00', formatted: '10:30:00' })
  assert.deepEqual(cli(['query', ...subject, '--at', '2026-12-19T01:30:00Z']).value, {
    elapsed: 2.5,
    time: queried.time,
  })
  const report = cli(['validate', 'clock', '--stdin'], 0, json(local)).value
  assert.deepEqual(report, { valid: true, origin: compiled.timeAt(seconds(0)).toJSON() })
  const actual = cli(
    ['inspect', 'entity', 'Scout', '-f', expedition, '--clock', '-', '--at', queried.time],
    0,
    json(local),
  ).value
  assert.equal(actual.status.time, queried.elapsed)
})
test('a rational calendar rate rounds a target to the first representable game tick and can be queried in either direction', () => {
  const origin = '2026-12-19T00:00:00Z'
  const fast = cli(['create', 'clock', '--origin', origin, '--rate', '3s', '--elapsed', '2s']).value
  const plan = compileClock(clock(instant(origin), rate('3s', '2s')))
  assert.deepEqual(fast, plan.ir)
  const first = cli(
    ['query', 'clock', '--stdin', '--at', '2026-12-19T00:00:00.000001501Z'],
    0,
    json(fast),
  ).value
  assert.equal(first.elapsed, 0.000002)
  assert.equal(first.time, plan.timeAt(seconds(0.000002)).toJSON())
  assert.deepEqual(cli(['query', 'clock', '--stdin', '--at', '2us'], 0, json(fast)).value, first)
})
test('calendar order survives repeated composition and a daylight-saving boundary', async (t) => {
  const { call, dir } = await project(t)
  const origin = instant('2026-03-07T12:00:00-05:00', inZone('America/New_York'))
  const start = clock(origin, rate('1h'))
  const file = join(dir, 'start.json')
  await writeFile(file, json(start))
  const compose = ['compose', 'clock', '-f', 'start.json', '--with', '-']
  const day = calendar({ days: 1 })
  const tomorrow = call(compose, 0, json(day)).value
  const fixed = call(compose, 0, json(shift('24h'))).value
  assert.deepEqual(tomorrow, clock(instant(origin, day), start.rate))
  const zero = ['query', 'clock', '--stdin', '--at', '0']
  assert.equal(call(zero, 0, json(tomorrow)).value.time, '2026-03-08T12:00:00-04:00')
  assert.equal(call(zero, 0, json(fixed)).value.time, '2026-03-08T13:00:00-04:00')
  const steps = [day, shift('1h30m'), roundTo('1h'), truncateTo('2h')]
  const combined = call(compose, 0, stringify(steps)).value
  assert.deepEqual(combined, clock(instant(origin, ...steps), start.rate))
  assert.equal(readFileSync(file, 'utf8'), json(start))
})
test('invalid and missing clock arguments, early dates and ill-typed adjustment documents are attributed to the right source', () => {
  for (const [args, code] of [
    [['create', 'clock', '--origin', 'today'], 'schema.invalid'],
    [[...create, '--elapsed', '0s'], 'schema.invalid'],
    [['create', 'clock', '--origin', local.origin.at, '--zone', 'Local'], 'schema.invalid'],
    [['create', 'clock', '--origin', local.origin.at, '--zone', 'Nowhere/Broken'], 'time.invalid'],
    [['query', ...subject, '--at', '2020-01-01T00:00:00Z'], 'time.invalid'],
    [['query', ...subject, '--at', '10kg'], 'time.invalid'],
    [['query', ...subject, '--at', '1ns'], 'time.invalid'],
    [['compose', 'clock', '--stdin', '--with', '-'], 'input.conflict'],
  ] as const)
    assert.equal(cli([...args], 1).error.code, code)
  const invalid = cli(
    ['compose', ...subject, '--with', '-'],
    1,
    json([shift('3h'), { kind: 'shift', by: '1kg' }]),
  )
  assert.deepEqual(invalid.locations[0].source, [1, 'by'])
  assert.equal(invalid.locations[0].file, '-')
  const badZone = cli(
    ['compose', ...subject, '--with', '-'],
    1,
    json([{ kind: 'zone', name: 'Nowhere/Never' }]),
  )
  assert.equal(badZone.error.code, 'time.invalid')
  assert.deepEqual(badZone.locations[0].source, [0, 'name'])
  assert.equal(badZone.locations[0].file, '-')
})
