import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { declarationWriter, declarationSource } from '../src/engine/authoring'
import {
  algebra,
  atomic,
  compileGame,
  compileGameResult,
  component,
  coordinates,
  derive,
  emit,
  entity,
  err,
  event,
  game,
  increment,
  issue,
  ok,
  onError,
  payload,
  primitive,
  recover,
  ref,
  restoreGame,
  sampleAt,
  sequence,
  set,
  standardAlgebra,
  when,
  type Expression,
  type Result,
} from '../src/engine/composition'
import { axis, lattice, point, scalarField, space } from '../src/engine/field'

const ridge = space('Ridge', 'm')
const sites = lattice(ridge, axis(-10, 10, 3), axis(0, 4, 2))
const air = scalarField(sites, 'degC', [-10, -5, 0, -2, 3, 8])
const fixed = sampleAt(air, point(ridge, 5, 2))
const here = coordinates(ridge, ref('x'), ref('z'))
const reading = sampleAt(air, here)
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const expedition = (expr: Expression) =>
  game(
    entity(
      'Probe',
      component('x', 5),
      component('z', 2),
      derive('air', expr),
      when(event('move'), set('x', payload())),
    ),
  )

test('The field primitive participates in graph dependencies, dirty reads, observations and snapshot restoration', () => {
  const declaration = expedition(reading)
  const signature = standardAlgebra.catalog().find((op) => op.id === 'field.sample')
  assert.deepEqual(signature?.parameters, ['x', 'z'])
  assert.deepEqual(signature?.failures, ['field.outside'])
  assert.deepEqual(signature?.failureKinds, { 'field.outside': 'rejection' })
  const plan = compileGame(JSON.parse(JSON.stringify(declaration)))
  const node = plan.graph.nodes.find((n) => n.id === 'Probe.air')
  assert.deepEqual(node?.inputs, ['Probe.x', 'Probe.z'])
  const run = plan.create()
  assert.equal(run.read(ref('Probe', 'air')), 1.5)
  const search = value(plan.formula('Probe', reading))
  assert.deepEqual(search.reads, ['Probe.x', 'Probe.z'])
  assert.equal(search.operations[0].id, 'field.sample')
  assert.deepEqual(
    search.failures.map((f) => f.code),
    ['field.outside'],
  )
  run.send('move', -10)
  assert.equal(value(search.evaluate(run)), -6)
  assert.equal(value(value(plan.formula('Probe', fixed)).evaluate(run)), 1.5)
  const saved = run.snapshot()
  const error = fault(run.trySend('move', 11), 'field.outside')
  assert.equal(error.kind, 'rejection')
  assert.equal(error.context.committed, false)
  assert.deepEqual(run.snapshot(), saved)
  const copy = restoreGame(JSON.parse(JSON.stringify(saved)))
  for (const sim of [run, copy]) {
    sim.send('move', 10)
    assert.equal(sim.read(ref('Probe', 'air')), 4)
  }
  assert.deepEqual(run.snapshot(), copy.snapshot())
  if (false) {
    // @ts-expect-error The sampled coordinates must carry the same frame.
    sampleAt(air, coordinates(space('Ship', 'm'), ref('x'), ref('z')))
    // @ts-expect-error The same space cannot be addressed in centimetres without a conversion.
    sampleAt(air, coordinates(space('Ridge', 'cm'), ref('x'), ref('z')))
  }
})
test('Out-of-map samples roll back an atomic effect and are recoverable at the authored call', () => {
  const sample = sampleAt(air, coordinates(ridge, payload(), 2))
  const scene = game(
    entity(
      'Camp',
      component('visits', 0),
      component('temperature', -5),
      when(
        event('move'),
        recover(
          atomic(sequence(increment('visits', 1), emit('step'), set('temperature', sample))),
          onError({ code: 'field.outside', kind: 'rejection' }, emit('edge')),
        ),
      ),
    ),
  )
  const plan = compileGame(scene)
  assert.deepEqual(
    value(plan.failurePaths()).rules[0].unhandled.map((site) => [site.code, site.kind]),
    [
      ['math.nonFinite', 'failure'],
      ['operation.contract', 'invariant'],
    ],
  )
  assert.ok(
    value(plan.failurePaths()).rules[0].handled.some(
      (site) => site.code === 'field.outside' && site.kind === 'rejection',
    ),
  )
  const run = plan.create()
  assert.deepEqual(
    run.send('move', 11).map((e) => e.name),
    ['edge'],
  )
  assert.equal(run.read(ref('Camp', 'visits')), 0)
  assert.equal(run.read(ref('Camp', 'temperature')), -5)
  assert.deepEqual(
    run.send('move', 0).map((e) => e.name),
    ['step'],
  )
  assert.equal(run.read(ref('Camp', 'visits')), 1)
  assert.equal(run.read(ref('Camp', 'temperature')), -1)
  const outside = value(plan.formula('Camp', sampleAt(air, point(ridge, 0, 8))))
  const failure = fault(outside.evaluate(run), 'field.outside')
  assert.equal(failure.context.operation, 'field.sample')
  assert.equal(failure.cause?.context.value, 8)
  assert.deepEqual(failure.cause?.path, ['z'])
})
test('An invalid sample option keeps the offending cell inside its original JSON or YAML call', () => {
  const bad = sampleAt({ ...air, values: [-10, -5, -304, -2, 3, 8] }, here)
  for (const format of ['json', 'yaml'] as const) {
    const text = value(declarationWriter(format)(expedition(bad)))
    const source = declarationSource(text, format)
    const error = fault(compileGameResult(value(source.read())), 'unit.absoluteZero')
    assert.equal(error.phase, 'compile')
    assert.deepEqual(error.path.slice(-4), ['options', 'field', 'values', 2])
    const [location] = source.diagnose(error)
    assert.equal(text.slice(location.start.offset, location.end.offset), '-304')
  }
  const forged = structuredClone(reading)
  Object.assign(forged.options as object, { space: space('Shore', 'm') })
  const mismatch = fault(compileGameResult(expedition(forged)), 'field.space')
  assert.deepEqual(mismatch.path.slice(-3), ['options', 'space', 'id'])
})
test('A primitive may return a prepared evaluator or a local option error as data. Thrown implementation errors remain invariants', () => {
  const scale = primitive({
    id: 'scale.span',
    version: 1,
    parameters: ['input'],
    options: z.strictObject({ start: z.number(), end: z.number() }),
    bind: ({ start, end }) =>
      start >= end
        ? err(issue('scale.empty', { path: ['end'], context: { start, end } }))
        : ok((value: number) => (value - start) / (end - start)),
  })
  const broken = primitive({
    id: 'scale.broken',
    version: 1,
    parameters: [],
    options: z.null(),
    bind: () => {
      throw new Error('device failure')
    },
  })
  const malformed = primitive({
    id: 'scale.malformed',
    version: 1,
    parameters: [],
    options: z.null(),
    bind: () => ({ ok: false, error: { kind: 'failure' } }) as never,
  })
  const registry = { algebra: algebra(scale, broken, malformed) }
  assert.equal(fault(broken.operation.tryBind(null), 'operation.bind').kind, 'invariant')
  assert.equal(fault(malformed.operation.tryBind(null), 'operation.bind').kind, 'invariant')
  const local = fault(scale.operation.tryBind({ start: 7, end: 1 }), 'scale.empty')
  assert.deepEqual(local.path, ['end'])
  assert.equal(value(scale.operation.tryBind({ start: 1, end: 7 }))(4), 0.5)
  assert.equal(scale.operation.bind({ start: 1, end: 7 })(4), 0.5)
  const scene = (expr: Expression) => game(entity('Probe', derive('level', expr)))
  const report = fault(compileGameResult(scene(scale({ start: 2, end: 2 }, 4)), registry), 'scale.empty')
  assert.deepEqual(report.path.slice(-2), ['options', 'end'])
  assert.equal(report.context.operation, 'scale.span')
  assert.equal(report.cause?.context.start, 2)
  assert.equal(report.phase, 'compile')
  const plan = compileGame(scene(scale({ start: 2, end: 6 }, 4)), registry)
  assert.equal(plan.create().read(ref('Probe', 'level')), 0.5)
  assert.equal(
    fault(compileGameResult(scene(broken(null)), registry), 'operation.bind').kind,
    'invariant',
  )
  assert.equal(
    fault(compileGameResult(scene(malformed(null)), registry), 'operation.bind').kind,
    'invariant',
  )
})
