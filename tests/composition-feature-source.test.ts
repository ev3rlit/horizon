import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { declarationWriter, declarationSource } from '../packages/engine/src/authoring'
import { marker, playWhen, seekWhen } from '../packages/engine/src/animation'
import { clock, instant } from '../packages/engine/src/chrono'
import {
  add,
  at,
  compileGame,
  component,
  defineFeature,
  entity,
  event,
  emit,
  expandGame,
  field,
  frequency,
  game,
  library,
  numberInput,
  override,
  payload,
  reject,
  seconds,
  when,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import {
  domainFeatures,
  compileMeter,
  audioMeter,
  compileMotion,
  verticalBody,
} from '../packages/engine/src/domains'
import { accelerationRange, normalized, quantity } from '../packages/engine/src/units'
import { atTick, bind, cadence, remap, wire } from '../packages/engine/src/signals'
import { scenario, compileScenario, compileScenarioResult } from '../packages/engine/src/scenario'
import {
  registry,
  plugin,
  plugins,
  provides,
  reads,
  writes,
  needs,
} from '../packages/engine/src/plugins'
import { openCatalogs, rows } from '../packages/engine/src/game-data'
import { reviewer } from '../packages/engine/src/review'
import catalog from '../works/data/catalog.json' with { type: 'json' }

const all = library(domainFeatures)
const base = { clock: clock(instant('2026-12-20T00:00:00Z')) }
const audio = cadence('recording', frequency(2))
const physics = cadence('physics', frequency(4))
const stone = {
  id: 'Stone',
  clock: physics,
  height: quantity('m', 20),
  gravity: quantity('m/s2', 10),
  accepts: accelerationRange(0, 20),
}
const mic = compileMeter(audioMeter('Wind', audio))
const rock = compileMotion(verticalBody(stone.id, physics, stone))
const group = [all.use('audioMeter', { id: 'Wind', clock: audio }), all.use('verticalBody', stone)]
const connect = wire(
  'Panel',
  bind(rock.gravity, remap(atTick(physics, mic.amplitude), normalized(), stone.accepts)),
)
const begin = playWhen(at(seconds(0)))
const scrub = event('go', field('target', numberInput(0, 1)))
const invalid = all.use('playhead', {
  id: 'Lift',
  controls: [begin, seekWhen(scrub, add(1, payload('typo')))],
})
const failing = all.use('playhead', {
  id: 'Lift',
  controls: [begin, seekWhen(at(seconds(0.5)), add(-2, 1))],
})
const pathTo = (index: number) => ['compose', index, 'options', 'controls', 1, 'seconds']
const take = <T>(result: Result<T>) => {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
for (const format of ['json', 'yaml'] as const) {
  const file = (doc: unknown) => ({
    name: 'lift.' + format,
    format,
    text: take(declarationWriter(format)(doc)),
  })
  test(
    format +
      ' · markers retain their effect paths and shift generated control slots through feature and scenario assembly',
    () => {
      const options = {
        id: 'Cabin',
        controls: [begin],
        markers: [marker(seconds(0.25), emit('open')), marker(seconds(0.5), reject('cabin.locked'))],
      }
      const call = all.use('playhead', options)
      const root = ['compose', 2, 'options']
      for (const [doc, prefix] of [
        [{ kind: 'playhead', version: 1, ...options }, []],
        [{ version: 1, compose: [...group, call] }, root],
        [scenario(base, group, call, connect), root],
      ] as const) {
        const result = reviewer({ features: all }).preview({ ...file(doc), through: 1 })
        if (result.ok) assert.fail('bad marker')
        assert.equal(result.error.code, 'cabin.locked')
        assert.deepEqual(result.locations[0].source, [...prefix, 'markers', 1, 'effects', 0])
      }
      const ask = all.use('playhead', { ...invalid.options, markers: options.markers })
      const report = reviewer({ features: all }).validate(file(scenario(base, group, ask, connect)))
      if (report.ok) assert.fail('bad seek')
      assert.deepEqual(report.locations[0].source, [...root, 'controls', 1, 'seconds', 'right', 'field'])
    },
  )
  test(
    format +
      ' · a bad seek field locates the leaf in raw composition and in a scenario before and after adding a controller',
    () => {
      for (const def of [
        { version: 1, compose: [...group, invalid] },
        scenario(base, group, invalid),
        scenario(base, group, invalid, connect),
      ]) {
        const input = file(def)
        const result = reviewer({ features: all }).validate(input)
        if (result.ok) assert.fail('bad seek')
        assert.equal(result.error.code, 'input.unknownField')
        const [location] = result.locations
        assert.deepEqual(location.source, [...pathTo(2), 'right', 'field'])
        assert.equal(
          input.text.slice(location.start.offset, location.end.offset).replaceAll('"', ''),
          'typo',
        )
      }
    },
  )
  test(
    format +
      ' · a failed timer keeps the executable path while tracing the generated clock and the generated wire independently',
    () => {
      for (const cables of [[], [connect]]) {
        const story = scenario(base, group, failing, cables)
        const input = file(story)
        const source = declarationSource(input.text, format)
        const traced = compileScenario(take(source.read()), { features: all, traceSource: source.trace })
        const plain = compileScenario(story, { features: all })
        assert.deepEqual(traced.ir, plain.ir)
        const runs = [
          traced.create(),
          plain.create(),
          compileScenario(JSON.parse(JSON.stringify(plain.ir))).create(),
        ]
        const results = runs.map((run) => run.tryAdvanceTo(0.5))
        const failure = results[0]
        if (failure.ok) assert.fail('invalid position')
        assert.equal(failure.error.code, 'time.duration')
        assert.deepEqual(results, [failure, failure, failure])
        assert.deepEqual(failure.error.path.slice(0, 4), ['entities', 2 + cables.length, 'rules', 1])
        const [location, cause] = source.diagnose(failure.error)
        assert.deepEqual(cause.source, pathTo(2))
        assert.deepEqual(cause.path, ['seconds'])
        assert.equal(cause.match, 'generated')
        assert.deepEqual(location.path, failure.error.path)
        assert.deepEqual(location.source, pathTo(2))
        assert.equal(location.match, 'generated')
        runs.forEach((run) => run.dispose())
      }
    },
  )

  test(format + ' · a registered clock keeps its source map through a plugin permission check', () => {
    const names = ['origin', 'offset', 'playing', 'position', 'elapsed']
    const host = registry(
      plugin(
        'motion.clock',
        1,
        provides('clock', domainFeatures.playhead, reads(...names), writes(...names)),
      ),
    )
    const chosen = plugins(needs('motion.clock', 1))
    const result = reviewer({ registry: host }).validate({
      ...file({ version: 1, compose: [{ ...invalid, use: 'clock' }] }),
      plugins: file(chosen),
    })
    if (result.ok) assert.fail('bad seek')
    assert.equal(result.error.code, 'input.unknownField')
    assert.deepEqual(result.locations[0].source, [...pathTo(0), 'right', 'field'])
  })
}

test('A query fan-out before a failing clock preserves its own rows and the actual call index', () => {
  const features = library({
    ...domainFeatures,
    traveller: defineFeature(z.object({ id: z.string() }), ({ id }) =>
      entity(id, component('alive', 1)),
    ),
  })
  const data = openCatalogs(catalog)
  const source = scenario(
    { ...base, schemaVersion: 1 },
    features.from('traveller', rows('travellers')),
    group,
    invalid,
    connect,
  )
  const rejection = compileScenarioResult(source, { data, features })
  if (rejection.ok) assert.fail('bad seek')
  assert.equal(rejection.error.code, 'input.unknownField')
  assert.deepEqual(rejection.error.path, [...pathTo(3), 'right', 'field'])
})

test('A projector sees fragment-local indices and part order, including replacements, without rerunning any factory', () => {
  let expanded = 0
  const projections: { path: SourcePath; part: number }[] = []
  const row = (id: string, code: string) => entity(id, when(event('test' + id), reject(code)))
  const factory = defineFeature(
    z.strictObject({ codes: z.array(z.string()) }),
    ({ codes }) => {
      expanded++
      return [
        game(row('First', codes[0]), row('Second', codes[1])),
        row('Third', codes[2]),
        override(row('First', codes[3])),
      ]
    },
    {
      sourcePath(path, part) {
        projections.push({ path, part })
        return ['codes', part === 0 ? Number(path[1]) : part + 1]
      },
    },
  )
  const features = library({ market: factory })
  const request = {
    version: 1,
    compose: [features.use('market', { codes: ['old', 'second', 'third', 'new'] })],
  }
  const doc = declarationSource(JSON.stringify(request), 'json')
  const run = compileGame(expandGame(features, take(doc.read()), doc.trace)).create()
  assert.deepEqual(projections, [])
  for (const [name, code, i] of [
    ['First', 'new', 3],
    ['Second', 'second', 1],
    ['Third', 'third', 2],
  ] as const) {
    const out = run.trySend('test' + name)
    if (out.ok) assert.fail('refusal')
    assert.equal(out.error.code, code)
    const [record] = doc.diagnose(out.error)
    assert.deepEqual(record.source, ['compose', 0, 'options', 'codes', i])
  }
  assert.equal(expanded, 1)
  assert.deepEqual(
    projections.map(({ path, part }) => [path[0], path[1], part]),
    [
      ['entities', 0, 2],
      ['entities', 1, 0],
      ['entities', 0, 1],
    ],
  )
  run.dispose()
})

test('A faulty host source mapper cannot replace the rejection or invoke getters in the produced path', () => {
  let reads = 0
  const broken = Object.defineProperty([], 0, {
    get() {
      reads++
      return 'private'
    },
    enumerable: true,
  })
  for (const sourcePath of [
    () => {
      throw new Error('private')
    },
    () => [-1],
    () => broken,
    () => new Array(9_999_999),
    () => 'private' as unknown as SourcePath,
  ]) {
    const feature = defineFeature(
      z.object({ id: z.string() }),
      ({ id }) => entity(id, when(at(seconds(1)), reject('lift.busy'))),
      { sourcePath },
    )
    const features = library({ feature })
    const input = { version: 1, compose: [features.use('feature', { id: 'Lift' })] }
    const report = reviewer({ features }).preview({
      name: 'play.json',
      format: 'json',
      text: JSON.stringify(input),
      through: 1,
    })
    if (report.ok) assert.fail('expected rejection')
    assert.equal(report.error.code, 'lift.busy')
    const [location] = report.locations
    assert.equal(location.projectionError?.code, 'source.invalidProjection')
    assert.equal(location.projectionError?.kind, 'invariant')
    assert.deepEqual(location.source, ['compose', 0, 'options'])
    assert.deepEqual(location.path, report.error.path)
    assert.deepEqual(JSON.parse(JSON.stringify(report)), report)
    assert.doesNotMatch(JSON.stringify(report), /private/)
  }
  assert.equal(reads, 0)
})

test('When wiring asks for the original feature path during linking, projection failure is subordinate to the link error', () => {
  const features = library({
    ...domainFeatures,
    jump: defineFeature(
      z.object({ id: z.string() }),
      ({ id }) => entity(id, when(scrub, emit('jump', payload('noField')))),
      {
        sourcePath() {
          throw new Error('private')
        },
      },
    ),
  })
  const report = compileScenarioResult(
    scenario(base, group, features.use('jump', { id: 'Jump' }), connect),
    { features },
  )
  if (report.ok) assert.fail('bad field')
  assert.equal(report.error.code, 'input.unknownField')
  assert.deepEqual(report.error.path, ['compose', 2, 'options'])
  assert.deepEqual(report.error.context.projectionError, {
    code: 'source.invalidProjection',
    phase: 'compile',
    kind: 'invariant',
    path: ['compose', 2, 'options'],
    context: {},
  })
})

test('A port cadence conflict identifies the second authored clock regardless of metering and physics order', () => {
  const slower = all.use('verticalBody', { ...stone, clock: cadence('recording', frequency(1)) })
  for (const calls of [
    [group[0], slower],
    [slower, group[0]],
  ]) {
    for (const wiring of [[], [connect]]) {
      const text = JSON.stringify(scenario(base, calls, wiring))
      const report = reviewer({ features: all }).validate({ name: 'clash.json', format: 'json', text })
      if (report.ok) assert.fail('expected clock mismatch')
      assert.equal(report.error.code, 'signal.clock')
      assert.deepEqual(report.locations[0].source, ['compose', 1, 'options', 'clock'])
    }
  }
})

test('A mapped runtime error originating in a table preserves the row and field without inventing a selectable cell', () => {
  const travellers = defineFeature(
    z.object({ id: z.string() }),
    ({ id }) => entity(id, when(event('block'), reject('route.closed'))),
    { sourcePath: () => ['id'] },
  )
  const features = library({ travellers })
  const source = scenario({ ...base, schemaVersion: 1 }, features.from('travellers', rows('travellers')))
  const doc = declarationSource(JSON.stringify(source), 'json')
  const run = compileScenario(source, {
    data: openCatalogs(catalog),
    features,
    traceSource: doc.trace,
  }).create()
  const refusal = run.trySend('block', 1, 'Porter')
  if (refusal.ok) assert.fail('closed')
  assert.equal(refusal.error.code, 'route.closed')
  const [location] = doc.diagnose(refusal.error)
  assert.deepEqual(location.origin, ['compose', 0, 'from', 1, 'id'])
  assert.deepEqual(location.source, ['compose', 0, 'from'])
  run.dispose()
})

test('A projector receives frozen authored data once per invocation without freezing or rereading caller-owned objects', () => {
  const seen: unknown[] = []
  const price = defineFeature(
    z.strictObject({ prices: z.array(z.coerce.number()) }),
    ({ prices }) => prices.map((_, i) => entity('Item' + i, when(event('buy'), reject('shop.empty')))),
    {
      sourcePath(_path, part, options) {
        seen.push(options)
        return ['prices', part]
      },
    },
  )
  const features = library({ price })
  const prices = ['3', '7']
  const doc = { version: 1, compose: [features.use('price', { prices })] }
  const source = declarationSource(JSON.stringify(doc), 'json')
  const plan = compileGame(expandGame(features, doc, source.trace))
  assert.equal(seen.length, 0)
  prices[0] = 'changed'
  const run = plan.create()
  for (let i = 0; i < 2; i++) {
    const result = run.trySend('buy', 1, 'Item' + i)
    if (result.ok) assert.fail('expected rejection')
    assert.deepEqual(source.diagnose(result.error)[0].source, ['compose', 0, 'options', 'prices', i])
  }
  assert.ok(Object.isFrozen(seen[0]) && Object.isFrozen((seen[0] as { prices: unknown }).prices))
  assert.equal(seen[0], seen[1])
  assert.deepEqual(seen[0], { prices: ['3', '7'] })
  assert.equal(Object.isFrozen(prices), false)
})
