import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import { clock, instant, rate } from '../packages/engine/src/chrono'
import {
  component,
  entity,
  frequency,
  ref,
  when,
  event,
  reject,
  defineFeature,
  library,
  seconds,
  err,
  ok,
  issue,
  type Result,
  type Output,
} from '../packages/engine/src/composition'
import {
  scenario,
  scenarioResult,
  cueAt,
  compileScenario,
  compileScenarioResult,
  scenarioSchema,
} from '../packages/engine/src/scenario'
import {
  signal,
  bind,
  inlet,
  atTick,
  cadence,
  remap,
  wire,
  wireResult,
} from '../packages/engine/src/signals'
import { normalized, quantity, accelerationRange, range, per } from '../packages/engine/src/units'
import {
  audioMeter,
  compileMeter,
  compileMotion,
  verticalBody,
  floorAt,
  compileDomain,
  domain,
  tone,
  flash,
  domainFeatures,
} from '../packages/engine/src/domains'
import { reviewer } from '../packages/engine/src/review'
import { gameFeatures } from '../works/library'

const base = { clock: clock(instant('2026-12-19T23:00:00Z'), rate('1h')), seed: 706 }
const physics = cadence('physics', frequency(60))
const clocked = cadence('meter', frequency(2))
const shape = {
  height: quantity('m', 100),
  gravity: per(quantity('N', 12), quantity('kg', 3)),
  accepts: accelerationRange(0, 20),
}
const meter = compileMeter(audioMeter('Music', clocked))
const falling = compileMotion(verticalBody('Rock', physics, shape))
const level = atTick(physics, meter.amplitude)
const chain = wire('Link', bind(falling.gravity, remap(level, normalized(), accelerationRange(2, 20))))
const libraryOnly = library(domainFeatures)
const group = [
  gameFeatures.use('audioMeter', { id: 'Music', clock: clocked }),
  gameFeatures.use('verticalBody', { id: 'Rock', clock: physics, ...shape }),
]
const order = cueAt('2026-12-19T23:30:00Z', 'amplitudeSample', { level: 0.5 }, 'Music')
const runbook = scenario(base, group, chain, order)
function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function problem(input: Result<unknown>, code: string) {
  if (input.ok) assert.fail(code)
  assert.equal(input.error.code, code, JSON.stringify(input.error))
  assert.deepEqual(JSON.parse(JSON.stringify(input.error)), input.error)
  return input.error
}

test('Composing scenarios and binding groups propagates data failures but preserves nested options', () => {
  const cables = wireResult('Link', ok(chain.bindings))
  const story = scenarioResult(base, ok(group), cables)
  assert.deepEqual(value(scenarioResult(story, ok(order))), runbook)
  const broken = err(issue('instrument.missing', { phase: 'validation', path: ['track'] }))
  assert.deepEqual(scenarioResult(story, wireResult(chain, broken)), broken)
  assert.deepEqual(scenarioResult(broken, order), broken)
  assert.deepEqual(value(scenarioResult(base, { use: 'note', options: broken })).compose[0], {
    use: 'note',
    options: broken,
  })
  const conflict = problem(scenarioResult(story, wire('Second', chain.bindings)), 'signal.group')
  assert.deepEqual(conflict.path, ['wiring', 'id'])
  assert.equal(conflict.phase, 'validation')
  problem(wireResult('Empty'), 'schema.invalid')
})

test('Signal connections are resolved after feature expansion and disappear with authoring data in the deployable program', () => {
  assert.deepEqual(runbook, scenario(scenario(base, group), order, chain))
  assert.deepEqual(scenarioSchema.parse(runbook), runbook)
  const external = compileScenario(runbook, { features: libraryOnly })
  const installed = compileScenario(runbook, { features: gameFeatures })
  assert.deepEqual(installed.ir, external.ir)
  assert.deepEqual(external.ir.inputs, [
    { at: 0.5, event: 'amplitudeSample', entity: 'Music', value: { level: 0.5 } },
  ])
  assert.deepEqual(
    external.links?.map((row) => row.target),
    ['Rock.gravity'],
  )
  assert.ok(!('wiring' in external.ir) && !('compose' in external.ir))
  const raw = JSON.parse(JSON.stringify(external.ir))
  const portable = compileScenario(raw)
  assert.equal(portable.links, undefined)
  assert.deepEqual(portable.ir, external.ir)
  const text = value(declarationWriter('yaml')(runbook))
  const inspection = reviewer({ features: libraryOnly })
  const file = { name: 'drop.yaml', format: 'yaml' as const, text }
  const valid = inspection.validate(file)
  if (!valid.ok) assert.fail(JSON.stringify(valid.error))
  assert.deepEqual(valid.signals, { bindings: 1, clocks: 1 })
  const preview = inspection.preview({ ...file, through: 1 })
  if (!preview.ok) assert.fail(JSON.stringify(preview.error))
  assert.deepEqual(preview.signals?.values, [{ target: 'Rock.gravity', value: 11, unit: 'm/s2' }])
  for (const spec of [external, installed, portable]) {
    const run = spec.create()
    run.advanceTo(0.5)
    assert.equal(run.read(ref('Rock', 'gravity')), 2)
    run.advanceTo(1)
    assert.equal(run.read(ref('Rock', 'gravity')), 11)
    assert.ok(Math.abs(run.read(ref('Rock', 'height')) - 97.875) < 1e-9)
    const after = spec.plan.restore(run.snapshot())
    run.advanceTo(2)
    after.advanceTo(2)
    assert.deepEqual(run.snapshot(), after.snapshot())
  }
})
test('Binding groups extend a scenario, and incompatible connections identify the declaration inside it', () => {
  const meter2 = compileMeter(audioMeter('Chorus', clocked))
  const falling2 = compileMotion(verticalBody('Piano', physics, shape))
  const added = bind(
    falling2.gravity,
    remap(atTick(physics, meter2.amplitude), normalized(), accelerationRange(2, 20)),
  )
  const both = scenario(
    runbook,
    gameFeatures.use('audioMeter', { id: 'Chorus', clock: clocked }),
    gameFeatures.use('verticalBody', { id: 'Piano', clock: physics, ...shape }),
    wire('Link', added),
  )
  assert.equal(runbook.wiring?.bindings.length, 1)
  assert.equal(both.wiring?.bindings.length, 2)
  assert.deepEqual(both.wiring, wire(chain, added))
  const compiled = compileScenario(both, { features: gameFeatures })
  assert.deepEqual(
    compiled.links?.map((x) => x.target),
    ['Rock.gravity', 'Piano.gravity'],
  )
  const edited = structuredClone(both)
  edited.wiring!.bindings[1].target.space = 'wrong'
  const failure = problem(compileScenarioResult(edited, { features: gameFeatures }), 'signal.space')
  assert.deepEqual(failure.path, ['wiring', 'bindings', 1, 'target', 'space'])
  const wrong = structuredClone(both)
  wrong.wiring!.bindings[0].signal.source.ref.entity = 'missing'
  assert.deepEqual(
    problem(compileScenarioResult(wrong, { features: gameFeatures }), 'signal.reference').path,
    ['wiring', 'bindings', 0, 'signal', 'source', 'ref'],
  )
  const duplicate = scenario(runbook, chain)
  assert.deepEqual(
    problem(compileScenarioResult(duplicate, { features: gameFeatures }), 'signal.writer').path,
    ['wiring', 'bindings', 1, 'target', 'ref'],
  )
})

const probe = defineFeature(z.strictObject({ level: z.number() }), ({ level }) =>
  entity('Player', component('level', level), when(event('request'), reject('shop.closed'))),
)
const features = library({ probe, ...domainFeatures })
const stress = signal(ref('Player', 'level'), normalized(), 'decision')
const held = wire(
  'Link',
  bind(
    inlet(ref('Rock', 'gravity'), accelerationRange(0, 20), physics),
    remap(atTick(physics, stress), normalized(), accelerationRange(2, 20)),
  ),
)
for (const format of ['json', 'yaml'] as const)
  test(
    format +
      ' · generated controller and original feature faults point at distinct authored nodes after indices shift',
    () => {
      for (const [n, code, source] of [
        [1.2, 'signal.outOfRange', ['wiring', 'bindings', 0, 'signal', 'source']],
        [0.5, 'shop.closed', ['compose', 0, 'options']],
      ] as const) {
        const spec = scenario(
          base,
          features.use('probe', { level: n }),
          group[1],
          held,
          cueAt(seconds(0.4), 'request'),
        )
        const text = value(declarationWriter(format)(spec))
        const doc = declarationSource(text, format)
        const plan = compileScenario(value(doc.read()), { features, traceSource: doc.trace })
        const problemData = problem(plan.create().tryAdvanceTo(1), code)
        const [found] = doc.diagnose(problemData)
        assert.deepEqual(found.source, source)
        assert.equal(found.match, 'generated')
        const inspected = reviewer({ features }).preview({
          name: 'probe.' + format,
          format,
          text,
          through: 1,
        })
        if (inspected.ok) assert.fail(code)
        assert.deepEqual(inspected.locations[0].source, source)
        assert.deepEqual(inspected.error, problemData)
      }
      const broken = structuredClone(runbook)
      const call = broken.compose[1]
      if ('options' in call) {
        const options = call.options as Record<string, unknown>
        options.gravity = per(quantity('N', 12), quantity('kg', 0))
      }
      const text = value(declarationWriter(format)(broken))
      const result = reviewer({ features: gameFeatures }).validate({
        name: 'drop.' + format,
        format,
        text,
      })
      if (result.ok) assert.fail('zero mass')
      assert.equal(result.error.cause?.code, 'math.divideByZero')
      assert.deepEqual(result.locations[1].source, ['compose', 1, 'options', 'gravity', 'right'])
    },
  )

test('The same recorded sound drives a landing. Optional presentation routes never change contact or duplicate the event after restore', () => {
  const floor = floorAt(quantity('m', 97.875), range('m', -100, 200), 'land')
  const rock = gameFeatures.use('verticalBody', { id: 'Rock', clock: physics, ...shape, floor })
  const spec = scenario(base, group[0], rock, chain, order)
  const compiled = compileScenario(spec, { features: libraryOnly })
  assert.deepEqual(compileScenario(compiled.ir).ir, compiled.ir)
  const sound = tone('land', { frequency: 330, gain: 0.05, duration: seconds(0.15) })
  const light = flash('land', { color: '#e8ffe8', duration: seconds(0.25) })
  const fired: Output[] = []
  const run = compiled.create({ onEmit: (o) => fired.push(o) })
  run.advanceTo(0.9)
  assert.equal(fired.length, 0)
  const saved = JSON.parse(JSON.stringify(run.snapshot()))
  run.advanceTo(2)
  assert.equal(fired.length, 1)
  assert.equal(fired[0].time, 1)
  assert.ok(Math.abs(fired[0].value - 6.5) < 1e-9)
  for (const routes of [[sound, light], [sound], []]) {
    const plan = compileDomain(domain(compiled.ir.game, routes))
    const events: Output[] = []
    const copy = plan.game.restore(saved, { onEmit: (o) => events.push(o) })
    copy.advanceTo(2)
    assert.deepEqual(copy.snapshot(), run.snapshot())
    assert.deepEqual(events, fired)
    assert.deepEqual(
      plan.present(events).map((row) => row.route),
      routes,
    )
    copy.dispose()
  }
  run.dispose()
})
