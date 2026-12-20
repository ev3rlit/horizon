import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { seconds } from '../../../src/engine/composition/index.js'
import {
  burstAt,
  compileVfxSequence,
  emission,
  space,
  sparks,
  vfx,
  vfxSequence,
} from '../../../src/engine/vfx/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const example = examples + 'ricochet.vfx-sequence.json'
const spray = examples + 'spray.vfx.yaml'
const args = ['vfx-sequence', '-f', example]
const {
  effect,
  bursts: [one, two],
} = JSON.parse(readFileSync(root + example, 'utf8'))
const three = burstAt(seconds(0.48), emission(space('Wall', 'm'), [2, 2, 6], [0, 0, -1], 52))
const base = vfxSequence(effect, one, two)
const later = JSON.stringify(three)
test('split a recording into its effect and inputs and reconstruct it without changing either seed', async (t) => {
  const { dir, call } = await project(t)
  const selected = cli(['export', 'burst', '0', '-f', example, '--emit', 'input']).value
  assert.deepEqual(selected, one.input)
  const first = cli(['create', 'burst', '--stdin', '--at', '250ms'], 0, stringify(selected)).value
  assert.deepEqual(first, one)
  const next = cli(['export', 'burst', '1', '-f', example]).value
  assert.deepEqual(next, two)
  const source = processRun(['compile', ...args, '--emit', 'effect', '--pass-through'])
  assert.equal(source.status, 0, source.stderr)
  assert.deepEqual(JSON.parse(source.stdout), effect)
  await writeFile(join(dir, 'brass.json'), source.stdout)
  const create = ['create', 'vfx-sequence', '-f', 'brass.json']
  const fresh = call(create).value
  assert.deepEqual(fresh, vfxSequence(effect))
  const started = call([...create, '--with', '-'], 0, stringify(first)).value
  assert.deepEqual(started, vfxSequence(effect, one))
  await writeFile(join(dir, 'first.json'), JSON.stringify(started))
  assert.deepEqual(
    call(['compose', 'vfx-sequence', '-f', 'first.json', '--with', '-'], 0, stringify(next)).value,
    base,
  )
  const all = cli(['get', 'bursts', '-f', example]).value
  assert.deepEqual(call([...create, '--with', '-'], 0, JSON.stringify(all)).value, base)
  assert.equal(processRun(['complete', '--', 'export', 'burst', '-f', example, '']).stdout, '0\n1\n')
  assert.equal(cli(['export', 'burst', '2', '-f', example], 1).error.code, 'burst.missing')
  assert.equal(cli(['export', 'burst', '01', '-f', example], 1).ok, false)
})
test('branch through simultaneous bursts, replace the future and recompute peak slots without changing the source', async (t) => {
  const { dir, call } = await project(t)
  const exact = burstAt(one.at, two.input)
  const tape = vfxSequence(effect, one, exact, two)
  const saved = JSON.stringify(tape)
  const path = join(dir, 'tape.json')
  await writeFile(path, saved)
  const branch = ['branch', 'vfx-sequence', '-f', 'tape.json', '--read-only']
  const plan = compileVfxSequence(tape)
  const cut = call([...branch, '--at', '250ms']).value
  assert.deepEqual(cut, vfxSequence(effect, one, exact))
  assert.deepEqual(cut, unwrap(plan.branch(0.25)).ir)
  assert.deepEqual(call([...branch, '--at', '249999us']).value, vfxSequence(effect))
  const changed = call(
    [...branch, '--at', '250ms', '--with', '-'],
    0,
    JSON.stringify([exact, three]),
  ).value
  assert.deepEqual(changed, unwrap(plan.branch(0.25, [exact, three])).ir)
  assert.deepEqual(call([...branch, '--at', '1s']).value, tape)
  const replay = call(
    ['query', 'vfx-sequence', '--stdin', '--at', '500ms'],
    0,
    JSON.stringify(changed),
  ).value
  assert.deepEqual(replay, unwrap(unwrap(plan.branch(0.25, exact, three)).read(0.5)))
  assert.equal(compileVfxSequence(cut).peak, 24)
  assert.equal(plan.peak, 36)
  assert.equal(await readFile(path, 'utf8'), saved)
})
test('replacement effects and ordered additions keep the right source for each error', () => {
  const fresh = parse(readFileSync(root + spray, 'utf8'))
  const updated = cli(['compose', ...args, '--effect', spray, '--with', '-'], 0, later).value
  assert.deepEqual(updated, vfxSequence(fresh, one, two, three))
  assert.deepEqual(cli(['compose', ...args, '--effect', spray]).value, vfxSequence(fresh, one, two))
  const past = cli(['branch', ...args, '--at', '350ms', '--with', '-'], 1, JSON.stringify(one))
  assert.equal(past.error.code, 'vfx.past')
  assert.deepEqual(past.error.path, ['bursts', 1, 'at'])
  assert.deepEqual(past.locations[0].source, ['at'])
  assert.equal(past.locations[0].file, '-')
  const out = cli(['branch', ...args, '--at', '300ms', '--with', '-'], 1, JSON.stringify([three, two]))
  assert.equal(out.error.code, 'vfx.order')
  assert.deepEqual(out.locations[0].source, [1, 'at'])
  const badNormal = { ...three, input: { ...three.input, normal: [0, 0, 0] } }
  const zero = cli(['compose', ...args, '--with', '-'], 1, stringify(badNormal))
  assert.equal(zero.error.code, 'vfx.normal')
  assert.deepEqual(zero.locations[0].source, ['input', 'normal'])
  const raw = cli(['create', 'burst', '--stdin', '--at', '0'], 1, stringify(badNormal.input))
  assert.deepEqual(raw.locations[0].source, ['normal'])
  const invalid = cli(['create', 'burst', '--stdin', '--at', '0.0000001'], 1, stringify(three.input))
  assert.equal(invalid.error.code, 'vfx.precision')
  assert.equal(invalid.locations, undefined)
  const huge = vfx('Large', sparks('hot', 8193))
  const crowd = cli(['compose', ...args, '--effect', '-'], 1, JSON.stringify(huge))
  assert.equal(crowd.error.code, 'vfx.overlap')
  assert.equal(crowd.locations[0].file, example)
  assert.deepEqual(crowd.locations[0].source, ['bursts', 1, 'at'])
  const cyclic = vfx('Loop', { ...sparks('self'), after: ['self'] })
  const broken = cli(['compose', ...args, '--effect', '-'], 1, stringify(cyclic))
  assert.equal(broken.error.code, 'vfx.cycle')
  assert.equal(broken.locations[0].file, '-')
  assert.deepEqual(broken.locations[0].source, broken.error.path.slice(1))
  const beyond = cli(['branch', ...args, '--at', '24h1s'], 1)
  assert.equal(beyond.error.code, 'vfx.time')
  assert.equal(beyond.locations, undefined)
})
test('invalid combinations are rejected before dispatch and a bad primary source never reads appended inputs', async () => {
  for (const argv of [
    ['branch', ...args],
    ['compose', ...args],
    ['create', 'burst', '-f', 'unknown.json'],
  ])
    assert.equal(cli([...argv, '--emit-command'], 1).ok, false)
  for (const cmd of ['create', 'branch', 'compose']) {
    const argv = [
      cmd,
      'vfx-sequence',
      '--stdin',
      '--with',
      '-',
      ...(cmd === 'branch' ? ['--at', '1s'] : []),
    ]
    assert.equal(cli(argv, 1).error.code, 'input.conflict')
  }
  const files: string[] = []
  const registry = createRegistry()
  const env = {
    project: '.',
    permissions: ['read', 'filesystem'] as const,
    read: async (path: string) => {
      files.push(path)
      return '{}'
    },
  }
  const request = parseArgv(['compose', ...args, '--with', 'more.json'], registry, 'early').command
  assert.equal((await execute(request, env, registry)).ok, false)
  assert.deepEqual(files, [example])
})
