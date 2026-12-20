import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { seconds } from '../../../src/engine/composition/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import {
  burstAt,
  compileVfxSequence,
  emission,
  inspectVfxSequence,
  space,
  sparks,
  vfx,
  vfxSequence,
} from '../../../src/engine/vfx/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/ricochet.vfx-sequence.json'
const args = ['vfx-sequence', '-f', file]
const effect = vfx('Brass', sparks('hot', 12))
const wall = space('Wall', 'm')
const first = burstAt(seconds(0.25), emission(wall, [0, 2, 7], [0, 0, -1], 41))
const next = burstAt(seconds(0.4), emission(wall, [1, 2, 6], [-1, 0, 0], 42))
const clip = vfxSequence(vfxSequence(effect, first), next)
const plan = compileVfxSequence(clip)
function reference(...argv: string[]) {
  const res = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(res.status, 0, res.stderr + res.stdout)
  return JSON.parse(res.stdout)
}
test('read overlapping bursts using the public sequence schema, inspector, IR and a reusable budget panel', async (t) => {
  const { dir } = await project(t)
  assert.deepEqual(JSON.parse(readFileSync(root + file, 'utf8')), clip)
  assert.deepEqual(cli(['get', 'schema', 'vfx-sequence']).value, reference('--schema=vfxSequence'))
  const checked = cli(['validate', ...args]).value
  assert.deepEqual(checked, {
    valid: true,
    kind: 'vfxSequence',
    effect: 'Brass',
    bursts: 2,
    duration: 0.75,
    peak: 24,
  })
  const raw = processRun(['validate', ...args, '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), clip)
  assert.deepEqual(
    cli(['compile', 'vfx-sequence', '--stdin'], 0, raw.stdout).value,
    reference(file, '--ir'),
  )
  const summary = cli(['inspect', ...args]).value
  assert.deepEqual({ ok: true, ...summary }, reference(file))
  assert.deepEqual(summary.sequence, inspectVfxSequence(plan))
  const sample = cli(['inspect', ...args, '--at', '500ms', '--read-only']).value
  assert.deepEqual({ ok: true, ...sample }, reference(file, '--at=500ms'))
  assert.deepEqual(
    sample.frames.map((x: { index: number; at: number; frame: { time: number } }) => [
      x.index,
      x.at,
      x.frame.time,
    ]),
    [
      [0, 0.25, 0.25],
      [1, 0.4, 0.1],
    ],
  )
  const budget = stringify(
    inspector('Budget', readout('capacity', '동시 입자', valueAt('effect'), ' · ', valueAt('peak'))),
  )
  const path = join(dir, 'budget.yaml')
  await writeFile(path, budget)
  const data = cli(['inspect', ...args, '--inspector', '-'], 0, budget).value
  assert.deepEqual({ ok: true, ...data }, reference(file, '--inspector=' + path))
  assert.equal(data.inspection.values[0].value, 'Brass · 24')
})
test('seeking before, inside, between and after effects agrees with the plan in arbitrary order and across the SDK', async () => {
  const registry = createRegistry()
  const command = (time: string) => parseArgv(['query', ...args, '--at', time], registry, 'seek').command
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async () => JSON.stringify(clip),
  }
  for (const [at, t, indices] of [
    ['600ms', 0.6, [1]],
    ['.5', 0.5, [0, 1]],
    ['0.249999', 0.249999, []],
    ['750ms', 0.75, []],
    ['250ms', 0.25, [0]],
    ['400ms', 0.4, [0, 1]],
    ['0.5', 0.5, [0, 1]],
  ] as const) {
    const out = await execute(command(at), host, registry)
    if (!out.ok) assert.fail(out.error.code)
    const ref = unwrap(plan.read(t))
    assert.deepEqual(out.value, ref)
    assert.deepEqual(
      ref.map((x) => x.index),
      indices,
    )
  }
  assert.deepEqual(cli(['query', ...args]).value, [])
  const exact = vfxSequence(effect, first, burstAt(first.at, next.input))
  const simultaneous = cli(
    ['query', 'vfx-sequence', '--stdin', '--at', '250ms'],
    0,
    JSON.stringify(exact),
  ).value
  assert.deepEqual(
    simultaneous.map((x: { index: number }) => x.index),
    [0, 1],
  )
  const spray = parse(readFileSync(root + 'packages/cli/examples/spray.vfx.yaml', 'utf8'))
  const delayed = JSON.stringify(vfxSequence(spray, first))
  assert.deepEqual(cli(['query', 'vfx-sequence', '--stdin', '--at', '750ms'], 0, delayed).value, [])
  assert.equal(
    cli(['query', 'vfx-sequence', '--stdin', '--at', '760ms'], 0, delayed).value[0].frame.layers[0].id,
    'ripple',
  )
  const late = vfxSequence(effect, burstAt(seconds(86400), first.input))
  const remaining = cli(
    ['inspect', 'vfx-sequence', '--stdin', '--at', '24h100ms'],
    0,
    JSON.stringify(late),
  ).value
  assert.equal(remaining.sequence.duration, 86400.35)
  assert.deepEqual(remaining.frames, unwrap(compileVfxSequence(late).read(86400.1)))
})
test('invalid timing, overlap, dependency and normal errors point at the scheduled occurrence or its effect', () => {
  const check = (data: unknown, code: string, source: (string | number)[]) => {
    const failure = cli(['validate', 'vfx-sequence', '--stdin'], 1, JSON.stringify(data))
    assert.equal(failure.error.code, code)
    assert.deepEqual(failure.error.path, source)
    assert.deepEqual(failure.locations[0].source, source)
  }
  check(vfxSequence(effect, next, first), 'vfx.order', ['bursts', 1, 'at'])
  check(vfxSequence(effect, burstAt(seconds(0.0000001), next.input)), 'vfx.precision', [
    'bursts',
    0,
    'at',
  ])
  check(
    vfxSequence(effect, first, { ...next, input: { ...next.input, normal: [0, 0, 0] } }),
    'vfx.normal',
    ['bursts', 1, 'input', 'normal'],
  )
  const full = vfx('Large', sparks('hot', 8193))
  check(vfxSequence(full, first, next), 'vfx.overlap', ['bursts', 1, 'at'])
  const missing = vfx('Invalid', { ...sparks(), after: ['removed'] })
  check(vfxSequence(missing, first), 'vfx.dependency', ['effect', 'parts', 0, 'after', 0])
  const freed = vfxSequence(full, first, burstAt(seconds(0.6), next.input))
  assert.equal(cli(['validate', 'vfx-sequence', '--stdin'], 0, JSON.stringify(freed)).value.peak, 8193)
  for (const at of ['-1s', '1e20']) {
    const invalid = cli(['query', ...args, '--at', at], 1)
    assert.equal(invalid.error.code, 'vfx.time')
    assert.equal(invalid.locations, undefined)
  }
  assert.equal(
    cli(['inspect', ...args, '--at', '1s', '--inspector', '-', '--emit-command'], 1).ok,
    false,
  )
  assert.equal(
    cli(['inspect', 'vfx-sequence', '--stdin', '--inspector', '-'], 1).error.code,
    'input.conflict',
  )
})
