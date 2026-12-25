import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compile, defineWorld, evaluate, serializeWorld } from '../../../src/engine/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { cli, root, processRun } from './process.js'
import { project, pin } from './sessions.js'

const intent = 'works/scout.intent.yaml'
const file = 'summit.project.json'
const source = ['project', '-f', file]
const output = 'peak.world.json'
const built = ['world', '-f', output]
const build = ['build', ...source, '--output', output]
const at = ['--at', '8s']
const spec = parse(readFileSync(root + intent, 'utf8'))

test('solve → create → build → run → test ties the delivered world to a passing scenario', async (t) => {
  const { dir, call } = await project(t)
  const solved = cli(['solve', 'intent', '-f', intent]).value
  const stream = processRun(['solve', 'intent', '-f', intent, '--pass-through'])
  assert.equal(stream.status, 0)
  const created = call(['create', 'project', 'summit', '--with', '-'], 0, stream.stdout).value
  assert.deepEqual(created.entities, ['Scout'])
  const original = await readFile(join(dir, file))
  const preview = call([...build, '--read-only', '--dry-run']).value
  await assert.rejects(readFile(join(dir, output)), { code: 'ENOENT' })
  assert.equal(call([...build, '--read-only'], 1).error.code, 'permission.denied')
  const report = call(build).value
  assert.deepEqual(report, { ...preview, applied: true })
  const raw = await readFile(join(dir, output), 'utf8')
  const compiled = defineWorld(call(['compile', ...source]).value)
  assert.equal(raw, serializeWorld(compiled))
  assert.deepEqual(JSON.parse(raw).simulation.game, solved.ir.game)
  const geometry = compile(compiled)
  assert.equal(report.geometry.triangles, geometry.terrain.indices.length / 3)
  assert.equal(report.geometry.triangles, 18432)
  const live = call(['run', ...source, ...at]).value
  const published = call(['run', ...built, ...at, '--request-id', 'flight'])
  assert.deepEqual(live, published.value)
  assert.deepEqual(live.geometry, report.geometry)
  assert.deepEqual(live.outputs, solved.report.outputs)
  assert.deepEqual(live.frame.pose, evaluate(compiled, 8).pose)
  assert.equal(live.simulation.values['Scout.heat'], 40)
  assert.equal(live.frame.t, 8)
  assert.equal(live.generation, 1)
  const registry = createRegistry()
  const cmd = parseArgv(['run', ...built, ...at], registry, 'flight', dir).command
  assert.deepEqual(await execute(cmd, localEnvironment(dir), registry), published)
  const rejected = call(['test', ...built, '--against', '-'], 1, stringify(spec))
  assert.equal(rejected.error.code, 'intent.unsatisfied')
  assert.equal(rejected.locations[0].file, '-')
  assert.deepEqual(rejected.locations[0].source, ['goals', 0])
  assert.equal(rejected.observed.checks[0].actual, 71)
  const oracle = ['--against', 'check.yaml']
  await writeFile(join(dir, 'check.yaml'), stringify({ ...spec, source: solved.source }))
  const verified = call(['test', ...source, ...oracle]).value
  assert.deepEqual(verified.verification, solved.verification)
  assert.deepEqual(verified.intent, solved.report)
  assert.deepEqual(call(['test', ...built, ...oracle]).value, verified)
  assert.equal(call(['test', ...built, ...at]).value.verification.outputs, 1)
  const other = JSON.parse(raw)
  other.simulation.game.entities[0].components.find((c: { id: string }) => c.id === 'heat').initial = 85
  await writeFile(join(dir, output), JSON.stringify(other))
  const failed = call(['test', ...built, ...oracle], 1)
  assert.equal(failed.error.code, 'replay.diverged')
  assert.ok(failed.error.path.includes('Scout.heat'))
  assert.equal(call([...build, ...pin(report.nextRevision)], 1).error.code, 'revision.conflict')
  assert.deepEqual(JSON.parse(await readFile(join(dir, output), 'utf8')), other)
  assert.deepEqual(await readFile(join(dir, file)), original)
})

test('only an explicitly versioned output can be rebuilt and no unrelated file is replaced', async (t) => {
  const { call, dir } = await project(t)
  const created = call(['create', 'project', 'summit']).value
  const base = call(build).value
  const path = join(dir, output)
  const old = await readFile(path, 'utf8')
  assert.equal(call(build, 1).error.code, 'revision.conflict')
  assert.equal(call(['test', ...built], 1).error.code, 'world.simulation')
  assert.equal(call(['run', ...source, '--at', '31s'], 1).error.code, 'world.duration')
  assert.equal(call(['run', ...built, '--at', '3s']).value.frame.t, 3)
  call([
    'compose',
    ...source,
    '--with',
    'game.yaml',
    '--replay',
    'inputs.json',
    ...pin(created.nextRevision),
  ])
  const update = [...build, ...pin(base.nextRevision)]
  const plan = call([...update, '--dry-run']).value
  assert.equal(await readFile(path, 'utf8'), old)
  assert.deepEqual(call(update).value, { ...plan, applied: true })
  const run = call(['run', ...built, '--at', '5.5s']).value
  assert.equal(run.simulation.values['Scout.speed'], 3.2)
  assert.equal(call(['test', ...built]).value.through, 30)
  assert.equal(call(['run', ...source]).value.frame.t, 30)
  assert.equal(run.outputs[0].name, 'cold')
  assert.deepEqual(run.recording, JSON.parse(await readFile(join(dir, 'inputs.json'), 'utf8')))
  const unchanged = await readFile(join(dir, file))
  call(['build', ...source, '--output', file, ...pin(plan.nextRevision)], 1)
  assert.deepEqual(await readFile(join(dir, file)), unchanged)
})

test('surveyed relief uses the engine decoder, scoped binary files and a headless frame', async (t) => {
  const { call, dir } = await project(t)
  const original = 'examples/studio/worlds/04-stokksnes.json'
  const terrain = JSON.parse(readFileSync(root + original, 'utf8'))
  terrain.render.terrainCells = 96
  const input = JSON.stringify(terrain)
  const args = ['run', 'world', '--stdin', '--at', '1s', '--relief', '.']
  const grid = 'stokksnes.r16.gz'
  const absent = call(args, 1, input)
  assert.equal(absent.error.code, 'world.elevation')
  assert.ok(absent.error.cause)
  await writeFile(join(dir, grid), 'broken')
  assert.equal(call(args, 1, input).error.code, 'world.elevation')
  await copyFile(root + 'examples/studio/worlds/relief/' + grid, join(dir, grid))
  const found = call(args, 0, input).value
  assert.equal(found.name, 'Stokksnes')
  assert.ok(found.geometry.triangles > 0)
  assert.deepEqual(found.geometry.relief, ['./' + grid])
  assert.equal(found.frame.t, 1)
  assert.equal(call([...args.slice(0, -1), '..'], 1, input).error.cause.code, 'file.scope')
})
