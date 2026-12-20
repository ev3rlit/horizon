import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  channel,
  clip,
  clipResult,
  compileClip,
  inspectClip,
} from '../../../src/engine/animation/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, root, processRun } from './process.js'

const file = 'packages/cli/examples/stride.clip.yaml'
const json = (data: unknown) => JSON.stringify(data)
const text = (data: unknown) => stringify(data, { aliasDuplicateObjects: false })
const load = async () => compileClip(parse(await readFile(root + file, 'utf8')))
const create = ['create', 'clip', '--stdin']
test('channels extracted from a clip compose again in order, individually or as a list', async (t) => {
  const { dir, call } = await project(t)
  const plan = await load()
  const [foot, pitch] = plan.ir.channels
  const one = cli(['export', 'channel', 'clearance', '-f', file]).value
  assert.deepEqual(one, foot)
  const angle = processRun([
    'export',
    'channel',
    'pitch',
    '-f',
    file,
    '--emit',
    'track',
    '--pass-through',
  ])
  assert.equal(angle.status, 0, angle.stderr)
  assert.deepEqual(JSON.parse(angle.stdout), pitch.track)
  const newChannel = call(['create', 'channel', 'pitch', '--stdin'], 0, angle.stdout).value
  assert.deepEqual(newChannel, pitch)
  const step = call(create, 0, json(one)).value
  await writeFile(join(dir, 'step.yaml'), text(step))
  const append = ['compose', 'clip', '-f', 'step.yaml', '--with', '-']
  const combined = call(append, 0, text(newChannel)).value
  assert.deepEqual(combined, unwrap(clipResult(clip(foot), pitch)))
  assert.deepEqual(combined, plan.ir)
  assert.deepEqual(call(create, 0, text([step, pitch])).value, combined)
  assert.deepEqual(call([...create, '--with', 'step.yaml'], 0, json([pitch])).value, clip(pitch, foot))
  assert.deepEqual(
    call(['get', 'channels', '--stdin'], 0, json(combined)).value,
    inspectClip(plan).channels,
  )
  assert.equal(await readFile(join(dir, 'step.yaml'), 'utf8'), text(step))
})

test('a nested channel error points back to the file, list index, clip and key that contributed it', async (t) => {
  const { dir, call } = await project(t)
  const [foot, pitch] = (await load()).ir.channels
  const reach = channel('reach', foot.track)
  const base = text(clip(foot))
  await writeFile(join(dir, 'step.yaml'), base)
  const append = ['compose', 'clip', '-f', 'step.yaml', '--with', 'more.yaml']
  const more = join(dir, 'more.yaml')
  const duplicate = text([reach, clip(pitch, foot)])
  await writeFile(more, duplicate)
  const issue = call(append, 1)
  assert.equal(issue.error.code, 'animation.duplicate')
  assert.deepEqual(issue.error.context, { first: 0, id: 'clearance' })
  assert.deepEqual(issue.error.path, ['channels', 3, 'id'])
  const origin = issue.locations[0]
  assert.equal(origin.file, 'more.yaml')
  assert.deepEqual(origin.source, [1, 'channels', 1, 'id'])
  assert.equal(duplicate.slice(origin.start.offset, origin.end.offset), 'clearance')
  const broken = text([reach, clip(pitch)]).replace('at: 0.5', 'at: 0')
  await writeFile(more, broken)
  const wrong = call(append, 1)
  assert.equal(wrong.error.code, 'animation.order')
  assert.deepEqual(wrong.error.path, ['channels', 2, 'track', 'keys', 1, 'at'])
  assert.deepEqual(wrong.locations[0].source, [1, 'channels', 0, 'track', 'keys', 1, 'at'])
  assert.equal(broken.slice(wrong.locations[0].start.offset, wrong.locations[0].end.offset), '0')
  assert.equal(await readFile(more, 'utf8'), broken)
  assert.equal(await readFile(join(dir, 'step.yaml'), 'utf8'), base)
})

test('the aggregate channel limit and source ownership are enforced across both sides', async () => {
  const [foot] = (await load()).ir.channels
  const many = Array.from({ length: 128 }, (_, i) => channel('step' + i, foot.track))
  const limit = cli(create, 0, json(many)).value
  assert.equal(limit.channels.length, 128)
  const overflow = cli(['compose', 'clip', '-f', file, '--with', '-'], 1, json(many))
  assert.equal(overflow.locations[0].file, '-')
  assert.deepEqual(overflow.locations[0].source, [126])
  assert.equal(cli(['compose', 'clip', '--stdin', '--with', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli(['export', 'channel', 'forearm', '-f', file], 1).error.code, 'channel.missing')
  const registry = createRegistry()
  let reads = 0
  const command = parseArgv(['compose', 'clip', '-f', file, '--with', file], registry, 'stride').command
  const read = async () => {
    reads++
    return text(clip(foot))
  }
  const denied = await execute(command, { project: '.', permissions: ['read'], read }, registry)
  assert.equal(denied.ok, false)
  assert.equal(reads, 0)
  const result = await execute(
    command,
    { project: '.', permissions: ['read', 'filesystem'], read },
    registry,
  )
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'animation.duplicate')
  assert.equal(reads, 1)
})

test('channel completion observes only an explicit clip file, never stdin', () => {
  const suggest = (...args: string[]) => {
    const result = processRun(['complete', '--', ...args])
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim().split('\n').filter(Boolean)
  }
  assert.deepEqual(suggest('export', 'channel', '-f', file, ''), ['clearance', 'pitch'])
  assert.deepEqual(suggest('query', 'clip', '-f', file, '--channel', 'p'), ['pitch'])
  assert.deepEqual(suggest('query', 'clip', '--stdin', '--channel', ''), [])
  assert.deepEqual(suggest('create', 'channel', '-f', file, ''), [])
})
