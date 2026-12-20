import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  add,
  atLeast,
  atomic,
  component,
  compileGame,
  detail,
  emit,
  ensure,
  entity,
  event,
  game,
  gameSchema,
  increment,
  multiply,
  onError,
  payload,
  reason,
  recover,
  ref,
  reject,
  reported,
  restoreGameResult,
  seconds,
  sequence,
  wait,
  when,
  type Output,
  type Snapshot,
} from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'
import { project } from './sessions.js'
import { fragment, invokeFragment } from './fragments.js'

const formula = ['create', 'formula', 'reported']
const handler = ['create', 'handler', 'mill.short']
const compose = ['compose', 'effect', 'recover', '-f', 'body.json', '--with', '-']
const stock = ref('Mill', 'grain')
const shortage = reason('mill.short', detail('available', stock), detail('ordered', payload()))
const reserve = atomic(sequence(increment(stock, -2), ensure(atLeast(stock, payload()), shortage)))
const sale = (body: unknown) =>
  game(
    entity(
      'Mill',
      component('grain', 6),
      when(
        event('bake'),
        gameSchema.shape.entities.element.shape.rules.element.shape.effects.element.parse(body),
      ),
    ),
  )
const json = JSON.stringify

test('reported uses its fallback only for a missing detail and needs a handler scope at link time', async () => {
  for (const [args, data, expected] of [
    [['available'], {}, reported('available')],
    [['available', '--value', '0'], {}, reported('available', 0)],
    [['available', '--fallback', '-'], { '-': stock }, reported('available', stock)],
  ] as const)
    assert.deepEqual(await fragment([...formula, ...args], data), expected)
  const denied = await invokeFragment([...formula, 'lost', '--fallback', 'missing.json'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  const unavailable = cli(
    ['compile', 'game', '--stdin'],
    1,
    json(sale(emit('grain', reported('lost', 0)))),
  )
  assert.equal(unavailable.error.code, 'recovery.scope')
  assert.deepEqual(unavailable.locations[0].source.slice(-2), ['value', 'id'])
  const output = processRun(
    [...formula, 'available', '--fallback', '-', '--pass-through'],
    stringify(stock),
  )
  assert.equal(output.status, 0, output.stderr)
  const read = JSON.parse(output.stdout)
  const refusal = reject(reason('mill.short', detail('available', 0)))
  const body = recover(
    refusal,
    onError(shortage, emit('current', read), emit('lost', reported('missing', stock))),
  )
  const run = compileGame(sale(body)).prepare()
  try {
    assert.deepEqual(
      run.send('bake', 7).map((x) => [x.name, x.value]),
      [
        ['current', 0],
        ['lost', 6],
      ],
    )
  } finally {
    run.dispose()
  }
})

test('the selected catch keeps the pre-rollback values through a CLI snapshot and resumes exactly once', async (t) => {
  const { call, dir } = await project(t)
  const order = await fragment([...formula, 'ordered'])
  const available = await fragment([...formula, 'available'])
  const negative = await fragment(['compose', 'formula', 'multiply', '--stdin', '--value', '-1'], {
    '-': available,
  })
  const deficit = await fragment(['compose', 'formula', 'add', '--stdin', '--with', 'u.json'], {
    '-': order,
    'u.json': negative,
  })
  assert.deepEqual(deficit, add(reported('ordered'), multiply(reported('available'), -1)))
  const report = await fragment(['create', 'effect', 'emit', 'missing', '--expression', '-'], {
    '-': deficit,
  })
  const pause = wait(seconds(0.125))
  const later = await fragment(['compose', 'effect', 'sequence', '--stdin', '--with', 'out.json'], {
    '-': pause,
    'out.json': report,
  })
  const first = await fragment([...handler, '--kind', 'rejection', '--stdin'], { '-': later })
  const second = await fragment([...handler, '--stdin'], { '-': sequence(pause, emit('failed', 0)) })
  const alternatives = await fragment(['compose', 'handler', '-f', 'first.json', '--with', '-'], {
    'first.json': first,
    '-': second,
  })
  const action = await fragment(compose, { 'body.json': reserve, '-': alternatives })
  const expected = recover(
    reserve,
    onError(
      { code: shortage.code, kind: 'rejection' },
      sequence(pause, emit('missing', add(reported('ordered'), multiply(reported('available'), -1)))),
    ),
    onError(shortage, sequence(pause, emit('failed', 0))),
  )
  assert.deepEqual(action, expected)
  const source = sale(action)
  const plan = compileGame(source)
  const values: Output[] = []
  const run = plan.create({ onEmit: (item) => values.push(item) })
  try {
    const replay = [{ at: 0, event: 'bake', value: 7 }]
    await writeFile(join(dir, 'mill.yaml'), stringify(source))
    await writeFile(join(dir, 'orders.json'), json(replay))
    const saved: Snapshot = call([
      'create',
      'snapshot',
      '-f',
      'mill.yaml',
      '--replay',
      'orders.json',
      '--at',
      '100ms',
    ]).value
    const direct = plan.create({ inputs: replay, seed: 0 })
    try {
      direct.advanceTo(0.1)
      assert.deepEqual(saved, direct.snapshot())
    } finally {
      direct.dispose()
    }
    run.send('bake', 7)
    assert.equal(run.read(stock), 6)
    run.advanceTo(0.125)
    const inspect = ['inspect', 'snapshot', '--stdin', '--at', '125ms']
    const restored = call(inspect, 0, json(saved)).value
    assert.deepEqual(restored.outputs, values)
    assert.deepEqual(
      values.map((x) => [x.name, x.value]),
      [['missing', 3]],
    )
    assert.deepEqual(restored.state, run.inspect())
    const report = plan.failurePaths()
    assert.ok(report.ok)
    assert.deepEqual(call(['explain', 'failures', '-f', 'mill.yaml']).value, report.value)
    const caught = saved.flow.nodes.find((n) => n.kind === 'catch')
    assert.ok(caught?.cause)
    assert.deepEqual(caught.cause.context.details, { available: 4, ordered: 7 })
    caught.cause.kind = 'failure'
    const invalid = restoreGameResult(saved)
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, 'runtime.continuation')
    for (const cmd of [inspect, ['validate', 'snapshot', '--stdin']]) {
      const refused = call(cmd, 1, json(saved))
      assert.deepEqual(refused.error, invalid.error)
      assert.equal(refused.locations[0].source[0], 'flow')
    }
  } finally {
    run.dispose()
  }
})

test('an unavailable name retains the original refusal, with separate source ranges for both errors', async (t) => {
  const { dir, call } = await project(t)
  const expression = await fragment([...formula, 'missing'])
  const report = await fragment(['create', 'effect', 'emit', 'missing', '--expression', '-'], {
    '-': expression,
  })
  const fallback = await fragment([...handler, '--stdin'], { '-': report })
  const source = sale(await fragment(compose, { 'body.json': reserve, '-': fallback }))
  const inputs = [{ at: 0, event: 'bake', value: 7 }]
  await writeFile(join(dir, 'orders.json'), json(inputs))
  const run = compileGame(source).prepare({ inputs, seed: 0 })
  try {
    const failed = run.tryAdvanceTo(0)
    assert.ok(!failed.ok)
    assert.equal(failed.error.code, 'recovery.missingDetail')
    assert.equal(failed.error.cause?.code, 'mill.short')
    const issue = call(
      ['create', 'snapshot', '--stdin', '--replay', 'orders.json', '--at', '0s'],
      1,
      stringify(source),
    )
    assert.deepEqual(issue.error, failed.error)
    const [outer, inner] = issue.locations
    assert.deepEqual(outer.source.slice(-2), ['value', 'id'])
    assert.equal(inner.code, 'mill.short')
    assert.deepEqual(inner.details, { available: 4, ordered: 7 })
    assert.equal(inner.parent, 0)
  } finally {
    run.dispose()
  }
})

test('handler order, second-file diagnostics and argument alternatives stay explicit', async () => {
  const fallback = onError(shortage, emit('lost', 0))
  const named = onError({ code: shortage.code, kind: 'rejection' }, emit('refused', 1))
  const shadowed = await fragment(compose, { 'body.json': reserve, '-': [fallback, named] })
  const invalid = cli(['compile', 'game', '--stdin'], 1, json(sale(shadowed)))
  assert.equal(invalid.error.code, 'recovery.shadowed')
  assert.deepEqual(invalid.locations[0].source.slice(-2), ['handlers', 1])
  const overflow = await invokeFragment(['compose', 'handler', '-f', 'full.json', '--with', '-'], {
    'full.json': Array(64).fill(named),
    '-': fallback,
  })
  assert.ok(!overflow.ok)
  assert.equal(overflow.locations?.[0].file, '-')
  assert.deepEqual(overflow.locations?.[0].source, [])
  const broken = await invokeFragment(compose, {
    'body.json': reserve,
    '-': [named, { ...fallback, effects: [] }],
  })
  assert.ok(!broken.ok)
  assert.equal(broken.locations?.[0].file, '-')
  assert.deepEqual(broken.locations?.[0].source, [1, 'effects'])
  for (const [args, code] of [
    [formula, 'input.required'],
    [[...formula, 'missing', '--value', '1', '--fallback', 'bad.json'], 'input.conflict'],
    [['create', 'formula', 'payload', '--fallback', '-'], 'input.conflict'],
    [['compose', 'effect', 'recover', '--stdin'], 'input.required'],
    [['create', 'handler', 'mill.short', '--kind', 'invariant', '--stdin'], 'schema.invalid'],
  ] as const)
    assert.equal(cli([...args], 1).error.code, code)
})
