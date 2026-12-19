import assert from 'node:assert/strict'
import { cp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { compileStreaming } from '../../../src/engine/streaming/index.js'
import { memoryStore, readSave } from '../../../src/engine/persistence/index.js'
import { ok } from '../../../src/engine/result.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const base = [
  'replay',
  'streaming',
  '--project',
  'packages/cli',
  '-f',
  'examples/coast.streaming.yaml',
  '--assets',
  'examples/coast.assets.yaml',
]
const start = [...base, '--seed', '7', '--actions', 'examples/coast.depart.yaml']
const resume = [...base, '--actions', 'examples/coast.return.yaml', '--saves', '-']
const raw = (args: string[], body?: string) => {
  const response = processRun([...args, '--pass-through'], body)
  assert.equal(response.status, 0, response.stdout || response.stderr)
  assert.equal(response.stderr, '')
  return response.stdout
}
const sample = async (name: string) =>
  parse(await readFile(join(root, 'packages/cli/examples', name), 'utf8'))

test('a new CLI process resumes the exact public store records and preserves dormant games on export', async () => {
  const first = raw(start)
  const saved: ReturnType<typeof readSave>[] = JSON.parse(first).map(readSave)
  assert.deepEqual(
    saved.map((s) => [s.id, s.slot, s.revision, s.snapshot.tick]),
    [
      ['stream.Coast', 'west', 1, 750000],
      ['stream.Coast', 'east', 1, 20000000],
    ],
  )
  const store = memoryStore()
  const harbor = await sample('harbor.game.yaml')
  const plan = compileStreaming(await sample('coast.streaming.yaml'))
  const world = plan.open(store, { seed: 7, load: () => ok(harbor) })
  try {
    assert.ok((await world.focus(-1, 2)).ok)
    const west = world.get('west')
    assert.ok(west.ok)
    assert.ok(west.value.send('call', undefined, 'Pier').ok)
    assert.ok(west.value.advanceTo(0.75).ok)
    assert.ok((await world.focus(0, 2)).ok)
    const east = world.get('east')
    assert.ok(east.ok)
    assert.ok(east.value.advanceTo(20).ok)
    assert.ok((await world.suspend()).ok)
    for (const item of saved) {
      const entry = await store.read(item.id + '/' + item.slot)
      assert.ok(entry.ok && entry.value)
      assert.deepEqual(JSON.parse(entry.value.text), item)
      assert.equal(cli(['validate', 'save', '--stdin'], 0, entry.value.text).value.valid, true)
    }
  } finally {
    world.discard()
  }
  const report = cli([...resume, '--read-only'], 0, first).value
  assert.deepEqual(report.steps[0].resumed, ['west'])
  assert.equal(report.steps[1].tick, 750000)
  assert.equal(report.steps[3].value, 1)
  assert.equal(report.events.length, 1)
  assert.equal(report.events[0].output.name, 'arrival')
  const second = raw(resume, first)
  assert.deepEqual(cli([...resume, '--emit', 'saves'], 0, first).value, JSON.parse(second))
  assert.equal(raw(resume, JSON.stringify([...saved].reverse())), second)
  assert.deepEqual(JSON.parse(second)[1], saved[1])
  assert.equal(JSON.parse(second)[0].revision, 2)
  assert.equal(cli(resume, 0, second).value.events.length, 0)
  const combined = cli([...base, '--actions', 'examples/coast.actions.yaml', '--seed', '7']).value
  assert.deepEqual(report.events[0].output, combined.events[0].output)
})

test('foreign, duplicate, newer, invalid and mismatched stream records cannot silently start a new cell', async () => {
  const saved = JSON.parse(raw(start))
  const wrong = (items: unknown[]) => cli(resume, 1, JSON.stringify(items, null, 2))
  const [west, east] = saved
  const duplicate = wrong([west, west])
  assert.equal(duplicate.error.code, 'save.duplicate')
  assert.deepEqual(duplicate.locations[0].source, [1, 'slot'])
  const missing = wrong([{ ...west, slot: 'inland' }])
  assert.equal(missing.error.code, 'save.identity')
  const another = wrong([{ ...west, id: 'stream.Pacific' }])
  assert.equal(another.error.code, 'save.identity')
  assert.deepEqual(another.locations[0].source, [0, 'id'])
  const newer = wrong([west, { ...east, gameVersion: 3 }])
  assert.equal(newer.error.code, 'save.newer')
  assert.deepEqual(newer.locations[0].source, [1, 'gameVersion'])
  const broken = structuredClone(east)
  broken.snapshot.cursor = 9
  const invalid = wrong([west, broken])
  assert.ok(
    invalid.locations.some(
      (item: { source: unknown[] }) => item.source.join('.') === '1.snapshot.cursor',
    ),
  )
  const mismatch = wrong([{ ...east, slot: 'west' }])
  assert.equal(mismatch.error.code, 'snapshot.plan')
  assert.equal(mismatch.observed.failedStep, 0)
  assert.deepEqual(mismatch.observed.active, [])
  assert.deepEqual(
    mismatch.locations.map((item: { file: string; source: unknown[] }) => [item.file, item.source]),
    [
      ['examples/coast.streaming.yaml', ['chunks', 0]],
      ['-', [0, 'snapshot', 'game']],
    ],
  )
})

test('re-exporting without a visit never asks for an external game or advances a revision', async (t) => {
  const saved = raw(start)
  const { call, dir } = await project(t)
  await writeFile(
    join(dir, 'coast.yaml'),
    await readFile(join(root, 'packages/cli/examples/coast.streaming.yaml')),
  )
  await writeFile(join(dir, 'before.json'), saved)
  const args = [
    'replay',
    'streaming',
    '-f',
    'coast.yaml',
    '--saves',
    'before.json',
    '--actions',
    '-',
    '--read-only',
  ]
  const none = JSON.stringify([{ kind: 'suspend' }])
  assert.deepEqual(call([...args, '--emit', 'saves'], 0, none).value, JSON.parse(saved))
  const bad = call([...args, '--pass-through'], 1, JSON.stringify([{ kind: 'focus', x: -2, z: 0 }]))
  assert.equal(bad.error.code, 'stream.loader')
  assert.deepEqual(bad.locations[0].source, ['chunks', 0, 'source'])
  await writeFile(join(dir, 'empty.json'), '{}')
  const missing = call(
    [...args, '--assets', 'empty.json'],
    1,
    JSON.stringify([{ kind: 'focus', x: -2, z: 0 }]),
  )
  assert.equal(missing.error.code, 'asset.missing')
  assert.equal(missing.locations[1].file, 'empty.json')
  assert.equal(bad.value, undefined)
  assert.equal(await readFile(join(dir, 'before.json'), 'utf8'), saved)
  assert.equal(
    call(['replay', 'streaming', '-f', 'coast.yaml', '--saves', '-', '--actions', '-'], 1, none).error
      .code,
    'input.conflict',
  )
})

test('a pipeline can carry the checkpoint set to another step, even after explicit suspension', async (t) => {
  const { call, dir } = await project(t)
  await cp(join(root, 'packages/cli/examples'), join(dir, 'examples'), { recursive: true })
  const emit = (args: string[], id: string) =>
    processRun([
      ...args.filter((x) => x !== '--project' && x !== 'packages/cli'),
      '--project',
      dir,
      '--request-id',
      id,
      '--emit-command',
    ])
  const departure = await sample('coast.depart.yaml')
  await writeFile(join(dir, 'stopped.json'), JSON.stringify([...departure, { kind: 'suspend' }]))
  const from = emit([...start.slice(0, -1), 'stopped.json', '--pass-through'], 'leave')
  const to = emit(resume, 'return')
  assert.equal(from.status, 0, from.stderr)
  assert.equal(to.status, 0, to.stderr)
  const pipe = {
    kind: 'everlight.pipeline',
    version: 1,
    steps: [JSON.parse(from.stdout), JSON.parse(to.stdout)],
  }
  const answer = call(['run', 'pipeline', '--stdin', '--read-only'], 0, JSON.stringify(pipe)).value
  assert.deepEqual(answer.completed, ['leave', 'return'])
  assert.equal(answer.result.steps[1].tick, 750000)
  assert.equal(answer.result.steps[3].value, 1)
})
