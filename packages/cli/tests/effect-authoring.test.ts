import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  rule,
  when,
  at,
  seconds,
  compileGame,
  sequence,
  parallel,
  atomic,
  set,
  wait,
  increment,
  emit,
  ref,
  related,
  entity,
  component,
  game,
} from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
const create = ['create', 'effect']
const compose = ['compose', 'effect']
const json = (v: unknown) => JSON.stringify(v)
const initial = set('fuel', 4)
const delay = wait(seconds(0.125))
const use = increment('fuel', -1)
const report = emit('remaining', ref('fuel'))
test('the fuel reading resumes exactly once after the saved wait, matching the public simulation', async (t) => {
  const { dir, call } = await project(t)
  const steps = [
    cli([...create, 'set', 'fuel', '--value', '4']).value,
    cli([...create, 'wait', '125ms']).value,
    cli([...create, 'increment', 'fuel', '--value', '-1']).value,
    cli([...create, 'emit', 'remaining', '--expression', '-'], 0, json(ref('fuel'))).value,
  ]
  assert.deepEqual(steps, [initial, delay, use, report])
  await writeFile(join(dir, 'start.yaml'), stringify(steps.slice(0, 2)))
  const flow = call(
    [...compose, 'sequence', '-f', 'start.yaml', '--with', '-'],
    0,
    json(steps.slice(2)),
  ).value
  assert.deepEqual(flow, sequence(initial, delay, use, report))
  await writeFile(join(dir, 'ignition.json'), json(at(seconds(0))))
  const burn = call(
    ['create', 'rule', 'burn', '-f', 'ignition.json', '--effects', '-'],
    0,
    json(flow),
  ).value
  const source = game(entity('Tank', component('fuel', 0), burn))
  const outputs: unknown[] = []
  const direct = compileGame(
    game(
      entity(
        'Tank',
        component('fuel', 0),
        rule('burn', when(at(seconds(0)), sequence(initial, delay, use, report))),
      ),
    ),
  ).create({ onEmit: (e) => outputs.push(e) })
  try {
    direct.advanceTo(0.1)
    const saved = cli(['create', 'snapshot', '--stdin', '--at', '100ms'], 0, json(source)).value
    assert.deepEqual(saved, direct.snapshot())
    assert.equal(direct.inspect().waiting, 1)
    direct.advanceTo(0.125)
    const resumed = cli(['inspect', 'snapshot', '--stdin', '--at', '125ms'], 0, json(saved)).value
    const continuous = cli(['simulate', 'game', '--stdin', '--at', '125ms'], 0, json(source)).value
    assert.equal(outputs.length, 1)
    for (const frame of [continuous, resumed]) {
      assert.deepEqual(frame.state, direct.inspect())
      assert.deepEqual(frame.outputs, outputs)
      assert.equal(frame.outputs[0].value, 3)
    }
  } finally {
    direct.dispose()
  }
})

test('address local, external or related components and preserve explicit groups when composing again', () => {
  const transfer = cli([...create, 'increment', 'Tank.fuel', '--value', '0']).value
  assert.deepEqual(transfer, increment(ref('Tank', 'fuel'), 0))
  const refill = cli([...create, 'set', 'fuel', '--via', 'supply', '--value', '5']).value
  assert.deepEqual(refill, set(related('supply', 'fuel'), 5))
  const together = cli([...compose, 'parallel', '--stdin'], 0, json([transfer, refill])).value
  const group = cli([...compose, 'atomic', '--stdin'], 0, json(together)).value
  assert.deepEqual(group, atomic(parallel(transfer, refill)))
  for (const parts of [[initial, delay], group]) {
    const result = processRun(['validate', 'effect', '--stdin', '--pass-through'], json(parts))
    assert.equal(result.status, 0, result.stdout)
    assert.deepEqual(JSON.parse(result.stdout), parts)
  }
})

test('reject contradictory input before reads, require expression permission and preserve list and duration locations', async (t) => {
  for (const [args, code] of [
    [['emit', 'fuel'], 'input.required'],
    [['set', 'fuel', '--value', '1', '--expression', 'absent.json'], 'input.conflict'],
    [['wait', '2s', '--value', '1'], 'input.conflict'],
    [['emit', 'alarm', '--via', 'owner', '--value', '1'], 'input.conflict'],
  ] as [string[], string][]) {
    assert.equal(cli([...create, ...args, '--emit-command'], 1).error.code, code)
  }
  const registry = createRegistry()
  const run = (words: string[]) =>
    execute(
      parseArgv([...create, ...words], registry, 'read').command,
      { project: '.', permissions: ['read'], read: async () => assert.fail('read') },
      registry,
    )
  assert.ok((await run(['set', 'fuel', '--value', '1'])).ok)
  const denied = await run(['set', 'fuel', '--expression', 'absent.json'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'first.json'), json(initial))
  const extra = [...compose, 'sequence', '-f', 'first.json', '--with', '-']
  const full = call(extra, 1, json(Array(64).fill(use)))
  assert.deepEqual(full.locations[0].source, [])
  assert.equal(full.locations[0].file, '-')
  const invalid = call(extra, 1, json([use, { kind: 'wait', duration: 'oops' }]))
  assert.deepEqual(invalid.locations[0].source, [1, 'duration'])
  assert.equal(cli([...create, 'wait', '1kg'], 1).error.code, 'time.invalid')
  assert.equal(cli([...create, 'wait', '0.5ms'], 1).error.code, 'schema.invalid')
  assert.deepEqual(cli([...create, 'set', 'A.B.C', '--value', '0']).value, set(ref('A', 'B', 'C'), 0))
  assert.deepEqual(cli([...create, 'set', 'A.B.', '--value', '0'], 1).error.path, [
    'arguments',
    'operand',
  ])
  assert.equal(
    cli([...create, 'set', 'Tank.fuel', '--via', 'source', '--value', '0'], 1).error.code,
    'input.conflict',
  )
  assert.equal(cli([...create, 'emit', 'Tank.fuel', '--value', '0'], 1).error.code, 'schema.invalid')
})
