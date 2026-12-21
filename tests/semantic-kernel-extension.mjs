// Executed from the clean consumer directory, including module resolution.
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  algebra,
  compileGameResult,
  component,
  defineFeature,
  derive,
  entity,
  event,
  expandGameWithHistory,
  expansionHistorySchema,
  frequency,
  game,
  multiply,
  override,
  payload,
  ref,
  set,
  when,
  telemetryReportSchema,
} from 'everlight-engine/composition'
import { declarationSource, declarationWriter } from 'everlight-engine/authoring'
import { plugin, provides, registry, needs, reads, writes, plugins } from 'everlight-engine/plugins'
import {
  cadence,
  inlet,
  signal,
  atTick,
  bind,
  remap,
  signals,
  compileSignals,
} from 'everlight-engine/signals'
import { normalized, range, accelerationRange } from 'everlight-engine/units'
import { instruments, calibrate, anemometer } from '@workshop/anemometer'

function ok(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function fail(result, code, path) {
  if (result.ok) assert.fail('Expected ' + code)
  assert.equal(result.error.code, code)
  assert.deepEqual(result.error.path, path)
  return result.error
}
function reload(data, format) {
  const text = ok(declarationWriter(format)(data))
  return ok(declarationSource(text, format).read())
}

const native = defineFeature(
  z.strictObject({ id: z.string(), factor: z.number().positive(), replace: z.boolean().default(false) }),
  ({ id, factor, replace }) => {
    const row = entity(
      id,
      component('raw', 0),
      derive('level', multiply(ref('raw'), factor)),
      when(event('sample'), set('raw', payload())),
    )
    return replace ? override(row) : row
  },
  { sourcePath: (path) => (path[2] === 'components' && path[3] === 1 ? ['factor'] : ['id']) },
)
const host = registry(
  instruments,
  plugin('native.math', 1, provides('linear', native, reads('raw'), writes('raw', 'level'))),
)
const { features, lock } = ok(
  host.resolve(plugins(needs('workshop.weather', 1), needs('native.math', 1))),
)
assert.deepEqual(
  lock.packages.map((row) => row.id),
  ['workshop.weather', 'native.math'],
)
const ops = algebra(calibrate)
const manifest = ops.catalog().find((x) => x.id === 'weather.calibrate')
assert.equal(manifest.version, 2)
assert.equal(manifest.pure, true)
assert.deepEqual(manifest.parameters, ['reading'])
assert.ok(manifest.options.properties.gain)
const base = { version: 1, compose: [features.use('linear', { id: 'Tower', factor: 1 })] }
const original = structuredClone(base)
const weather = {
  ...base,
  compose: [...base.compose, features.use('anemometer', { id: 'Tower', gain: 2, replace: true })],
}
const restored = {
  ...weather,
  compose: [...weather.compose, features.use('linear', { id: 'Tower', factor: 2, replace: true })],
}
const physics = cadence('physics', frequency(4))
const push = ref('Sail', 'push')
const level = ref('Tower', 'level')
const at = ['entities', 0, 'components', 1, 'value']
for (const format of ['json', 'yaml']) {
  for (const [i, doc] of [base, weather, restored].entries()) {
    const expanded = expandGameWithHistory(features, reload(doc, format))
    const history = expansionHistorySchema.parse(reload(expanded.history, format))
    assert.deepEqual(
      history.steps.map((s) => s.change),
      [{ kind: 'add' }, { kind: 'replace', previous: 0 }, { kind: 'replace', previous: 1 }].slice(
        0,
        i + 1,
      ),
    )
    assert.equal(expanded.sourceOf(at).step, i)
    for (let layer = 0; layer <= i; layer++)
      assert.deepEqual(expanded.sourceOf(at, layer).origin, [
        'compose',
        layer,
        'options',
        layer === 1 ? 'gain' : 'factor',
      ])
    const field = signals(
      'Wind',
      game(expanded.ir, entity('Sail', component('push', 2))),
      bind(
        inlet(push, accelerationRange(0, 20), physics),
        remap(
          atTick(physics, signal(level, normalized(), 'weather')),
          range(0, 1),
          accelerationRange(2, 20),
        ),
      ),
    )
    const loaded = reload(field, format)
    assert.deepEqual(loaded, field)
    if (i === 1) {
      const call = loaded.game.entities[0].components[1].value
      assert.equal(call.id, 'weather.calibrate')
      fail(compileGameResult(loaded.game), 'operation.missing', at)
      const wrong = structuredClone(loaded.game)
      wrong.entities[0].components[1].value.version++
      fail(compileGameResult(wrong, { algebra: ops }), 'operation.version', [...at, 'version'])
    }
    const plan = compileSignals(loaded, { algebra: ops, telemetry: { level: 'detail' } })
    const sim = plan.game.create()
    sim.send('sample', 0.25)
    sim.advanceTo(0.25)
    assert.equal(sim.read(level), i === 0 ? 0.25 : 0.5)
    assert.equal(sim.read(push), i === 0 ? 6.5 : 11)
    const report = telemetryReportSchema.parse(sim.telemetry())
    assert.equal(
      report.entries.some((e) => e.data.kind === 'compute' && e.data.op === 'weather.calibrate'),
      i === 1,
    )
    assert.ok(
      ok(sim.explainCause(push)).entries.some(
        (e) => e.data.kind === 'read' && e.data.source === 'Tower.level',
      ),
    )
    sim.dispose()
  }
}
assert.deepEqual(base, original)
fail(host.resolve(plugins(needs('workshop.weather', 3))), 'plugin.version', ['requires', 0])
for (const [use, feature, options] of [
  ['anemometer', anemometer, { id: 'Tower', gain: 1 }],
  ['linear', native, { id: 'Tower', factor: 1 }],
]) {
  const restricted = registry(
    plugin('limited', 1, provides(use, feature, reads('raw'), writes('raw'))),
  ).link(plugins(needs('limited', 1))).features
  const error = fail(
    restricted.expandResult({ version: 1, compose: [{ use, options }] }),
    'feature.expand',
    ['compose', 0, 'options'],
  )
  assert.equal(error.cause.code, 'plugin.access')
  assert.equal(error.cause.context.name, 'level')
  assert.deepEqual(error.cause.context.fragmentPath, ['components', 1])
}
console.log(
  'Verified installed weather primitive, overrides, signal execution, provenance and diagnostics',
)
