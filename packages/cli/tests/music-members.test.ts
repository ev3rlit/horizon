import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import {
  compileSoundtrack,
  music,
  stem,
  soundtrack,
  removeStem,
  removeRoute,
} from '../../../src/engine/audio/index.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'
const port = 'packages/cli/examples/port.music.yaml'
const source = parse(readFileSync(root + port, 'utf8'))
const outputs = JSON.parse(
  readFileSync(root + 'packages/cli/examples/watch.soundtrack.json', 'utf8'),
).outputs
function forward(kind: string) {
  const run = processRun(['get', kind, '-f', port, '--pass-through', '--read-only'])
  assert.equal(run.status, 0, run.stderr)
  return run.stdout
}
test('export effective stems and routes from active source paths and rebuild an equivalent flat score', async (t) => {
  const stems = forward('music-stems')
  const routes = forward('music-routes')
  assert.deepEqual(JSON.parse(stems), [stem('ambient'), stem('battle'), stem('siren')])
  assert.deepEqual(JSON.parse(routes), [
    source.parts[0].parts[2],
    source.parts[3].route,
    source.parts[2],
  ])
  assert.deepEqual(cli(['export', 'music-stem', 'battle', '-f', port]).value, stem('battle'))
  assert.deepEqual(cli(['export', 'music-route', 'clear', '-f', port]).value, source.parts[3].route)
  const changed = cli(['resolve', 'music-route', 'clear', '-f', port]).value
  assert.deepEqual(changed.source, ['parts', 3, 'route'])
  const nested = cli(['resolve', 'music-stem', 'battle', '-f', port]).value
  assert.deepEqual(nested.source, ['parts', 0, 'parts', 1])
  const { dir, call } = await project(t)
  const base = call(['create', 'music', 'Flat', '--with', '-'], 0, stems).value
  await writeFile(join(dir, 'base.json'), JSON.stringify(base))
  const result = call(['compose', 'music', '-f', 'base.json', '--with', '-'], 0, routes).value
  const before = compileSoundtrack(soundtrack(source, outputs))
  const after = compileSoundtrack(soundtrack(result, outputs))
  assert.deepEqual(after.transitions, before.transitions)
  for (const at of [0, 1.2, 4.5, 1.5, 1, 0.1, 8]) assert.deepEqual(after.read(at), before.read(at))
})
test('completion lists only effective names and removed identifiers cannot be exported', async (t) => {
  const { call, dir, flags } = await project(t)
  const changed = music('Small', source, removeRoute('alarm'), removeStem('siren'))
  const file = 'pier.music.json'
  await writeFile(join(dir, file), JSON.stringify(changed))
  for (const [kind, id, expected] of [
    ['music-route', 'alarm', ['clear', 'engage']],
    ['music-stem', 'siren', ['ambient', 'battle']],
  ] as const) {
    const result = call(['export', kind, id, '-f', file], 1)
    assert.equal(result.error.code, kind.replace('-', '.') + '.missing')
    assert.deepEqual(result.error.path, ['resource', 'id'])
    const complete = processRun(['complete', ...flags, '--', 'export', kind, '-f', file, ''])
    assert.equal(complete.status, 0, complete.stderr)
    assert.deepEqual(complete.stdout.trim().split('\n').sort(), expected)
    const scope = kind.split('-')[1]
    const removal = processRun([
      'complete',
      ...flags,
      '--',
      'compose',
      'music',
      '-f',
      file,
      '--scope',
      scope,
      '--remove',
      '',
    ])
    assert.deepEqual(removal.stdout.trim().split('\n').sort(), expected)
  }
  assert.deepEqual(
    cli(['get', 'music-routes', '--stdin'], 0, JSON.stringify(music('One', stem('solo')))).value,
    [],
  )
})
