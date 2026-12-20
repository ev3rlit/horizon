import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { stringify } from 'yaml'
import { z } from 'zod'
import {
  hold,
  keyframe,
  loop,
  pingPong,
  smoothStep,
  track,
  trackSchema,
} from '../../../src/engine/animation/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { quantity, convert } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun } from './process.js'

const m = (value: number) => quantity('m', value)
const start = keyframe(seconds(0), m(0), smoothStep())
const top = keyframe(seconds(1), convert(quantity('cm', 400), 'm'))
const back = keyframe(seconds(2), m(0), hold())
const begin = track('m', start, top)
const lift = pingPong(begin)
const json = (data: unknown) => JSON.stringify(data)
const text = (data: unknown) => stringify(data, { aliasDuplicateObjects: false })
const create = ['create', 'track', '--unit', 'm', '--stdin']
const previous = ['compose', 'track', '-f', 'lift.yaml']
const first = ['create', 'keyframe', '--at', '0s', '--ease', 'smoothStep', '--stdin']

test('author, append, change playback and extract a reusable key without evaluating away its conversion', async (t) => {
  const { dir, call } = await project(t)
  const key = call(first, 0, json(start.value)).value
  assert.deepEqual(key, start)
  const second = call(['create', 'keyframe', '--at', '1000ms', '--stdin'], 0, text(top.value)).value
  assert.deepEqual(second, top)
  await writeFile(join(dir, 'top.json'), json(second))
  const created = call([...create, '--with', 'top.json', '--mode', 'pingPong'], 0, text(key)).value
  assert.deepEqual(created, lift)
  assert.deepEqual(call(create, 0, json(begin.keys)).value, begin)
  await writeFile(join(dir, 'lift.yaml'), text(created))
  assert.deepEqual(call(['export', 'keyframe', '1', '-f', 'lift.yaml']).value, top)
  assert.deepEqual(call([...previous, '--mode', 'loop']).value, loop(begin))
  const made = call([...previous, '--with', '-', '--mode', 'loop'], 0, json(back)).value
  assert.deepEqual(made, loop(track(lift, back)))
  const after = keyframe(seconds(3), m(1))
  assert.deepEqual(
    call([...previous, '--with', '-'], 0, text([back, after])).value,
    track(lift, back, after),
  )
  assert.equal(await readFile(join(dir, 'lift.yaml'), 'utf8'), text(created))
  assert.equal(call(['export', 'keyframe', '2', '-f', 'lift.yaml'], 1).error.code, 'keyframe.missing')
  assert.deepEqual(
    cli(['get', 'schema', 'keyframe']).value,
    z.toJSONSchema(trackSchema.shape.keys.element, { io: 'input' }),
  )
  const raw = processRun(['export', 'keyframe', '1', '--stdin', '--pass-through'], text(lift))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), top)
})
test('invalid keys keep their final track index and the original operand index or single-key location', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'lift.yaml'), text(lift))
  const late = { ...back, at: 1 }
  for (const [args, input, code, index, source] of [
    [[...previous, '--with', '-'], late, 'animation.order', 2, ['at']],
    [
      [...previous, '--with', '-'],
      [back, { ...back, at: 2.5, value: quantity('s', 1) }],
      'unit.mismatch',
      3,
      [1, 'value'],
    ],
    [create, [{ ...start, at: 0.1 }, top], 'animation.origin', 0, [0, 'at']],
    [
      ['create', 'track', '--unit', 'm', '-f', 'top.json', '--with', '-'],
      { ...top, at: 1e-7 },
      'animation.precision',
      1,
      ['at'],
    ],
  ] as const) {
    await writeFile(join(dir, 'top.json'), json(start))
    const rejected = call([...args], 1, text(input))
    assert.equal(rejected.error.code, code, json(rejected))
    assert.deepEqual(rejected.error.path, ['keys', index, source.at(-1)])
    assert.deepEqual(rejected.locations[0].source, source)
    assert.equal(rejected.locations[0].file, '-')
  }
  assert.equal(call(create, 1, text(start)).error.code, 'schema.invalid')
  assert.equal(call([...create, '--with', '-'], 1).error.code, 'input.conflict')
  assert.equal(call([...previous, '--emit-command'], 1).error.code, 'input.required')
  const failed = call(first, 1, json({ kind: 'per', left: m(1), right: quantity('s', 0) }))
  assert.equal(failed.error.code, 'math.divideByZero')
})
test('the service enforces a 4096-key limit, caches repeated documents and never reads files without permission', async () => {
  const registry = createRegistry()
  const parse = (argv: string[]) => parseArgv(argv, registry, 'make').command
  const args = ['create', 'track', '--unit', 'm', '-f', 'keys.json']
  const keys = Array.from({ length: 4096 }, (_, i) => keyframe(seconds(i), m(i)))
  let reads = 0
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async () => {
      reads++
      return json(keys)
    },
  }
  const denied = await execute(parse(args), { ...env, permissions: ['read'] }, registry)
  assert.equal(denied.ok, false)
  assert.equal(reads, 0)
  const full = await execute(parse(args), env, registry)
  assert.ok(full.ok)
  assert.deepEqual(full.value, track('m', keys))
  const bad = await execute(parse([...args, '--with', 'keys.json']), env, registry)
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'schema.invalid')
  assert.equal(reads, 2)
})
