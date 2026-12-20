import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  compileVfx,
  emission,
  impactVfx,
  inspectVfx,
  space,
  vfx,
  sparks,
  type VfxBuffer,
} from '../../../src/engine/vfx/index.js'
import { inspector, readout, valueAt } from '../../../src/engine/inspection/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/spray.vfx.yaml'
const hitFile = 'packages/cli/examples/deck.emission.json'
const spray = parse(readFileSync(root + file, 'utf8'))
const hit = emission(space('Deck', 'm'), [2, 0.03, -1], [0, 1, 0], 1234)
const plan = compileVfx(spray)
const args = ['vfx', '-f', file]
const event = ['--emission', hitFile]
const impact = [...args, ...event]
const reference = (...argv: string[]) => {
  const run = processRun(argv, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(run.status, 0, run.stdout + run.stderr)
  return JSON.parse(run.stdout)
}
test('the plan, dependency order, source slots and inspector readings match the public VFX inspector', async (t) => {
  const { dir } = await project(t)
  assert.deepEqual(cli(['get', 'schema', 'vfx']).value, reference('--schema=vfx'))
  assert.deepEqual(cli(['get', 'schema', 'emission']).value, reference('--schema=emission'))
  assert.deepEqual(cli(['compile', ...args]).value, reference(file, '--ir'))
  const report = cli(['inspect', ...args]).value
  assert.deepEqual({ ok: true, ...report }, reference(file))
  assert.deepEqual(report, { kind: 'vfx', vfx: inspectVfx(plan) })
  assert.deepEqual(report.vfx.order, ['water', 'ripple'])
  assert.deepEqual(
    report.vfx.layers.map((x: { id: string }) => x.id),
    ['ripple', 'water'],
  )
  const checked = cli(['validate', ...args]).value
  assert.deepEqual(checked, {
    valid: true,
    kind: 'vfx',
    id: 'Spray',
    duration: 0.83,
    capacity: 4,
    layers: 2,
  })
  const data = processRun(['validate', ...args, '--pass-through'])
  assert.equal(data.status, 0, data.stderr)
  assert.deepEqual(JSON.parse(data.stdout), spray)
  for (const emit of ['layers', 'steps', 'order'] as const)
    assert.deepEqual(
      cli(['compile', 'vfx', '--stdin', '--emit', emit], 0, data.stdout).value,
      plan[emit],
    )
  const panel = inspector(
    'Budget',
    readout('count', '입자 슬롯', valueAt('id'), ' · ', valueAt('capacity'), '개'),
  )
  const source = stringify(panel)
  await writeFile(join(dir, 'slots.yaml'), source)
  const read = cli(['inspect', ...args, '--inspector', '-'], 0, source).value
  assert.deepEqual({ ok: true, ...read }, reference(file, '--inspector=' + join(dir, 'slots.yaml')))
  assert.equal(read.inspection.values[0].value, 'Spray · 4개')
})
test('point-in-time readings use the engine clock at the gap, the delayed boundary and the exclusive end', () => {
  const instance = unwrap(plan.spawn(hit))
  assert.deepEqual(JSON.parse(readFileSync(root + hitFile, 'utf8')), hit)
  const schema = z.fromJSONSchema(cli(['get', 'schema', 'vfx-frame']).value)
  const report = cli(['inspect', ...impact, '--at', '250ms', '--read-only']).value
  assert.deepEqual({ ok: true, ...report }, reference(file, '--emission=' + hitFile, '--at=250ms'))
  const y = report.frame.layers[0].points[0].position[1]
  assert.ok(Math.abs(y - (0.03 + 3 * 0.25 - 4.905 * 0.25 ** 2)) < 1e-15)
  for (const [at, time, active] of [
    ['510ms', 0.51, ['ripple']],
    ['500ms', 0.5, []],
    ['0.25', 0.25, ['water']],
    ['830ms', 0.83, []],
    ['0.0000006', 0.0000006, ['water']],
    ['25h', 90000, []],
  ] as const) {
    const frame = cli(['query', ...impact, '--at', at]).value
    assert.deepEqual(frame, unwrap(instance.read(time)))
    assert.deepEqual(
      frame.layers.map((row: { id: string }) => row.id),
      active,
    )
    assert.ok(schema.safeParse(frame).success)
  }
  assert.deepEqual(cli(['query', ...impact]).value, unwrap(instance.read(0)))
})
test('packed engine columns and immutable frames agree across SDK, subprocess, repeated seeds and normal normalization', async () => {
  const raw = processRun(['query', ...impact, '--at', '250ms', '--emit', 'columns', '--pass-through'])
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout).ages, [-1, 0.25])
  const effect = impactVfx()
  const system = compileVfx(effect)
  const command = ['query', 'vfx', '--stdin', '--emission', 'event.json', '--at', '100ms']
  const registry = createRegistry()
  const host = (seed: number) => ({
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async () => JSON.stringify({ ...hit, seed, normal: [0, 3, 0] }),
    stdin: async () => JSON.stringify(effect),
  })
  const input = async (seed: number, emit: string) => {
    const request = parseArgv([...command, '--emit', emit], registry, 'impact').command
    const result = await execute(request, host(seed), registry)
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    return result.value
  }
  const run = unwrap(system.spawn({ ...hit, normal: [0, 3, 0] }))
  const frame = unwrap(run.read(0.1))
  assert.deepEqual(frame.normal, [0, 1, 0])
  assert.deepEqual(await input(1234, 'frame'), frame)
  assert.notDeepEqual(await input(1235, 'frame'), frame)
  assert.deepEqual(await input(1234, 'frame'), frame)
  const buffer = unwrap(run.readInto(system.createBuffer(), 0.1))
  const wire = Object.fromEntries(
    Object.keys(buffer).map((key) => [key, Array.from(buffer[key as keyof VfxBuffer])]),
  )
  assert.deepEqual(await input(1234, 'columns'), wire)
})
test('declaration, time, inspector and emission errors remain separate and contradictory inputs fail before dispatch', () => {
  const hitError = cli(
    ['query', ...args, '--emission', '-'],
    1,
    stringify({ ...hit, normal: [0, 0, 0] }),
  )
  assert.equal(hitError.error.code, 'vfx.normal')
  assert.deepEqual(hitError.locations[0].source, ['normal'])
  assert.equal(hitError.locations[0].file, '-')
  const invalid = structuredClone(spray)
  invalid.parts[1].after = ['ripple']
  const loop = cli(['compile', 'vfx', '--stdin'], 1, stringify(invalid))
  assert.equal(loop.error.code, 'vfx.cycle')
  assert.deepEqual(loop.locations[0].source, loop.error.path)
  const full = cli(
    ['validate', 'vfx', '--stdin'],
    1,
    JSON.stringify(vfx('TooMany', sparks('a', 16384), sparks('b', 1))),
  )
  assert.equal(full.error.code, 'vfx.capacity')
  assert.deepEqual(full.locations[0].source, ['parts', 1, 'motion'])
  for (const flags of [
    ['--at', '1s'],
    ['--inspector', 'slots.yaml', ...event],
  ]) {
    assert.equal(cli(['inspect', ...args, ...flags, '--emit-command'], 1).ok, false)
  }
  assert.equal(cli(['query', 'vfx', '--stdin', '--emission', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli(['query', ...impact, '--at', '-1s'], 1).error.code, 'vfx.time')
  assert.equal(cli(['query', ...impact, '--at', 'tomorrow'], 1).error.code, 'time.invalid')
  const huge = cli(['query', ...impact, '--at', '1e20'], 1)
  assert.equal(huge.error.code, 'vfx.time')
  assert.equal(huge.locations, undefined)
  const badSeed = cli(['query', ...args, '--emission', '-'], 1, JSON.stringify({ ...hit, seed: -1 }))
  const failed = plan.spawn({ ...hit, seed: -1 })
  if (failed.ok) assert.fail()
  assert.equal(badSeed.error.code, failed.error.code)
  assert.deepEqual(badSeed.locations[0].source, ['seed'])
  assert.equal(cli(['query', ...args, '--emission', '-'], 1, '{').locations[0].file, '-')
})
