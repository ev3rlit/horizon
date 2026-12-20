import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  music,
  stem,
  onOutput,
  crossfade,
  removeStem,
  removeRoute,
  replaceRoute,
  compileMusic,
  maxStems,
} from '../../../src/engine/audio/index.js'
import { seconds } from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
const port = parse(readFileSync(root + 'packages/cli/examples/port.music.yaml', 'utf8'))
const route = (id: string, target: string, duration: string) => [
  'create',
  'music-route',
  id,
  '--target',
  target,
  '--duration',
  duration,
]
const begin = ['create', 'music', 'Combat', '--with', '-']
const compose = ['compose', 'music', '--stdin']
const siren = stem('siren')
const alarm = onOutput('alarm', crossfade('siren', seconds(1)))
function forward(args: string[], stdin?: string) {
  const result = processRun([...args, '--pass-through', '--read-only'], stdin)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout
}
test('assemble Combat, nest its declarations and replace the return fade to recreate the Port score', async (t) => {
  const { dir, call } = await project(t)
  const sources = ['ambient', 'battle'].map((id) => JSON.parse(forward(['create', 'music-stem', id])))
  const engage = JSON.parse(forward([...route('engage', 'battle', '2000ms'), '--entity', 'Watch']))
  const clear = JSON.parse(forward(route('clear', 'ambient', '5')))
  const combat = forward(begin, stringify([...sources, engage, clear]))
  assert.deepEqual(JSON.parse(combat), port.parts[0])
  const nested = forward(['create', 'music', 'Port', '--with', '-'], combat)
  await writeFile(join(dir, 'night.music.json'), nested)
  await writeFile(join(dir, 'alarm.yaml'), stringify([siren, alarm]))
  const added = call(['compose', 'music', '-f', 'night.music.json', '--with', 'alarm.yaml']).value
  const next = forward(route('clear', 'ambient', '3s'))
  await writeFile(join(dir, 'harbor.json'), JSON.stringify(added))
  const replaced = call(['compose', 'music', '-f', 'harbor.json', '--replace', '-'], 0, next).value
  assert.deepEqual(replaced, port)
  assert.deepEqual(compileMusic(replaced), compileMusic(port))
  assert.equal(await readFile(join(dir, 'night.music.json'), 'utf8'), nested)
})
test('remove homonyms by scope, keep explicit edits and preserve the source of surviving references', () => {
  const source = music('Quay', stem('base'), siren, onOutput('siren', crossfade('siren', seconds(0))))
  const raw = stringify(source)
  const remove = [...compose, '--remove', 'siren']
  const denied = cli([...remove, '--scope', 'stem'], 1, raw)
  assert.equal(denied.error.code, 'music.target')
  assert.deepEqual(denied.locations[0].source, ['parts', 2, 'fade', 'target'])
  const drop = cli([...remove, '--scope', 'route'], 0, raw).value
  assert.deepEqual(drop, music('Quay', source.parts, removeRoute('siren')))
  assert.deepEqual(
    cli([...remove, '--scope', 'stem'], 0, JSON.stringify(drop)).value,
    music('Quay', drop.parts, removeStem('siren')),
  )
  const missing = cli([...remove, '--scope', 'route'], 1, JSON.stringify(drop))
  assert.equal(missing.error.code, 'music.unknown')
  assert.equal(missing.locations?.length ?? 0, 0)
  for (const options of [
    ['--remove', 'siren'],
    ['--scope', 'route', '--replace', 'change.json'],
    ['--scope', 'stem', '--remove', 'siren', '--with', 'extra.json'],
  ]) {
    assert.match(cli([...compose, ...options], 1, raw).error.code, /^input\.(required|conflict)$/)
  }
})
test('resolve a forward reference after assembly and point bad targets and duplicate members to their operands', async (t) => {
  const { call, dir } = await project(t)
  const raw = stringify(music('Dock', alarm))
  await writeFile(join(dir, 'dock.yaml'), raw)
  const edit = ['compose', 'music', '-f', 'dock.yaml']
  assert.deepEqual(
    call([...edit, '--with', '-'], 0, stringify(siren)).value,
    music('Dock', alarm, siren),
  )
  const replacement = onOutput('alarm', crossfade('fog', seconds(1)))
  const base = music('Dock', siren, alarm)
  await writeFile(join(dir, 'dock.yaml'), stringify(base))
  const replace = call([...edit, '--replace', '-'], 1, JSON.stringify(replacement))
  assert.equal(replace.error.code, 'music.target')
  assert.deepEqual(replace.locations[0].source, ['fade', 'target'])
  assert.equal(replace.locations[0].file, '-')
  const duplicate = call([...edit, '--with', '-'], 1, stringify([stem('boat'), alarm]))
  assert.equal(duplicate.error.code, 'music.duplicate')
  assert.deepEqual(duplicate.locations[0].source, [1, 'id'])
  assert.equal(duplicate.locations[0].file, '-')
  assert.deepEqual(
    call([...edit, '--with', '-'], 0, JSON.stringify([stem('fog'), replaceRoute(replacement)])).value,
    music('Dock', base.parts, stem('fog'), replaceRoute(replacement)),
  )
  const tooMany = Array.from({ length: maxStems + 1 }, (_, i) => stem('s' + i))
  const invalid = cli(begin, 1, JSON.stringify(tooMany))
  assert.equal(invalid.error.code, 'music.capacity')
  assert.deepEqual(invalid.locations[0].source, [maxStems])
})
test('use the core exact fade clock and keep pure builders separate from file permissions', async () => {
  for (const value of ['-1s', '1km', '10ns']) {
    const fail = cli(route('alarm', 'siren', value), 1)
    assert.equal(fail.error.code, 'time.invalid')
    assert.deepEqual(fail.error.path, ['arguments', 'duration'])
  }
  const inexact = cli(route('alarm', 'siren', '0.0000005'), 1)
  assert.equal(inexact.error.code, 'music.precision')
  assert.deepEqual(inexact.error.path, ['arguments', 'duration'])
  const registry = createRegistry()
  let reads = 0
  const env = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => {
      reads++
      return ''
    },
  }
  const run = (args: string[]) => execute(parseArgv(args, registry, 'build').command, env, registry)
  const built = await run(route('alarm', 'siren', '1s'))
  assert.ok(built.ok)
  assert.deepEqual(built.value, alarm)
  const denied = await run(['create', 'music', 'Dock', '--with', 'stems.json'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(reads, 0)
})
