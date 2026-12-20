import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import { compileDomain, domain, sphere, sweep } from '../../../src/engine/domains/index.js'
import { emit, entity, event, when } from '../../../src/engine/composition/index.js'
import {
  compileVfxSequence,
  impactVfx,
  onContact,
  space,
  vfxSequence,
} from '../../../src/engine/vfx/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { unwrap } from '../src/protocol.js'
import { cli, processRun, root } from './process.js'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { project } from './sessions.js'

const plate = 'packages/cli/examples/plate.domain.json'
const beacon = 'packages/cli/examples/beacon.domain.yaml'
const fire = ['simulate', 'action', 'fire', '-f', plate, '--at', '300ms']
const query = ['query', 'bursts', '--stdin', '--output', 'spark', '--space', 'Range', '--seed', '41']
const target = entity('Plate', when(event('hit'), emit('spark', 1)))
const range = domain(
  target,
  sphere('Plate', [0, 0, 8], 1),
  sweep('fire', 'hit', { from: [0, 0, 0], to: [0, 0, 12], radius: 0.2, layer: 'default' }),
)
function hit() {
  const { act, run } = compileDomain(range).create()
  try {
    run.advanceTo(0.3)
    return unwrap(act('fire'))
  } finally {
    run.dispose()
  }
}
test('a long sweep past the edge of a sphere preserves a glancing normal through the action and burst wire formats', () => {
  const extent = 1e10
  const shot = (gap: number) =>
    domain(
      target,
      sphere('Plate', [0, gap, 0], 0.25),
      sweep('fire', 'hit', {
        from: [-extent, 0, 0],
        to: [extent, 0, 0],
        radius: 0.25,
        layer: 'default',
      }),
    )
  const args = ['simulate', 'action', 'fire', '--stdin', '--at', '300ms']
  const gap = 0.5 - 1e-7
  const source = shot(gap)
  const receipt = forward(args, JSON.stringify(source))
  const parsed = JSON.parse(receipt)
  const direct = compileDomain(source).create()
  try {
    direct.run.advanceTo(0.3)
    assert.deepEqual(parsed, unwrap(direct.act('fire')))
  } finally {
    direct.run.dispose()
  }
  assert.ok(parsed.contact)
  const { normal, point } = parsed.contact
  const chord = Math.sqrt((0.5 - gap) * (0.5 + gap))
  assert.ok(Math.abs(normal[0] + 2 * chord) < 1e-11)
  assert.ok(Math.abs(normal[1] + 2 * gap) < 1e-11)
  assert.equal(normal[2], 0)
  assert.ok(Math.abs(Math.hypot(point[0], point[1] - gap, point[2]) - 0.25) < 1e-12)
  const burst = cli(query, 0, receipt).value
  assert.deepEqual(burst, unwrap(onContact('spark', space('Range', 'm'), 41)(parsed)))
  assert.equal(burst.length, 1)
  const missed = cli(args, 1, JSON.stringify(shot(0.5 + 1e-7)))
  assert.equal(missed.error.code, 'physics.miss')
})

function forward(args: string[], input?: string) {
  const result = processRun([...args, '--read-only', '--pass-through'], input)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout
}
test('simulate one action without attributing earlier or simultaneous replay outputs to its receipt', async () => {
  const replay = JSON.stringify([0.1, 0.3].map((at) => ({ at, event: 'hit', entity: 'Plate' })))
  const result = forward([...fire, '--replay', '-'], replay)
  assert.deepEqual(JSON.parse(result), hit())
  const report = cli(['simulate', 'domain', ...fire.slice(2), '--replay', '-'], 0, replay).value
  assert.deepEqual(
    report.outputs.map((item: { time: number }) => item.time),
    [0.1, 0.3, 0.3],
  )
  assert.equal(cli(query, 1, JSON.stringify(report)).ok, false)
  assert.deepEqual(JSON.parse(readFileSync(root + plate, 'utf8')), range)
  assert.equal(processRun(['complete', '--', 'simulate', 'action', '-f', plate, '']).stdout, 'fire\n')
  const registry = createRegistry()
  const { command } = parseArgv(fire, registry, 'single')
  let reads = 0
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async () => {
      reads++
      return JSON.stringify(range)
    },
  }
  const rejected = await execute(command, host, registry)
  assert.ok(!rejected.ok)
  assert.equal(rejected.error.code, 'permission.denied')
  assert.equal(reads, 0)
  assert.deepEqual(
    await execute(command, { ...host, permissions: [...host.permissions, 'execute'] }, registry),
    cli([...fire, '--request-id', 'single']),
  )
})
test('pipe a committed contact through the public effect plan and seek its exact frame', async (t) => {
  const receipt = forward(fire)
  const bursts = forward(query, receipt)
  const expected = unwrap(onContact('spark', space('Range', 'm'), 41)(hit()))
  assert.deepEqual(JSON.parse(bursts), expected)
  assert.deepEqual(expected[0].input.position, [0, 0, 7])
  const { dir, flags } = await project(t)
  await writeFile(join(dir, 'impact.json'), JSON.stringify(impactVfx()))
  const recording = forward(
    ['create', 'vfx-sequence', '-f', 'impact.json', '--with', '-', ...flags],
    bursts,
  )
  const reference = compileVfxSequence(vfxSequence(impactVfx(), expected))
  assert.deepEqual(JSON.parse(recording), reference.ir)
  assert.deepEqual(
    cli(['query', 'vfx-sequence', '--stdin', '--at', '450ms'], 0, recording).value,
    unwrap(reference.read(0.45)),
  )
})
test('the contact projection matches target and event together, wraps seeds and preserves source diagnostics', () => {
  const one = hit()
  const output = one.outputs[0]
  const duplicate = {
    ...one,
    outputs: [{ ...output, entity: 'Other' }, output, { ...output, name: 'pulse' }, output],
  }
  const selected = cli([...query.slice(0, -1), '4294967295'], 0, JSON.stringify(duplicate)).value
  assert.deepEqual(selected, unwrap(onContact('spark', space('Range', 'm'), 4294967295)(duplicate)))
  assert.deepEqual(
    selected.map((b: { input: { seed: number } }) => b.input.seed),
    [4294967295, 0],
  )
  assert.deepEqual(cli(query, 0, forward(['simulate', 'action', 'shift', '-f', beacon])).value, [])
  const touch = JSON.parse(forward(['simulate', 'action', 'touch', '-f', beacon]))
  assert.equal(touch.presentation.length, 2)
  assert.deepEqual(cli(query, 0, JSON.stringify(touch)).value, [])
  const bad = { ...one, contact: { ...one.contact, normal: [0, 0, 0] } }
  const normal = cli(query, 1, stringify(bad))
  assert.equal(normal.error.code, 'vfx.normal')
  assert.deepEqual(normal.error.path, ['contact', 'normal'])
  assert.ok(normal.locations[0].start.line > 1)
  const time = cli(query, 1, stringify({ ...one, outputs: [{ ...output, time: 1e20 }] }))
  assert.equal(time.error.code, 'vfx.time')
  assert.deepEqual(time.error.path, ['outputs', 0, 'time'])
  assert.ok(time.locations[0].start.line > 1)
})
test('a rejected sweep never forwards a receipt or a partial burst list', () => {
  const move = JSON.stringify([{ at: 0, event: 'move', entity: 'Beacon' }])
  const args = ['simulate', 'action', 'touch', '-f', beacon, '--replay', '-']
  const fail = cli(args, 1, move)
  assert.equal(fail.error.code, 'physics.miss')
  const forwarded = processRun([...args, '--pass-through'], move)
  assert.equal(forwarded.status, 1)
  assert.equal(forwarded.stdout, '')
  assert.match(forwarded.stderr, /physics.miss/)
  assert.equal(cli(['simulate', 'action', 'unknown', '-f', plate], 1).error.code, 'domain.command')
  assert.equal(cli([...query.slice(0, -1), '4294967296'], 1, '{}').ok, false)
})
