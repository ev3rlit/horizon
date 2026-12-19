import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parse } from 'yaml'
import { compileStreaming, streamingSchema } from '../../../src/engine/streaming/index.js'
import { memoryStore } from '../../../src/engine/persistence/index.js'
import { ref } from '../../../src/engine/composition/index.js'
import { ok, type Result } from '../../../src/engine/result.js'
import { createRegistry, execute, type Environment } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const base = ['--project', 'packages/cli']
const path = 'examples/coast.streaming.yaml'
const manifest = ['-f', path]
const land = 'examples/harbor.game.yaml'
const mapping = 'examples/coast.assets.yaml'
const actions = 'examples/coast.actions.yaml'
const replay = [
  'replay',
  'streaming',
  ...manifest,
  '--assets',
  mapping,
  '--actions',
  actions,
  '--seed',
  '7',
]
const file = (name: string) => readFile(root + 'packages/cli/' + name, 'utf8')
const coast = parse(await file(path))
const harbor = parse(await file(land))
function success<T>(result: Result<T>) {
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}

test('streaming compiles the original grid and uses public cell selection on either side of zero', () => {
  const plan = compileStreaming(coast)
  assert.deepEqual(cli(['compile', 'streaming', ...manifest, ...base]).value, plan.ir)
  assert.deepEqual(cli(['validate', 'streaming', ...manifest, ...base]).value, {
    valid: true,
    id: 'Coast',
    chunks: 2,
    assets: ['harbor'],
  })
  const reference = processRun(['--schema=streaming'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(reference.status, 0, reference.stderr)
  const schema = cli(['get', 'schema', 'streaming']).value
  assert.deepEqual(schema, streamingSchema.toJSONSchema({ io: 'input' }))
  assert.deepEqual(schema, JSON.parse(reference.stdout))
  for (const x of [-65, -64, -0.1, 0, 63.999, 64]) {
    const selected = cli(['select', 'chunks', '--x', String(x), '--z', '2', ...manifest, ...base]).value
    assert.deepEqual(selected, success(plan.select(x, 2)))
  }
  const broad = structuredClone(coast)
  broad.grid.radius = 1
  const wide = cli(['select', 'chunks', '--x', '1', '--z', '1', '--stdin'], 0, JSON.stringify(broad))
  assert.deepEqual(wide.value, ['west', 'east'])
  const bad = structuredClone(coast)
  bad.chunks[1].x = -1
  const problem = cli(['validate', 'streaming', '--stdin'], 1, JSON.stringify(bad))
  assert.equal(problem.error.code, 'stream.occupied')
  assert.deepEqual(problem.locations[0].source, ['chunks', 1])
})

test('a detached visit freezes the dormant clock and resumes the scheduled arrival exactly once', async () => {
  const result = cli([...replay, ...base, '--read-only', '--request-id', 'boat'])
  const { steps, events, omitted, active } = result.value
  assert.deepEqual(active, ['west'])
  assert.equal(omitted, 0)
  assert.equal(steps[2].tick, 750000)
  assert.equal(steps[4].tick, 20000000)
  assert.deepEqual(steps[5].resumed, ['west'])
  assert.equal(steps[6].tick, 750000)
  assert.equal(steps[6].value, 0)
  assert.equal(steps[8].value, 1)
  assert.deepEqual(steps[9].entities, [{ chunk: 'west', entity: 'Pier' }])
  assert.deepEqual(steps[10].left, ['west'])
  assert.deepEqual(steps[11].resumed, ['west'])
  assert.equal(steps[12].value, 1)
  assert.equal(events.length, 1)
  assert.equal(events[0].step, 7)
  assert.equal(events[0].output.name, 'arrival')
  const host = compileStreaming(coast).open(memoryStore(), { seed: 7, load: () => ok(harbor) })
  try {
    success(await host.focus(-1, 2))
    const west = success(host.get('west'))
    success(west.send('call', undefined, 'Pier'))
    success(west.advanceTo(0.75))
    success(await host.focus(0, 2))
    success(success(host.get('east')).advanceTo(20))
    success(await host.focus(-1, 2))
    const current = success(host.get('west'))
    assert.equal(success(current.snapshot()).tick, steps[6].tick)
    success(current.advanceTo(2))
    assert.equal(success(current.read(ref('Pier', 'boats'))), steps[8].value)
    assert.deepEqual(
      events,
      host.drain().map((event) => ({ ...event, step: 7 })),
    )
  } finally {
    host.discard()
  }
  const registry = createRegistry()
  const reads: string[] = []
  const env: Environment = {
    project: '.',
    permissions: ['read', 'execute', 'filesystem'],
    read(name) {
      reads.push(name)
      return file(name)
    },
  }
  const actual = await execute(parseArgv(replay, registry, 'boat').command, env, registry)
  assert.deepEqual(actual, result)
  assert.equal(reads.filter((name) => name === land).length, 3)
  assert.deepEqual(cli([...replay, ...base, '--request-id', 'boat']), result)
})

test('only selected assets are read and a failed transition leaves the previous game active', async () => {
  const registry = createRegistry()
  const cmd = parseArgv(
    ['replay', 'streaming', ...manifest, '--assets', mapping, '--actions', '-'],
    registry,
    'route',
  ).command
  const visits = [
    { kind: 'focus', x: 1, z: 1 },
    { kind: 'read', chunk: 'east', entity: 'Village', component: 'houses' },
  ]
  const route = [...visits, { kind: 'focus', x: -1, z: 1 }]
  const reads: string[] = []
  const invalid = (await file(land)).replace('"duration": 2', '"duration": -1')
  const env: Environment = {
    project: '.',
    permissions: ['read', 'execute', 'filesystem'],
    async read(name) {
      reads.push(name)
      if (name === land) return invalid
      return file(name)
    },
    async stdin() {
      return JSON.stringify(visits)
    },
  }
  const east = await execute(cmd, env, registry)
  assert.ok(east.ok)
  assert.ok(!reads.includes(land))
  const invalidVisit = await execute(
    cmd,
    {
      ...env,
      async stdin() {
        return JSON.stringify(route)
      },
    },
    registry,
  )
  assert.ok(!invalidVisit.ok)
  assert.equal(invalidVisit.error.context.committed, false)
  assert.ok(
    invalidVisit.locations?.some(
      (d) => d.file === land && invalid.slice(d.start.offset, d.end.offset) === '-1',
    ),
  )
  const result = cli(
    ['replay', 'streaming', ...manifest, '--actions', '-', ...base],
    1,
    JSON.stringify(route),
  )
  assert.equal(result.error.code, 'stream.loader')
  assert.equal(result.observed.failedStep, 2)
  assert.equal(result.observed.steps[1].value, 4)
  assert.deepEqual(result.observed.active, ['east'])
  assert.deepEqual(result.observed.events, [])
  assert.equal(result.locations[0].file, path)
  assert.deepEqual(result.locations[0].source, ['chunks', 0, 'source'])
})

test('invalid steps, inactive input and backward clocks report the original path without consuming later actions', () => {
  const a = ['replay', 'streaming', ...manifest, '--actions', '-', ...base]
  const east = { kind: 'focus', x: 1, z: 1 }
  const advance = { kind: 'step', chunk: 'east', at: '3s' }
  const bad = (...steps: unknown[]) => cli(a, 1, JSON.stringify(steps))
  const inactive = bad(east, { kind: 'send', chunk: 'west', event: 'call' })
  assert.equal(inactive.error.code, 'stream.inactive')
  assert.deepEqual(inactive.locations[0].source, [1, 'chunk'])
  const backward = bad(east, advance, { ...advance, at: '1s' }, advance)
  assert.equal(backward.error.code, 'runtime.time')
  assert.equal(backward.observed.steps.length, 2)
  assert.equal(backward.observed.steps[1].tick, 3000000)
  assert.deepEqual(backward.locations[0].source, [2, 'at'])
  const wrong = bad(east, { ...advance, at: '3kg' })
  assert.equal(wrong.error.code, 'time.invalid')
  assert.deepEqual(wrong.locations[0].source, [1, 'at'])
  assert.equal(wrong.observed, undefined)
  assert.equal(cli(['replay', 'streaming', '--stdin', '--actions', '-'], 1).error.code, 'input.conflict')
})
