import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { behavior, perform, compileBehavior } from '../../../src/engine/ai/index.js'
import {
  entity,
  component,
  event,
  when,
  increment,
  payload,
  emit,
  ref,
} from '../../../src/engine/composition/index.js'
import {
  domain,
  command,
  compileDomain,
  sphere,
  sweep,
  integerInput,
  numberInput,
  commandInputSchema,
} from '../../../src/engine/domains/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute } from '../src/index.js'
import { root, cli, processRun } from './process.js'
import { project, pin } from './sessions.js'

const crate = domain(
  entity(
    'Crate',
    component('amount', 0),
    when(event('load'), increment('amount', payload()), emit('loaded', ref('amount'))),
  ),
  command('pack', 'load', 'Crate', 1, integerInput(1, 3)),
  command('balance', 'load', 'Crate', 0, numberInput(-0.5, 0.5)),
  command('restock', 'load', 'Crate', 4),
  sphere('Crate', [0, 0, 4], 1),
  sweep('tag', 'load', { from: [0, 0, 0], to: [0, 0, 5], input: integerInput(1, 3) }),
)
const source = stringify(crate)
const plan = compileDomain(crate)
const file = ['-f', 'crate.yaml']

test('command discovery and optional numeric arguments are tied to the current domain', async (t) => {
  const { call, dir, session } = await project(t)
  await writeFile(join(dir, 'crate.yaml'), source)
  assert.deepEqual(call(['get', 'actions', ...file]).value, plan.ir.commands)
  assert.deepEqual(call(['describe', 'action', 'pack', ...file]).value, plan.ir.commands[0])
  assert.deepEqual(
    cli(['get', 'schema', 'command-input']).value,
    z.toJSONSchema(commandInputSchema, { io: 'input' }),
  )
  call(['create', 'session', 'summit', ...file])
  assert.deepEqual(call(['get', 'actions', ...session]).value, plan.ir.commands)
  const complete = (...args: string[]) =>
    JSON.parse(processRun(['complete', '--project', dir, '--json', '--', ...args]).stdout).value
  assert.deepEqual(complete('simulate', 'domain', ...file, 'b'), ['balance'])
  assert.deepEqual(complete('run', 'action', ...session, 'pa'), ['pack'])
  assert.deepEqual(
    complete('compose', 'behavior', 'Crate', '--domain', 'crate.yaml', '--otherwise', 'r'),
    ['restock'],
  )
  assert.deepEqual(call(['describe', 'action', 'pack', ...session]).value, plan.ir.commands[0])
  assert.equal(call(['get', 'actions', ...session, ...file], 1).error.code, 'context.session')
  assert.equal(call(['describe', 'action', 'Missing', ...session], 1).error.code, 'domain.command')
  assert.equal(
    call(['simulate', 'domain', ...file, '--value', '2'], 1).error.code,
    'identifier.required',
  )
  for (const [command, value] of [
    ['pack', 1],
    ['pack', 3],
    ['balance', 0],
    ['balance', -0.5],
    ['balance', 0.5],
    ['tag', 3],
    ['restock', undefined],
  ] as const) {
    const { run, act } = plan.create()
    try {
      const expected = act(command, value)
      assert.ok(expected.ok)
      const result = call([
        'simulate',
        'domain',
        command,
        ...file,
        ...(value === undefined ? [] : ['--value', String(value)]),
      ]).value
      assert.deepEqual(result.state, run.inspect())
      assert.deepEqual(result.outputs, expected.value.outputs)
      assert.equal(result.actions[0].value, value)
      assert.deepEqual(result.actions[0].contact, expected.value.contact)
    } finally {
      run.dispose()
    }
  }
})

test('input schedules validate against the core without dispatch and report the exact element on rejection', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'crate.yaml'), source)
  const schedule = [
    { at: '0s', command: 'pack' },
    { at: '500ms', command: 'balance', value: -0.125 },
    { at: '1s', command: 'pack', value: 3 },
  ]
  const validate = ['validate', 'actions', '--domain', 'crate.yaml', '--stdin']
  const replay = ['replay', 'domain', ...file, '--actions', 'loads.json']
  const raw = JSON.stringify(schedule)
  await writeFile(join(dir, 'loads.json'), raw)
  assert.equal(call(validate, 0, raw).value.valid, true)
  const result = call(replay).value
  assert.equal(result.state.values['Crate.amount'], 3.875)
  assert.deepEqual(
    result.actions.map((x: { value?: number }) => x.value),
    [undefined, -0.125, 3],
  )
  for (const [command, value] of [
    ['pack', 1.5],
    ['pack', 4],
    ['restock', 4],
    ['tag', 0],
    ['balance', -0.5001],
  ] as const) {
    const invalid = JSON.stringify([...schedule, { at: '1.1s', command, value }])
    await writeFile(join(dir, 'loads.json'), invalid)
    const checked = call(validate, 1, invalid)
    assert.equal(checked.error.code, 'domain.argument')
    assert.deepEqual(checked.locations[0].source, [3, 'value'])
    const failed = call(replay, 1)
    const attached = plan.create()
    try {
      const direct = attached.act(command, value)
      assert.ok(!direct.ok)
      assert.deepEqual(failed.error, direct.error)
      assert.equal(failed.locations[0].file, 'loads.json')
      assert.deepEqual(failed.locations[0].source, [3, 'value'])
      assert.equal(failed.observed.state.values['Crate.amount'], 3.875)
      assert.equal(failed.observed.actions.length, 3)
    } finally {
      attached.run.dispose()
    }
  }
  for (const [entry, key] of [
    [{ command: 'pack', at: '5kg' }, 'at'],
    [{ command: 'pack', at: '0.1s' }, 'at'],
    [{ command: 'bad', at: '2s' }, 'command'],
  ] as const) {
    const actual = call(validate, 1, JSON.stringify([...schedule, entry]))
    assert.deepEqual(actual.locations[0].source, [3, key])
  }
})

test('a manual session and an AI decision use identical command values and refuse unsafe overrides before a write', async (t) => {
  const { dir, call, flags, session, content } = await project(t)
  await writeFile(join(dir, 'crate.yaml'), source)
  const initial = call(['create', 'session', 'summit', ...file]).value
  const bytes = await content()
  for (const [command, value] of [
    ['pack', '0'],
    ['pack', '1.1'],
    ['restock', '4'],
    ['balance', '0.51'],
  ]) {
    const rejection = call(
      ['run', 'action', command, '--value', value, ...session, ...pin(initial.revision)],
      1,
    )
    assert.equal(rejection.error.code, 'domain.argument')
    assert.equal(rejection.error.context.committed, false)
    assert.equal(rejection.observed.applied, false)
    assert.equal(await content(), bytes)
  }
  const args = ['run', 'action', 'pack', '--value', '3', ...session, ...pin(initial.revision)]
  const preview = call([...args, '--dry-run', '--read-only']).value
  assert.equal(await content(), bytes)
  const manual = call(args).value
  assert.deepEqual(manual, { ...preview, applied: true })
  assert.equal(manual.state.values['Crate.amount'], 3)
  const beforeAI = await content()
  const bad = call(
    ['run', 'behavior', '--stdin', ...session, ...pin(manual.revision)],
    1,
    stringify(behavior('Crate', perform('pack', 1.5))),
  )
  assert.equal(bad.error.code, 'behavior.argument')
  assert.deepEqual(bad.locations[0].source, ['root', 'value'])
  assert.equal(await content(), beforeAI)
  const brain = behavior('Crate', perform('pack', 3))
  const controller = compileBehavior(brain, plan)
  const play = plan.create()
  try {
    const choice = controller.connect(play.run).step()
    assert.ok(choice.ok)
    const registry = createRegistry()
    const policy = ['simulate', 'behavior', '--stdin', '--domain', 'crate.yaml', ...flags]
    const response = await execute(
      parseArgv(policy, registry, 'ai').command,
      localEnvironment(dir, { stdin: async () => stringify(brain) }),
      registry,
    )
    assert.ok(response.ok)
    const simulated = call(
      ['simulate', 'behavior', '--stdin', '--domain', 'crate.yaml'],
      0,
      stringify(brain),
    ).value
    assert.deepEqual(response.value, simulated)
    assert.deepEqual(simulated.decision, choice.value)
    assert.deepEqual(simulated.state, manual.state)
  } finally {
    play.run.dispose()
  }
  const ai = call(
    ['run', 'behavior', '--stdin', ...session, ...pin(manual.revision)],
    0,
    stringify(brain),
  ).value
  assert.equal(ai.state.values['Crate.amount'], 6)
  assert.equal(ai.decision.attempts[0].value, 3)
  const events = (filter: string) =>
    call(['watch', 'events', ...session, '--filter', filter]).value.events
  assert.deepEqual(events('session.acted')[0].data, { time: 0, tick: 0, command: 'pack', value: 3 })
  assert.deepEqual(events('behavior.selected')[0].data.arguments, [{ index: 0, value: 3 }])
  assert.equal(events('output.loaded').length, 2)
})

test('a navigation fallback can supply a bounded on-arrival argument, including zero', async (t) => {
  const { dir, call } = await project(t)
  const depot = parse(await readFile(root + 'packages/cli/examples/depot.domain.yaml', 'utf8'))
  const nav = parse(await readFile(root + 'packages/cli/examples/home.navigate.yaml', 'utf8'))
  nav.from = nav.to
  depot.commands.find((cmd: { id: string }) => cmd.id === 'land').input = integerInput(0, 2)
  await writeFile(join(dir, 'depot.yaml'), stringify(depot))
  const base = [
    'compose',
    'behavior',
    'Drone',
    '--stdin',
    '--domain',
    'depot.yaml',
    '--otherwise',
    'land',
    '--otherwise-value',
  ]
  const brain = call([...base, '0'], 0, stringify(nav)).value
  const simulated = call(
    ['simulate', 'behavior', '--stdin', '--domain', 'depot.yaml'],
    0,
    stringify(brain),
  )
  assert.equal(simulated.value.decision.attempts[0].value, 0)
  assert.equal(call([...base, '4'], 1, stringify(nav)).error.code, 'behavior.argument')
})
