import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  blendAt,
  blendTree,
  blendTreeResult,
  compileBlendTree,
  compileBlendTreeResult,
} from '../../../src/engine/animation/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, root, processRun } from './process.js'
import { project } from './sessions.js'

const file = 'packages/cli/examples/gait.blendTree.yaml'
const plan = compileBlendTree(parse(readFileSync(root + file, 'utf8')))
const [idle, walk, run] = plan.ir.stops
const json = (d: unknown) => JSON.stringify(d)
const yaml = (d: unknown) => stringify(d, { aliasDuplicateObjects: false })
const make = ['create', 'blend-tree', '--unit', 'm/s', '--stdin']
const append = ['compose', 'blend-tree', '-f', 'base.json', '--with', '-']
test('export and reconstruct all stops, retaining a converted axis, channel order and the exact original tracks', async (t) => {
  const { call, dir } = await project(t)
  const first = cli(['export', 'blend-stop', '0', '-f', file]).value
  assert.deepEqual(first, idle)
  const get = ['export', 'blend-stop', '1', '-f', file, '--emit']
  const middle = processRun([...get, 'clip', '--pass-through'])
  assert.equal(middle.status, 0, middle.stderr)
  const speed = cli([...get, 'measure']).value
  assert.deepEqual(speed, walk.at)
  await writeFile(join(dir, 'walk.yaml'), yaml(speed))
  const calculated = call(
    ['create', 'blend-stop', '--stdin', '--measure', 'walk.yaml'],
    0,
    middle.stdout,
  ).value
  assert.deepEqual(calculated, walk)
  await writeFile(join(dir, 'idle.json'), json(first))
  const tree = call(
    ['create', 'blend-tree', '-f', 'idle.json', '--unit', 'm/s', '--with', '-'],
    0,
    json(calculated),
  ).value
  assert.deepEqual(tree, unwrap(blendTreeResult(plan.ir.unit, idle, walk)))
  const base = join(dir, 'base.json')
  await writeFile(base, json(tree))
  const report = call(append, 0, yaml([run])).value
  assert.deepEqual(report, plan.ir)
  assert.deepEqual(report, call(make, 0, json(plan.ir.stops)).value)
  assert.equal(await readFile(base, 'utf8'), json(tree))
  const missing = cli(['export', 'blend-stop', '3', '-f', file], 1)
  assert.equal(missing.error.code, 'blend-stop.missing')
  assert.deepEqual(missing.error.context, { id: '3', count: 3 })
})

test('report merged stop indices and original list offsets for order, dimension and channel errors', async (t) => {
  const { call, dir } = await project(t)
  const first = blendTree(plan.ir.unit, idle, walk)
  await writeFile(join(dir, 'base.json'), json(first))
  const absent = { ...run, clip: { ...run.clip, channels: run.clip.channels.slice(0, 1) } }
  const wrong = blendAt(quantity('km/h', 40), run.clip)
  for (const [list, index, relative] of [
    [[run, walk], 3, [1, 'at']],
    [[wrong], 2, [0, 'at']],
    [[absent], 2, [0, 'clip', 'channels']],
  ] as const) {
    const expected = compileBlendTreeResult({ ...first, stops: [...first.stops, ...list] })
    assert.ok(!expected.ok)
    const issue = call(append, 1, yaml(list))
    assert.deepEqual(issue.error, expected.error)
    assert.equal(issue.error.path[1], index)
    assert.deepEqual(issue.locations[0].source, relative)
    assert.equal(issue.locations[0].file, '-')
  }
  const bad = call(make, 1, yaml([idle, walk, walk]))
  assert.deepEqual(bad.locations[0].source, [2, 'at'])
  assert.equal(call(make, 1, json(idle)).error.code, 'schema.invalid')
  assert.equal(call([...make, '--with', '-'], 1).error.code, 'input.conflict')
  const invalidTime = cli(
    ['create', 'blend-stop', '-f', 'packages/cli/examples/stride.clip.yaml', '--measure', '-'],
    1,
    json({ kind: 'per', left: quantity('m', 1), right: quantity('s', 0) }),
  )
  assert.equal(invalidTime.error.code, 'math.divideByZero')
  assert.equal(invalidTime.locations[0].file, '-')
})
test('128 driver stops can be assembled and read, and overflow never opens the same source twice', async () => {
  const registry = createRegistry()
  const part = Array.from({ length: 128 }, (_, i) => blendAt(quantity('m/s', i), idle.clip))
  let reads = 0
  const host = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async () => {
      reads++
      return json(part)
    },
  }
  const args = ['create', 'blend-tree', '--unit', 'm/s', '-f', 'limits.json']
  const request = (argv: string[]) => parseArgv(argv, registry, 'limits').command
  const allowed = await execute(request(args), host, registry)
  assert.ok(allowed.ok)
  assert.deepEqual(allowed.value, blendTree('m/s', part[0], part.slice(1)))
  const tooMany = await execute(request([...args, '--with', 'limits.json']), host, registry)
  assert.ok(!tooMany.ok)
  assert.equal(tooMany.error.code, 'schema.invalid')
  assert.equal(tooMany.locations?.[0].file, 'limits.json')
  assert.equal(reads, 2)
})
