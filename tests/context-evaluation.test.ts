import assert from 'node:assert/strict'
import test from 'node:test'
import { Graph } from '../packages/engine/src/context/graph'
import { linkContexts } from '../packages/engine/src/context/compile'
import { compileContexts, set } from '../packages/engine/src/context'
import { call, literal, read, select, type ContextProgram } from '../packages/engine/src/context/schema'
import { declarationReader, declarationWriter } from '../packages/engine/src/authoring'
import { asIssue } from '../packages/engine/src/result'
import { generated, reference } from './context-reference'

const device = read('device')
const prompt = (gamepad: string) =>
  select(device, { pad: read(gamepad), keyboard: read('keyText') }, literal('Tap'))
const program: ContextProgram = {
  version: 1,
  inputs: [
    { id: 'device', type: 'string', default: 'keyboard' },
    { id: 'padText', type: 'string', default: 'A' },
    { id: 'keyText', type: 'string', default: 'Enter' },
    { id: 'altText', type: 'string', default: 'B' },
  ],
  derived: [
    { id: 'label', type: 'string', value: prompt('padText') },
    { id: 'alternate', type: 'string', value: prompt('altText') },
  ],
}
function start(source: unknown) {
  const plan = linkContexts(source)
  const graph = new Graph(plan)
  graph.accept(
    graph.stage(
      new Map([...plan.inputs].map(([key, spec]) => [key, { provider: null, value: spec.default }])),
    ),
  )
  return graph
}
const supply = (key: string, value: string | number) => new Map([[key, { provider: 'project', value }]])
test('optional operation provenance follows equal outputs without replaying a callback or entering a snapshot', () => {
  let calls = 0
  const plan = compileContexts(
    {
      version: 1,
      inputs: [{ id: 'region', type: 'string', default: 'west' }],
      derived: [{ id: 'unit', type: 'string', value: call('displayUnit', read('region')) }],
    },
    [
      {
        id: 'displayUnit',
        version: 1,
        inputs: [{ type: 'string' }],
        output: { type: 'string' },
        evaluate() {
          calls++
          return 'kg'
        },
      },
    ],
  )
  for (const captureCalls of [false, true]) {
    const live = plan.create({ captureCalls })
    const scope = live.open({ id: 'scale' })
    const start = calls
    assert.equal(scope.inspect('unit').invocation?.args[0], captureCalls ? 'west' : undefined)
    assert.equal(calls, start)
    const update = scope.preview([set('region', 'east')])
    assert.equal(scope.trace('unit')[0].invocation?.args[0], captureCalls ? 'west' : undefined)
    assert.deepEqual(update.commit().scopes[0].changed, ['region'])
    assert.equal(scope.inspect('unit').invocation?.args[0], captureCalls ? 'east' : undefined)
    assert.equal(calls, start + 1)
    assert.ok(!JSON.stringify(live.snapshot()).includes('displayUnit'))
    live.dispose()
  }
})
test('input hints swap only active edges and keep the original composition alive', () => {
  const graph = start(program)
  assert.equal(graph.get('label').value, 'Enter')
  const next = graph.stage(supply('device', 'pad'))
  assert.equal(next.get('label').value, 'A')
  assert.equal(next.get('alternate').value, 'B')
  assert.deepEqual(graph.readers('keyText'), ['label', 'alternate'])
  graph.accept(next)
  assert.deepEqual(graph.readers('keyText'), [])
  assert.equal(graph.stage(supply('keyText', 'E')).evaluated.size, 0)
  assert.deepEqual([...graph.stage(supply('padText', 'X')).evaluated], ['label'])
  assert.equal(graph.stage(supply('device', 'touch')).get('label').value, 'Tap')
})

test('a diamond reads settled values once and a stable projection stops propagation', () => {
  const graph = start({
    version: 1,
    inputs: [{ id: 'factor', type: 'number', unit: 'ratio', default: 1 }],
    derived: [
      { id: 'total', type: 'number', unit: 'px', value: call('sum', read('left'), read('right')) },
      {
        id: 'left',
        type: 'number',
        unit: 'px',
        value: call('times', literal(16, 'px'), read('factor')),
      },
      {
        id: 'right',
        type: 'number',
        unit: 'px',
        value: call('times', literal(4, 'px'), read('factor')),
      },
      {
        id: 'stable',
        type: 'number',
        unit: 'px',
        value: call('times', literal(0, 'px'), read('factor')),
      },
      { id: 'shadow', type: 'number', unit: 'px', value: read('stable') },
    ],
  })
  const next = graph.stage(supply('factor', 1.25))
  assert.equal(next.get('total').value, 25)
  assert.equal(next.get('total').evaluations, 2)
  assert.equal(next.get('shadow').evaluations, 1)
  assert.equal(next.evaluated.size, 4)
})

test('static and guarded cycles have paths and failed branches leave no new edges', () => {
  const a = { id: 'a', type: 'string', value: read('b') }
  const b = { id: 'b', type: 'string', value: read('a') }
  assert.throws(
    () => start({ ...program, derived: [a, b] }),
    (e) => asIssue(e).code === 'context.cycle',
  )
  const graph = start({
    ...program,
    derived: [a, { ...b, value: select(device, { pad: read('a') }, literal('ok')) }],
  })
  assert.throws(
    () => graph.stage(supply('device', 'pad')),
    (e) => {
      assert.deepEqual(asIssue(e).context.chain, ['b', 'a', 'b'])
      return asIssue(e).code === 'context.cycle'
    },
  )
  assert.equal(graph.get('a').value, 'ok')
  assert.deepEqual(graph.readers('a'), [])
  assert.deepEqual(graph.readers('device'), ['b'])
})

test('active bindings, values and rejections match a fresh interpreter for 500 updates', () => {
  const seed = 19127,
    next = generated(seed)
  const declaration: ContextProgram = {
    ...program,
    derived: [
      ...program.derived!,
      { id: 'text', type: 'string', value: select(device, { loop: read('text') }, read('label')) },
    ],
  }
  const graph = start(declaration)
  let values: Record<string, string> = {}
  for (let i = 0; i < 500; i++) {
    const key = program.inputs[next(program.inputs.length)].id
    const value = key === 'device' ? ['keyboard', 'touch', 'pad', 'loop'][next(4)] : String(next(10))
    const candidate = { ...values, [key]: value }
    const at = JSON.stringify({ seed, i, values, key, value })
    const fresh = () => reference(declaration, [{ id: 'project', values: candidate }], 'project')
    if (candidate.device === 'loop') {
      assert.throws(fresh, /context.cycle/, at)
      assert.throws(
        () => graph.stage(supply(key, value)),
        (e) => asIssue(e).code === 'context.cycle',
        at,
      )
    } else {
      values = candidate
      graph.accept(graph.stage(supply(key, value)))
    }
    const expected = reference(declaration, [{ id: 'project', values }], 'project')
    for (const [name, v] of expected.values) {
      const cell = graph.get(name)
      assert.equal(cell.value, v, at)
      assert.equal(cell.provider, expected.providers.get(name) ?? null, at)
      assert.deepEqual([...cell.reads], [...(expected.branches.get(name) ?? [])], at)
    }
  }
})
test('TS, JSON and YAML link the same references and report identical diagnostic paths', () => {
  for (const source of [
    program,
    {
      ...program,
      derived: [{ id: 'bad', type: 'number', value: call('sum', literal(2, 's'), literal(3, 'kg')) }],
    },
  ]) {
    for (const fmt of ['json', 'yaml'] as const) {
      const encoded = declarationWriter(fmt)(source)
      assert(encoded.ok)
      const parsed = declarationReader((x) => x)[fmt](encoded.value)
      assert.deepEqual(parsed, source)
      for (const candidate of [source, parsed]) {
        if (source === program) assert.equal(start(candidate).get('label').value, 'Enter')
        else
          assert.throws(
            () => start(candidate),
            (e) => {
              assert.deepEqual(asIssue(e).path, ['derived', 0, 'value'])
              return asIssue(e).code === 'unit.mismatch'
            },
          )
      }
    }
  }
})
test('only registered operation IDs, contracts and versions are linked', () => {
  const source = (version: number) => ({
    ...program,
    derived: [{ id: 'label', type: 'string', value: { ...call('upper', read('padText')), version } }],
  })
  const operation = {
    id: 'upper',
    version: 2,
    inputs: [{ type: 'string' }],
    output: { type: 'string' },
    evaluate: ([s]: readonly unknown[]) => String(s).toUpperCase(),
  } as const
  assert.throws(() => linkContexts(source(1)), /context.operation/)
  assert.throws(() => linkContexts(source(1), [operation]), /context.version/)
  const run = linkContexts(source(2), [operation]).calculations.get('label')!.run
  assert.equal(
    run(() => 'a'),
    'A',
  )
  assert.throws(
    () => linkContexts({ ...program, callback: () => '' }),
    (e) => asIssue(e).code === 'declaration.value',
  )
})
