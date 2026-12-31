import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as composition from 'everlight-engine/composition'
import * as bundle from 'everlight-engine/bundle'
import * as runtime from 'everlight-engine/bundle/game'
import { value, problem } from './support/operation.js'

const inputs = { t: z.number() },
  { t } = operation.inputs(inputs)
const source = { inputs, from: { module: './inputs.js', name: 'inputs', revision: 'v1' } }
const sin = operation.math.sin(t)
const twice = operation.partial(operation.math.multiply, 2)
const wave = twice(sin)
const field = bundle.operation('wave', wave, source)
const length = bundle.operation('length', operation.vector.length(operation.vector.vec2(t, 4)), source)
const target = bundle.target({ strict: true })
const plan = (part: bundle.Part) => value(bundle.plan(part, target))

test('T01 same normal form and runtime selection, origins remain distinct', () => {
  const saved = value(operation.compile(wave, { inputs })).document
  const scale = operation.curry(operation.math.multiply, 2)(2)
  assert(typeof scale === 'function')
  for (const expr of [
    operation.math.multiply(2, sin),
    operation.pipe(sin, twice),
    wave,
    scale(sin),
    saved,
  ]) {
    const p = plan(value(bundle.operation('wave', expr, source)))
    assert.deepEqual(p.variants[0].choices[0].unit.document, saved)
    assert.deepEqual(
      p.providers.map((p) => p.id),
      ['math.sin'],
    )
    assert.deepEqual(
      p.report.kept.find((r) => r.key === 'math.sin@1')?.origin.path,
      expr === saved ? ['value', 'args', 1] : ['args', 1],
    )
  }
  const h = bundle.operation('lifted', operation.math.add(wave, 1), source)
  const a = value(bundle.combine(bundle.combine(field, h), length))
  const b = value(bundle.combine(field, bundle.combine(h, length)))
  assert.deepEqual(a, b)
  assert.deepEqual(value(bundle.combine(field, bundle.combine())), value(field))
  assert.deepEqual(value(bundle.combine(field, field)), value(field))
  assert.equal(
    problem(bundle.combine(field, bundle.operation('wave', sin, source))).code,
    'bundle.conflict',
  )
  assert.equal(plan(a).report.kept.filter((r) => r.key === 'math.sin@1').length, 2)
  assert.equal(plan(a).providers.filter((p) => p.id === 'math.sin').length, 1)
  assert.deepEqual(
    plan(value(bundle.combine(h, length, field)))
      .providers.map((p) => p.id)
      .sort(),
    plan(a)
      .providers.map((p) => p.id)
      .sort(),
  )
})

test('T02 remove from complete roots, not the previous closure', () => {
  const a = plan(value(field)),
    b = plan(value(bundle.combine(field, length)))
  assert.equal(a.providers.length, 1)
  assert.deepEqual(
    b.providers
      .filter((p) => p.family === 'port')
      .map((p) => p.id)
      .sort(),
    ['model_vector_length', 'model_vector_vec2'],
  )
  assert.equal(
    a.providers.some((p) => p.group === 'vector'),
    false,
  )
  assert.deepEqual(value(bundle.emit(a)), value(bundle.emit(plan(value(field)))))
  assert.equal(
    problem(bundle.plan(JSON.parse(JSON.stringify(value(field))), target)).code,
    'bundle.invalid',
  )
})

test('T05 every linked rule survives pagination, cycles terminate, delivery remains host owned', () => {
  const origin = composition.entity(
    'Origin',
    composition.component('balance', 4),
    composition.component('seen', 0),
    composition.when(composition.event('start'), composition.emit('ask', 3)),
    composition.when(composition.event('reply'), composition.set('seen', composition.payload())),
  )
  const responder = composition.entity(
    'Responder',
    ...Array.from({ length: 48 }, (_, i) =>
      composition.when(composition.event('unused' + i), composition.emit('idle')),
    ),
    composition.rule(
      'last',
      composition.when(
        composition.event('ask'),
        composition.after(
          composition.microseconds(1000),
          composition.emit(
            'reply',
            composition.add(composition.payload(), composition.ref('Origin', 'balance')),
          ),
        ),
      ),
    ),
  )
  const ir = composition.game(origin, responder)
  const part = value(bundle.game('relay', ir, {}))
  const routes = ['ask', 'reply'].map((name) => ({
    emitter: 'relay',
    receiver: 'relay',
    output: name,
    input: name,
    delivery: 'host' as const,
  }))
  const p = value(bundle.plan(part, bundle.target({ routes })))
  assert.equal(p.report.edges.filter((e) => e.reason === 'validate rule').length, 51)
  assert.equal(p.report.edges.filter((e) => e.reason === 'host.host').length, 2)
  const game = value(runtime.linkGame(ir, {}, value(bundle.defaults(p, 'relay'))))
  assert.equal(value(game.explain({ limit: 1 })).page.total, 54)
  assert.equal(value(game.explain({ offset: 50 })).units[0].id, 'Responder#last')
  const a = game.create(),
    b = game.create(),
    seen = composition.ref('Origin', 'seen')
  const [ask] = a.send('start')
  assert.equal(a.snapshot().flow.waits.length, 0)
  a.send(ask.name, ask.value)
  const events: number[] = []
  const resumed = game.restore(JSON.parse(JSON.stringify(a.snapshot())), {
    onEmit: (o) => events.push(o.value),
  })
  a.advanceToTick(1000)
  resumed.advanceToTick(1000)
  assert.deepEqual(events, [7])
  assert.equal(a.read(seen), 0)
  const changes: number[] = []
  const stop = a.subscribe(seen, (n) => changes.push(n))
  a.send('reply', 7)
  resumed.send('reply', 7)
  stop()
  assert.deepEqual(changes, [7])
  assert.deepEqual(a.snapshot(), resumed.snapshot())
  assert.equal(b.read(seen), 0)
  a.dispose()
  b.dispose()
  resumed.dispose()
  // A real cyclic route. A consumes exactly the first response before the next possible request.
  const ring = composition.game(
    composition.entity(
      'A',
      composition.component('done', 0),
      composition.when(
        composition.event('ack'),
        composition.set('done', 1),
        composition.emit('request', 1),
      ),
    ),
    composition.entity('B', composition.when(composition.event('request'), composition.emit('ack', 1))),
  )
  const closed = value(
    bundle.plan(
      value(bundle.game('ring', ring)),
      bundle.target({
        routes: ['request', 'ack'].map((name) => ({
          emitter: 'ring',
          receiver: 'ring',
          input: name,
          output: name,
          delivery: 'host',
        })),
      }),
    ),
  )
  assert.ok(closed.report.edges.some((e) => e.to === 'ring:event:ack'))
  const session = value(runtime.linkGame(ring, {}, value(bundle.defaults(closed, 'ring')))).create()
  const [response] = session.send('request')
  const [next] = session.send(response.name, response.value)
  assert.equal(next.name, 'request')
  assert.equal(session.read(composition.ref('A', 'done')), 1)
  session.dispose()
})

test('T08 no silent resolution of missing, incompatible, ambiguous or uncertain bindings', () => {
  const part = value(field)
  const registry = bundle.catalog()
  const entry = registry.providers.find((p) => p.id === 'math.sin')!
  const rest = registry.providers.filter((p) => p !== entry)
  for (const [list, code] of [
    [rest, 'missing'],
    [[...rest, { ...entry, version: 2 }], 'version'],
    [[entry, { ...entry, release: 'other' }], 'ambiguous'],
  ] as const) {
    assert.equal(
      problem(bundle.plan(part, target, { providers: list, revision: 'test' })).code,
      'bundle.' + code,
    )
  }
  assert.equal(problem(bundle.operation('bad', wave, { inputs })).code, 'bundle.unresolved')
  const opaque = value(
    bundle.operation('old', wave, { inputs, from: { ...source.from, init: 'unknown' } }),
  )
  assert.equal(problem(bundle.plan(opaque, target)).code, 'bundle.unresolved')
  assert.equal(value(bundle.plan(opaque, bundle.target())).providers.length, 150)
  let calls = 0
  const reject = Object.defineProperty({}, 'get', {
    enumerable: true,
    get() {
      calls++
      return 0
    },
  })
  assert.equal(bundle.operation('invalid', reject, {}).ok, false)
  assert.equal(calls, 0)
})

test('T10 changes of schema revision, representation, host, target and allowed revisions invalidate selection', () => {
  const a = plan(value(field)),
    part = value(field)
  const changed = plan(
    value(
      bundle.operation('wave', wave, {
        inputs: { t: z.number().positive() },
        from: { ...source.from, revision: 'v2' },
      }),
    ),
  )
  assert.notEqual(a.fingerprint, changed.fingerprint)
  for (const t of [
    bundle.target({ strict: true, platform: 'node' }),
    bundle.target({
      strict: true,
      observations: [{ part: 'wave', kind: 'representation', clock: 'tick', subject: 'color' }],
    }),
    bundle.target({ strict: true, revision: 'host-v2' }),
    bundle.target({ strict: true, scope: { kind: 'finite', alternatives: [value(length)] } }),
  ])
    assert.notEqual(a.fingerprint, value(bundle.plan(part, t)).fingerprint)
  const repeat = plan(part)
  assert.deepEqual(a.report, repeat.report)
  assert.ok(Object.isFrozen(a.report.kept))
  assert.equal(
    value(bundle.plan(part, bundle.target({ scope: { kind: 'open' } }))).providers.length,
    150,
  )
})

test('T10 equal module names never authorize an incompatible host binding', () => {
  const p = plan(value(field))
  const candidate = value(
    bundle.operation('wave', wave, { ...source, inputs: { t: z.number().positive() } }),
  )
  assert.equal(candidate.revision, value(field).revision)
  const current = candidate.revision
  assert.equal(problem(bundle.authorize(p, current, current, candidate)).code, 'bundle.unsupported')
  assert.equal(
    problem(bundle.authorize(p, 'invalid', 'invalid', value(field))).code,
    'bundle.unsupported',
  )
  const scope = { kind: 'finite' as const, alternatives: [candidate] }
  assert.equal(problem(bundle.plan(value(field), bundle.target({ scope }))).code, 'bundle.conflict')
})

test('T08 a single named export cannot supply two distinct host values across roots or alternatives', () => {
  const other = bundle.operation('other', wave, { ...source, inputs: { t: z.number().positive() } })
  assert.equal(problem(bundle.plan(value(bundle.combine(field, other)), target)).code, 'bundle.conflict')
  const finite = bundle.target({ scope: { kind: 'finite', alternatives: [value(other)] } })
  assert.equal(problem(bundle.plan(value(field), finite)).code, 'bundle.conflict')
})

test('T05 sealed sessions expose only declared emissions through both notification surfaces', () => {
  const input = composition.game(
    composition.entity(
      'Cashier',
      composition.when(
        composition.event('pay'),
        composition.emit('total', 7),
        composition.emit('audit', 3),
      ),
    ),
  )
  const part = value(bundle.game('shop', input))
  const linked = value(runtime.linkGame(input, {}, value(bundle.defaults(plan(part), 'shop'))))
  const api = runtime.seal(linked, ['pay'], [{ kind: 'effect', subject: 'total' }])
  const events: string[] = []
  const instance = api.create({ onEmit: (output) => events.push(output.name) })
  assert.deepEqual(
    instance.send('pay').map((o) => o.name),
    ['total'],
  )
  assert.deepEqual(events, ['total'])
  instance.dispose()
})
