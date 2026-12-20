import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compileGame,
  emit,
  entity,
  every,
  game,
  seconds,
  when,
  type Output,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root, scout } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const gameFile = examples + 'watch.game.json'
const replay = examples + 'watch.replay.json'
const args = ['-f', gameFile, '--replay', replay]
const load = (name: string) => JSON.parse(readFileSync(root + name, 'utf8'))
const take = load(examples + 'watch.soundtrack.json')
const plan = compileGame(load(gameFile))
const inputs = load(replay)
const outputs = ['get', 'outputs']

test('pipe the real replay through the committed output observer and reconstruct the Watch recording', async (t) => {
  const log: Output[] = []
  const run = plan.prepare({ inputs, onEmit: (report) => log.push(report) })
  t.after(() => run.dispose())
  run.advanceTo(1)
  const snapshot = JSON.stringify(run.snapshot())
  assert.deepEqual(cli([...outputs, ...args, '--tick', '1000000']).value, log)
  const cursor = log.length
  run.advanceTo(1.5)
  assert.deepEqual(log, take.outputs)
  assert.deepEqual(cli([...outputs, 'Watch', ...args]).value, log)
  assert.deepEqual(cli([...outputs, '--stdin', '--at', '1.5s'], 0, snapshot).value, log.slice(cursor))
  const pipe = processRun([...outputs, ...args, '--pass-through'])
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.equal(pipe.stderr, '')
  assert.deepEqual(JSON.parse(pipe.stdout), log)
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'watch.music.json'), JSON.stringify(take.music))
  assert.deepEqual(
    call(['create', 'soundtrack', '-f', 'watch.music.json', '--with', '-'], 0, pipe.stdout).value,
    take,
  )
})
test('keep same-tick reports in delivery order and filter the composed game by entity', () => {
  const simultaneous = inputs.map((row: object) => ({ ...row, at: 1 }))
  const read = [...outputs, '-f', gameFile, '--replay', '-']
  assert.deepEqual(
    cli(read, 0, JSON.stringify(simultaneous)).value,
    take.outputs.map((row: Output) => ({ ...row, time: 1 })),
  )
  assert.deepEqual(cli([...outputs, ...scout.slice(2)]).value, cli(scout).value.outputs)
  const pair = JSON.stringify(
    game(
      entity('Dock', when(every(seconds(1)), emit('arrived'))),
      entity('Pier', when(every(seconds(1)), emit('departed'))),
    ),
  )
  const interval = ['--stdin', '--at', '2s']
  const all: Output[] = cli([...outputs, ...interval], 0, pair).value
  assert.equal(all.length, 4)
  assert.deepEqual(
    cli([...outputs, 'Pier', ...interval], 0, pair).value,
    all.filter((o) => o.entity === 'Pier'),
  )
  assert.equal(cli([...outputs, 'Missing', ...args], 1).error.code, 'entity.missing')
  assert.equal(cli([...outputs, ...args, '--at', '1s', '--tick', '1'], 1).ok, false)
})
test('aborted atomic emissions never enter the observed history or the data pipe', () => {
  const bad = JSON.stringify([inputs[0], { ...inputs[1], event: 'mistake' }])
  const request = [...outputs, '-f', gameFile, '--replay', '-']
  const failed = cli(request, 1, bad)
  assert.equal(failed.error.code, 'watch.empty')
  assert.deepEqual(failed.observed.outputs, [take.outputs[0]])
  assert.equal(failed.locations[0].file, gameFile)
  const pipe = processRun([...request, '--pass-through'], bad)
  assert.equal(pipe.status, 1)
  assert.match(pipe.stderr, /watch.empty/)
  assert.equal(pipe.stdout, '')
})
test('require execution permission before opening a file and reject truncated reports even when selected by id', async () => {
  const registry = createRegistry()
  const declaration = game(entity('Bell', when(every(seconds(1)), emit('alarm'))), entity('Pier'))
  let reads = 0
  const env = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'] as const,
    read: async () => {
      reads++
      return JSON.stringify(declaration)
    },
  }
  const request = (at: string, id: string) =>
    parseArgv([...outputs, id, '-f', 'bell.json', '--at', at], registry, 'bell').command
  const full = request('4096s', 'Bell')
  const denied = await execute(full, { ...env, permissions: ['read', 'filesystem'] }, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(reads, 0)
  const page = await execute(full, env, registry)
  assert.ok(page.ok && Array.isArray(page.value))
  assert.equal(page.value.length, 4096)
  const lost = await execute(request('4097s', 'Bell'), env, registry)
  assert.ok(!lost.ok)
  assert.equal(lost.error.code, 'output.incomplete')
  assert.equal((lost.observed as { omitted: number }).omitted, 1)
  const other = await execute(request('4097s', 'Pier'), env, registry)
  assert.ok(other.ok)
  assert.deepEqual(other.value, [])
})
