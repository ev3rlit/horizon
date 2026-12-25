import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { stringify } from 'yaml'
import { declarationSource } from '../packages/engine/src/authoring'
import {
  asIssue,
  component,
  entity,
  emit,
  game,
  library,
  defineFeature,
  defineFeatureResult,
  expandGame,
  issue,
  err,
  override,
  compileGame,
  matching,
  system,
  when,
  at,
  after,
  seconds,
  fail,
  reject,
  recover,
  onError,
  parallel,
  type Result,
  type EngineIssue,
} from '../packages/engine/src/composition'
import { compileScenarioResult, scenario } from '../packages/engine/src/scenario'
import { clock, instant } from '../packages/engine/src/chrono'
import { rows, openCatalogs } from '../packages/engine/src/game-data'
import catalog from '../works/data/catalog.json' with { type: 'json' }

function error(result: Result<unknown>) {
  if (result.ok) assert.fail('expected an error')
  return result.error
}
function span(text: string, { start, end }: { start: { offset: number }; end: { offset: number } }) {
  return text.slice(start.offset, end.offset)
}
test('Locations use original UTF-16 offsets, one-based lines and exclusive ends, including BOM and CRLF', () => {
  const path = ['cabin', 'a.b', 0, 'name']
  for (const [format, text, token] of [
    ['json', '\uFEFF{\r\n "cabin":{"a\\u002eb":[{"title":"⛺️🏔️","name":"보급소"}]}\r\n}', '"보급소"'],
    ['yaml', 'cabin:\r\n  a.b: [{title: ⛺️🏔️, name: 보급소}] # sunset\r\n', '보급소'],
  ] as const) {
    const src = declarationSource(text, format)
    const before = issue('supply.missing', { path })
    const [entry] = src.diagnose(before)
    const offset = text.indexOf(token)
    assert.deepEqual(entry.start, { offset, line: 2, column: offset - text.indexOf('\n') })
    assert.equal(entry.end.offset, offset + token.length)
    assert.equal(entry.end.column - entry.start.column, token.length)
    assert.equal(span(text, entry), token)
    assert.deepEqual(entry.path, path)
    assert.deepEqual(entry.source, path)
    assert.equal(entry.match, 'exact')
    assert.deepEqual(before, issue('supply.missing', { path }))
    const [missing] = src.diagnose(
      issue('supply.quantity', { path: [...path.slice(0, -1), 'quantity'] }),
    )
    assert.equal(missing.match, 'ancestor')
    assert.deepEqual(missing.source, path.slice(0, -1))
    assert.ok(span(text, missing).includes('보급소'))
  }
})

test('Syntax and duplicate-key errors select the offending token before evaluating the declaration', () => {
  for (const [format, text, token] of [
    ['json', '\uFEFF{"id": 8, "i\\u0064": 9}', '"i\\u0064"'],
    ['json', '{"rule": 1,\n "test": }', '}'],
    ['yaml', 'id: 8\nid: 9', 'id'],
    ['yaml', 'tag: !host-execute bad', '!host-execute'],
  ] as const) {
    const src = declarationSource(text, format)
    const problem = error(src.read())
    const [item] = src.diagnose(problem)
    assert.equal(item.match, 'syntax')
    assert.equal(span(text, item), token)
    assert.equal(item.start.offset, text.lastIndexOf(token))
  }
})

test('All validation paths are reported including separate schema messages at the same source', () => {
  const text = '{"heat":-1,"pace":0}'
  const src = declarationSource(text, 'json')
  const checked = z
    .object({ heat: z.number().min(0).positive(), pace: z.number().positive() })
    .safeParse(JSON.parse(text))
  if (checked.success) assert.fail()
  const problem = asIssue(checked.error)
  const matches = src.diagnose(problem)
  assert.deepEqual(
    matches.map((x) => span(text, x)),
    ['-1', '-1', '0'],
  )
  assert.deepEqual(
    matches.map((x) => x.message),
    checked.error.issues.map((x) => x.message),
  )
})

test('A feature cause is relative to the call options and never rewrites the engine error', () => {
  const cargo = defineFeatureResult(z.object({ mass: z.number() }), () =>
    err(issue('cargo.large', { kind: 'rejection', path: ['mass'] })),
  )
  const lib = library({ cargo })
  const text = 'version: 1\ncompose:\n  - use: cargo\n    options: {mass: 80}\n'
  const src = declarationSource(text, 'yaml')
  const value = src.read()
  if (!value.ok) assert.fail()
  const problem = error(lib.expandResult(value.value))
  const saved = JSON.stringify(problem)
  const results = src.diagnose(problem)
  assert.deepEqual(
    results.map((x) => [x.code, span(text, x)]),
    [
      ['feature.expand', '{mass: 80}'],
      ['cargo.large', '80'],
    ],
  )
  assert.deepEqual(results[1].path, ['mass'])
  assert.deepEqual(results[1].source, ['compose', 0, 'options', 'mass'])
  assert.equal(JSON.stringify(problem), saved)
})

test('Generated fragments, overrides and systems retain call indices through one expansion', () => {
  let calls = 0
  const source = library({
    expedition: defineFeature(z.object({}), () => {
      calls++
      return game(
        entity('A', component('load', 3)),
        entity('B', component('load', 1)),
        system('All', matching('load'), when(at(seconds(2)), fail('pack.heavy'))),
      )
    }),
    replace: defineFeature(z.object({ amount: z.number() }), ({ amount }) =>
      override(entity('B', component('load', amount))),
    ),
    register: defineFeature(z.object({}), () => [
      entity('C', component('load', 2)),
      entity('D', component('load', 7)),
    ]),
  })
  const data = {
    version: 1,
    compose: [
      source.use('expedition', {}),
      source.use('replace', { amount: 8 }),
      source.use('register', {}),
    ],
  }
  const text = stringify(data)
  const src = declarationSource(text, 'yaml')
  const program = expandGame(source, data, src.trace)
  assert.deepEqual(program, game(source.expand(data)))
  assert.equal(calls, 2)
  for (const [kind, index, origin] of [
    ['entities', 0, 0],
    ['entities', 1, 1],
    ['systems', 0, 0],
    ['entities', 3, 2],
  ] as const) {
    const [result] = src.diagnose(issue('work.failed', { path: [kind, index, 'rules', 2] }))
    assert.equal(result.match, 'generated')
    assert.deepEqual(result.source, ['compose', origin, 'options'])
  }
  assert.equal(calls, 2)
})

test('A generated runtime failure keeps the original query range and the expanded row number separately', () => {
  const tools = library({
    order: defineFeature(z.object({ id: z.string() }), ({ id }) =>
      entity(
        id,
        component('price', 1),
        ...(id === 'Porter' ? [when(at(seconds(1)), fail('route.closed'))] : []),
      ),
    ),
  })
  const day = scenario(
    { clock: clock(instant('2026-12-19T00:00:00Z')), schemaVersion: 1 },
    tools.from('order', rows('travellers')),
  )
  const text = stringify(day)
  const src = declarationSource(text, 'yaml')
  const result = compileScenarioResult(day, {
    features: tools,
    data: openCatalogs(catalog),
    traceSource: src.trace,
  })
  if (!result.ok) assert.fail()
  const failure = error(result.value.create().tryAdvanceTo(1))
  const [atSource] = src.diagnose(failure)
  assert.equal(atSource.match, 'generated')
  assert.deepEqual(atSource.source, ['compose', 0, 'from'])
  assert.deepEqual(atSource.origin, ['compose', 0, 'from', 1])
  assert.ok(span(text, atSource).includes('travellers'))
  assert.deepEqual(failure.path.slice(0, 2), ['entities', 1])
})

test('Independent parallel failures keep their own causes in both formats without duplicating a primary error', () => {
  const branch = recover(
    reject('route.locked'),
    onError('route.locked', after(seconds(1), fail('gate.jam'))),
  )
  const build = (many: boolean) =>
    game(
      entity(
        'Scout',
        component('pace', 1),
        when(
          at(seconds(1)),
          parallel(branch, ...(many ? [after(seconds(1), fail('map.missing'))] : [])),
        ),
      ),
    )
  for (const many of [true, false]) {
    const data = build(many)
    const problem: EngineIssue = error(compileGame(data).create().tryAdvanceTo(2))
    for (const [format, text] of [
      ['json', JSON.stringify(data, null, 2)],
      ['yaml', stringify(data)],
    ] as const) {
      const src = declarationSource(text, format)
      const found = src.diagnose(problem)
      assert.deepEqual(
        found.map((x) => x.code),
        many
          ? ['parallel.failed', 'gate.jam', 'route.locked', 'map.missing']
          : ['gate.jam', 'route.locked'],
      )
      for (const x of found.filter((x) => x.code !== 'parallel.failed'))
        assert.ok(span(text, x).includes(x.code))
      assert.ok(!JSON.stringify(found).includes('stack'))
    }
  }
})

test('A single failed branch can itself be a group with more than one failure', () => {
  const data = game(
    entity(
      'Gate',
      when(at(seconds(1)), parallel(emit('ready'), parallel(fail('a.failed'), fail('b.failed')))),
    ),
  )
  const text = JSON.stringify(data)
  const src = declarationSource(text, 'json')
  const report = src.diagnose(error(compileGame(data).create().tryAdvanceTo(1)))
  assert.deepEqual(
    report.map((x) => x.code),
    ['parallel.failed', 'a.failed', 'b.failed'],
  )
  assert.deepEqual(
    report.slice(1).map((x) => [x.parent, x.branch]),
    [
      [0, 0],
      [0, 1],
    ],
  )
})
test('References in world simulation steps, game documents and snapshots retain an exact source path', () => {
  const data = game(entity('Gate', when(at(seconds(1)), fail('bridge.up'))))
  const plan = compileGame(data)
  const failure = error(plan.create().tryAdvanceTo(1))
  for (const [source, base] of [
    [{ simulation: { game: data } }, ['simulation', 'game']],
    [plan.create().snapshot(), ['game']],
    [data, []],
  ] as const) {
    const text = JSON.stringify(source, null, 2)
    const [found] = declarationSource(text, 'json').diagnose(failure)
    assert.deepEqual(found.source, [...base, ...failure.path])
    assert.equal(JSON.parse(span(text, found)).code, 'bridge.up')
  }
})

test('A missing override in an expanded row identifies the original query, its row and the generated fragment without rerunning the feature', () => {
  for (const format of ['yaml', 'json'] as const) {
    const calls: string[] = []
    const features = library({
      load: defineFeature(z.object({ id: z.string() }), ({ id }) => {
        calls.push(id)
        return id === 'Porter' ? [entity('Spare'), override(entity('Ghost'))] : [entity(id)]
      }),
    })
    const route = scenario(
      { clock: clock(instant('2026-12-19T00:00:00Z')), schemaVersion: 1 },
      features.from('load', rows('travellers')),
    )
    const text = format === 'json' ? JSON.stringify(route) : stringify(route)
    const source = declarationSource(text, format)
    const failure = error(
      compileScenarioResult(route, { features, data: openCatalogs(catalog), traceSource: source.trace }),
    )
    assert.equal(failure.code, 'feature.assemble')
    assert.deepEqual(failure.path, ['compose', 0, 'from', 1])
    assert.equal(failure.cause?.code, 'composition.missing')
    assert.deepEqual(failure.cause?.path, ['parts', 2, 'item', 'id'])
    const diagnostics = source.diagnose(failure)
    assert.deepEqual(
      diagnostics.map((d) => d.source),
      [
        ['compose', 0, 'from'],
        ['compose', 0, 'from'],
      ],
    )
    assert.ok(diagnostics.every((d) => span(text, d).includes('travellers')))
    assert.equal(calls.filter((x) => x === 'Porter').length, 1)
    assert.deepEqual(
      error(compileScenarioResult(route, { features, data: openCatalogs(catalog) })),
      failure,
    )
  }
})

test('External input projections locate a scalar without modifying the engine path or a sibling document', () => {
  const data = { pitch: { kind: 'quantity', unit: 'm', value: 12 } }
  const error = issue('unit.mismatch', { path: ['pose', 'pitch', 'unit'] })
  for (const format of ['yaml', 'json'] as const) {
    const text = format === 'yaml' ? stringify(data) : JSON.stringify(data)
    const source = declarationSource(text, format, 'stride.' + format)
    const [location] = source.diagnoseWith((path) => path.slice(1))(error)
    assert.deepEqual(location.path, ['pose', 'pitch', 'unit'])
    assert.deepEqual(location.source, ['pitch', 'unit'])
    assert.equal(location.file, 'stride.' + format)
    assert.equal(text.slice(location.start.offset, location.end.offset), format === 'yaml' ? 'm' : '"m"')
    assert.equal(source.diagnose(error)[0].match, 'ancestor')
    assert.deepEqual(source.diagnoseWith((p) => p)(error), source.diagnose(error))
    const [broken] = source.diagnoseWith(() => {
      throw Error('mapper')
    })(error)
    assert.equal(broken.projectionError?.code, 'source.invalidProjection')
    assert.equal(broken.code, error.code)
    assert.deepEqual(broken.path, error.path)
  }
})
