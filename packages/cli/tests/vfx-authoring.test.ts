import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileVfx,
  decal,
  dust,
  impactVfx,
  lightFlash,
  parallel,
  removeLayer,
  replaceLayer,
  shockwave,
  sparks,
  vfx,
} from '../../../src/engine/vfx/index.js'
import { parseArgv } from '../src/argv.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const examples = 'packages/cli/examples/'
const spray = examples + 'spray.vfx.yaml'
const hit = examples + 'deck.emission.json'
const start = ['create', 'vfx', 'Metal', '--base', 'impact']
const metal = vfx(
  'Metal',
  impactVfx(),
  removeLayer('dust'),
  removeLayer('flash'),
  replaceLayer(sparks('sparks', 6)),
)
const layer = ['create', 'vfx-layer', 'sparks', '--preset', 'sparks', '--count', '6']
test('assemble the documented metal impact from presets, removals and a replacement then replay a real hit', async (t) => {
  const { dir, call, flags } = await project(t)
  const first = call([...start, '--read-only']).value
  assert.deepEqual(first, vfx('Metal', impactVfx()))
  const body = call(['compose', 'vfx', '--stdin', '--remove', 'dust'], 0, stringify(first)).value
  const quiet = call(['compose', 'vfx', '--stdin', '--remove', 'flash'], 0, stringify(body)).value
  await writeFile(join(dir, 'quiet.json'), JSON.stringify(quiet))
  const part = processRun([...layer, '--pass-through'])
  assert.equal(part.status, 0, part.stderr)
  assert.deepEqual(JSON.parse(part.stdout), sparks('sparks', 6))
  const command = ['compose', 'vfx', '-f', 'quiet.json']
  const edited = call([...command, '--replace', '-'], 0, part.stdout).value
  assert.deepEqual(edited, metal)
  const data = JSON.stringify(edited)
  const frame = cli(['query', 'vfx', '--stdin', '--emission', hit, '--at', '100ms'], 0, data).value
  const launch = JSON.parse(await readFile(root + hit, 'utf8'))
  const run = unwrap(compileVfx(metal).spawn(launch))
  assert.deepEqual(frame, unwrap(run.read(0.1)))
  assert.deepEqual(
    frame.layers.map((item) => [item.id, item.points.length]),
    [
      ['sparks', 6],
      ['shockwave', 1],
      ['decal', 1],
    ],
  )
  assert.equal(
    processRun(['complete', ...flags, '--', ...command, '--remove', '']).stdout,
    'decal\nshockwave\nsparks\n',
  )
  assert.equal(await readFile(join(dir, 'quiet.json'), 'utf8'), JSON.stringify(quiet))
})
test('presets keep their engine defaults and compose reusable groups in authored order', () => {
  for (const [preset, make] of [
    ['flash', lightFlash],
    ['decal', decal],
    ['shockwave', shockwave],
    ['sparks', sparks],
    ['dust', dust],
  ] as const) {
    const command = ['create', 'vfx-layer', 'Extra', '--preset', preset]
    assert.deepEqual(cli(command).value, make('Extra'))
    if (preset === 'sparks' || preset === 'dust')
      assert.deepEqual(cli([...command, '--count', '4']).value, make('Extra', 4))
    else assert.equal(cli([...command, '--count', '2', '--emit-command'], 1).ok, false)
  }
  assert.deepEqual(cli(['create', 'vfx', 'Empty']).value, vfx('Empty'))
  const group = parallel(removeLayer('dust'), removeLayer('flash'))
  const change = vfx('Change', replaceLayer(sparks('sparks', 6)))
  const together = cli([...start, '--with', '-'], 0, stringify([group, change])).value
  assert.deepEqual(together, vfx('Metal', impactVfx(), group, change))
  assert.deepEqual(
    compileVfx(together).layers.map((x) => x.id),
    ['sparks', 'shockwave', 'decal'],
  )
  const attach = cli(['compose', 'vfx', '-f', spray, '--with', '-'], 0, JSON.stringify(decal())).value
  assert.deepEqual(attach.parts.at(-1), decal())
})
test('resolve forward references once and locate errors in the contributing input after edits', async (t) => {
  const { call, dir } = await project(t)
  const {
    parts: [ripple, water],
  } = parse(await readFile(root + spray, 'utf8'))
  const pending = vfx('Await', ripple)
  await writeFile(join(dir, 'pending.json'), JSON.stringify(pending))
  const solved = call(['compose', 'vfx', '-f', 'pending.json', '--with', '-'], 0, stringify(water)).value
  assert.deepEqual(solved, vfx('Await', ripple, water))
  const remove = cli(['compose', 'vfx', '-f', spray, '--remove', 'water'], 1)
  assert.equal(remove.error.code, 'vfx.dependency')
  assert.deepEqual(remove.locations[0].source, ['parts', 0, 'after', 0])
  assert.equal(remove.locations[0].file, spray)
  const bad = structuredClone(water)
  bad.motion.speed.unit = 'm'
  const invalid = cli(['compose', 'vfx', '-f', spray, '--replace', '-'], 1, stringify(bad))
  assert.deepEqual(invalid.error.path, ['parts', 2, 'layer', 'motion', 'speed', 'unit'])
  assert.deepEqual(invalid.locations[0].source, ['motion', 'speed', 'unit'])
  assert.equal(invalid.locations[0].file, '-')
  const repeated = cli([...start, '--with', '-'], 1, stringify([decal('scratch'), lightFlash()]))
  assert.equal(repeated.error.code, 'vfx.duplicate')
  assert.deepEqual(repeated.locations[0].source, [1, 'id'])
  const unknown = cli(['compose', 'vfx', '-f', spray, '--remove', 'lost'], 1)
  assert.equal(unknown.error.code, 'vfx.unknown')
  assert.equal(unknown.locations, undefined)
  const mixed = cli(['compose', 'vfx', '--stdin', '--with', '-'], 1)
  assert.equal(mixed.error.code, 'input.conflict')
  for (const options of [[], ['--replace', '-', '--remove', 'water'], ['--with', 'a', '--replace', 'b']])
    assert.equal(cli(['compose', 'vfx', '-f', spray, ...options, '--emit-command'], 1).ok, false)
})
test('a preset needs no filesystem capability, appending declarations requires one before any read', async () => {
  const registry = createRegistry()
  const host = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail(),
    stdin: async () => assert.fail(),
  }
  for (const argv of [start, layer]) {
    const ok = await execute(parseArgv(argv, registry, 'effect').command, host, registry)
    if (!ok.ok) assert.fail(ok.error.code)
    assert.deepEqual(ok.value, cli(argv).value)
  }
  const locked = await execute(
    parseArgv([...start, '--with', '-'], registry, 'effect').command,
    host,
    registry,
  )
  if (locked.ok) assert.fail()
  assert.equal(locked.error.code, 'permission.denied')
})
