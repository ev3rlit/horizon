import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as runtime from 'everlight-engine/bundle/operation'
import * as math from 'everlight-engine/bundle/math'
import { vectorPorts } from 'everlight-engine/bundle/vector'
import * as composition from 'everlight-engine/composition'
import { builtins, inspectOperation } from '../packages/engine/src/operation/catalog.js'
import { kernels } from '../packages/engine/src/operation/kernels.js'
import { problem, value } from './support/operation.js'

const inputs = { t: z.number() }
const { t } = operation.inputs(inputs)
const wave = operation.math.sin(t)
const sine = { primitives: [math.sin], ports: {} }
const empty = { primitives: [], ports: {} }
const distance = operation.vector.length(operation.vector.vec2(t, 4))
const ports = {
  model_vector_vec2: vectorPorts.model_vector_vec2,
  model_vector_length: vectorPorts.model_vector_length,
}

test('registered primitives and kernels resolve to the very same public exports', async () => {
  assert.equal(runtime.execute, operation.execute)
  const modules = new Map<string, Record<string, any>>()
  for (const { id, version, group, family, name } of builtins) {
    if (!modules.has(group)) modules.set(group, await import('everlight-engine/bundle/' + group))
    const entry = modules.get(group)![name]
    if (family === 'call') {
      assert.equal(entry.operation.version, version)
      assert.equal(entry.operation, composition.standardAlgebra.resolve(id))
    } else assert.equal(entry[id], kernels[id])
  }
  assert.equal(modules.size, 12)
  assert.equal(
    builtins.length,
    composition.standardAlgebra.operations.length + Object.keys(kernels).length,
  )
})

test('selection records calls before branch folding and preserves saved and authored diagnostics', () => {
  const direct = operation.math.multiply(2, wave)
  const saved = value(operation.compile(direct, { inputs })).document
  for (const source of [direct, saved]) {
    const linked = value(inspectOperation(source, { inputs }))
    const call = linked.sites.filter((site) => site.family === 'call')
    assert.deepEqual(
      call.map((site) => site.id),
      ['math.sin'],
    )
    assert.deepEqual(call[0].path, source === direct ? ['args', 1] : ['value', 'args', 1])
    assert.deepEqual(call[0].document, ['value', 'args', 1])
    assert.equal(call[0].host, false)
    const selected = value(runtime.linkOperation(source, { inputs }, sine))
    assert.equal(value(runtime.execute(selected, { inputs: { t: Math.PI / 2 } })), 2)
    assert.equal(problem(runtime.linkOperation(source, { inputs }, empty)).code, 'operation.missing')
  }
  const branch = operation.logic.choose(true, 6, distance)
  const linked = value(inspectOperation(branch, { inputs }))
  assert.deepEqual(linked.plan.explain().ports, [])
  assert.deepEqual(
    linked.sites.filter((site) => site.family === 'port').map((site) => site.id),
    Object.keys(ports),
  )
  assert.equal(
    value(
      runtime.execute(value(runtime.linkOperation(branch, { inputs }, { ...empty, ports })), {
        inputs: { t: 3 },
      }),
    ),
    6,
  )
  assert.equal(
    value(
      runtime.execute(value(runtime.linkOperation(distance, { inputs }, { ...empty, ports })), {
        inputs: { t: 3 },
      }),
    ),
    5,
  )
  const invalid = operation.logic.choose(true, 6, { ...wave, version: 2 } as typeof wave)
  const failure = problem(runtime.linkOperation(invalid, { inputs }, sine))
  assert.deepEqual(
    [failure.phase, failure.code, failure.path],
    ['compile', 'operation.version', ['args', 2]],
  )
  assert.deepEqual(problem(inspectOperation(invalid, { inputs })), failure)
  const misleading = operation.fields({ number: direct, label: 'model_vector_vec2' })
  assert.equal(
    value(inspectOperation(misleading, { inputs })).sites.some((site) => site.family === 'port'),
    false,
  )
})

test('a serialized call and a shared view keep every authored location', () => {
  const source = composition.rows.op(
    'metricCall',
    composition.rows.op('array', 'arg'),
    0,
    composition.rows.op('mul', 2, composition.rows.op('metricParam', 'arg')),
    wave,
  )
  const linked = value(inspectOperation(source, { inputs }))
  const site = linked.sites.find((s) => s.id === 'math.sin')!
  assert.deepEqual(site.path, ['args', 3])
  assert.deepEqual(site.document, ['value', 'args', 1])
  assert.deepEqual(site.calls, [[]])
  const series = operation.collection.map(operation.list(1, 2), (n) => operation.math.sin(n))
  const shared = value(inspectOperation(operation.fields({ a: series, b: series })))
  const uses = shared.sites.filter((s) => s.id === 'math.sin')
  assert.deepEqual(
    uses.map((s) => s.path),
    [
      ['fields', 'a', 'by'],
      ['fields', 'b', 'by'],
    ],
  )
  assert.deepEqual(uses[0].document, uses[1].document)
})

test('evaluation failures retain their original phase and path, including replay', () => {
  const div = operation.math.divide(1, t)
  for (const [decl, path] of [
    [div, []],
    [operation.math.add(2, div), ['args', 1]],
  ] as const) {
    const saved = value(operation.compile(decl, { inputs })).document
    for (const source of [decl, saved]) {
      const p = value(runtime.linkOperation(source, { inputs }, empty))
      const issue = problem(runtime.execute(p, { inputs: { t: 0 } }))
      assert.deepEqual(
        [issue.phase, issue.code, issue.path],
        ['runtime', 'operation.failed', source === saved ? ['value', ...path] : path],
      )
    }
  }
})

test('custom providers remain host bindings and analysis performs no extra calls', () => {
  const calls = { bind: 0, evaluate: 0, open: 0, read: 0, validate: 0 }
  const custom = composition.primitive({
    id: 'math.sin',
    version: 1,
    parameters: ['x'],
    options: z.null(),
    bind: () => {
      calls.bind++
      return (x) => {
        calls.evaluate++
        return x + 1
      }
    },
  })
  const options = {
    inputs: {
      t: z.number().refine((n) => {
        calls.validate++
        return n >= 0
      }),
    },
    algebra: composition.algebra(custom),
    ports: {
      probe: composition.rows.port('query', {}, 1, () => {
        calls.open++
        return (n: number) => {
          calls.read++
          return n
        }
      }),
    },
  }
  const source = operation.logic.choose(true, wave, composition.rows.op('probe', t))
  const { sites, plan } = value(inspectOperation(source, options))
  assert.equal(sites.find((s) => s.id === 'math.sin')?.host, true)
  assert.equal(sites.find((s) => s.id === 'probe')?.host, true)
  assert.deepEqual(calls, { bind: 1, evaluate: 0, open: 0, read: 0, validate: 0 })
  assert.equal(value(operation.execute(plan, { inputs: { t: 2 } })), 3)
  assert.equal(problem(operation.execute(plan, { inputs: { t: -1 } })).code, 'schema.invalid')
  assert.deepEqual(calls, { bind: 1, evaluate: 1, open: 2, read: 0, validate: 2 })
  assert.equal(
    value(runtime.execute(value(runtime.linkOperation(wave, options, sine)), { inputs: { t: 4 } })),
    5,
  )
  const bad = problem(
    runtime.linkOperation(wave, { inputs, ports: { model_vector_vec2: options.ports.probe } }, sine),
  )
  assert.deepEqual([bad.code, bad.path], ['operation.duplicate', ['ports', 'model_vector_vec2']])
  const repeated = { inputs, ports: { model_vector_vec2: vectorPorts.model_vector_vec2 } }
  assert.equal(
    value(runtime.execute(value(runtime.linkOperation(wave, repeated, sine)), { inputs: { t: 0 } })),
    0,
  )
  assert.equal(
    problem(runtime.linkOperation(wave, { inputs }, { ...empty, primitives: [math.sin, math.sin] }))
      .code,
    'operation.duplicate',
  )
})

test('selected calls and pure vector ports also reach the lazy incremental index', () => {
  const schemas = { items: z.array(z.object({ id: z.string(), x: z.number() })) }
  const { items } = operation.inputs(schemas)
  const total = operation.collection.sum(items, (item) =>
    operation.math.add(
      operation.vector.length(operation.vector.vec2(operation.lookup(item, 'x'), 4)),
      operation.math.sin(operation.lookup(item, 'x')),
    ),
  )
  const plan = value(runtime.linkOperation(total, { inputs: schemas }, { ...sine, ports }))
  const rows = composition.rows.track([{ id: 'a', x: 3 }])
  const a = value(plan.open({ inputs: { items: rows } }))
  const b = value(plan.open({ inputs: { items: [{ id: 'b', x: 0 }] } }))
  assert.equal(a.mode.kind, 'incremental')
  assert.equal(a.read(), 5 + Math.sin(3))
  rows.commit([{ id: 'a', patch: { x: 0 } }])
  assert.equal(a.read(), 4)
  assert.equal(b.read(), 4)
  a.dispose()
  b.dispose()
  rows.dispose()
})
