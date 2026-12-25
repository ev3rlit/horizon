import test from 'node:test'
import assert from 'node:assert/strict'
import { clock, instant, rate } from '../packages/engine/src/chrono'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  bounds,
  component,
  compileGame,
  compileGameResult,
  derive,
  entity,
  entityResult,
  err,
  frequency,
  game,
  issue,
  library,
  ok,
  ref,
  type Result,
} from '../packages/engine/src/composition'
import {
  audioMeter,
  compileMeter,
  compileMotion,
  verticalBody,
  domainFeatures,
} from '../packages/engine/src/domains'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { compileScenarioResult, scenario } from '../packages/engine/src/scenario'
import {
  atTick,
  bind,
  cadence,
  compileSignalsResult,
  expose,
  exposeResult,
  type PortContract,
  inlet,
  remap,
  signal,
  signals,
  wire,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized, quantity, range } from '../packages/engine/src/units'

const sound = cadence('sound', frequency(2)),
  physics = cadence('physics', frequency(60))
const meter = compileMeter(audioMeter('Audio', sound))
const shape = {
  height: quantity('m', 100),
  gravity: quantity('m/s2', 4),
  accepts: accelerationRange(0, 20),
}
const rock = compileMotion(verticalBody('Rock', physics, shape))
const source = game(meter.entity, rock.entity)
const level = atTick(physics, meter.amplitude)
const correct = bind(rock.gravity, remap(level, normalized(), accelerationRange(2, 20)))
const view = (input: unknown) => JSON.parse(JSON.stringify(input))
const libraryOnly = library(domainFeatures)
const config = { clock: clock(instant('2026-12-19T23:00:00Z'), rate('1h')) }
const parts = [
  libraryOnly.use('audioMeter', { id: 'Audio', clock: sound }),
  libraryOnly.use('verticalBody', { id: 'Rock', clock: physics, ...shape }),
]

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function rejected(result: Result<unknown>, code: string, ...path: (string | number)[]) {
  if (result.ok) assert.fail('accepted ' + code)
  assert.deepEqual(view(result.error), result.error)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  assert.deepEqual(result.error.path, path)
  return result.error
}

test('Published contracts reside on the arriving ECS columns and survive fragments, JSON, snapshots and link-free programs', () => {
  const fragment = entity('Audio', meter.entity)
  assert.deepEqual(fragment, meter.entity)
  assert.deepEqual(fragment.components[0].port, {
    direction: 'output',
    range: normalized(),
    clock: sound,
    space: 'scalar',
  })
  assert.deepEqual(rock.entity.components[2].port, {
    direction: 'input',
    range: shape.accepts,
    clock: physics,
    space: 'scalar',
  })
  const direct = value(compileSignalsResult(view(signals('Link', source, correct))))
  const story = value(
    compileScenarioResult(view(scenario(config, parts, wire('Link', correct))), {
      features: libraryOnly,
    }),
  )
  assert.deepEqual(story.ir.game, direct.game.ir)
  const portable = value(compileScenarioResult(view(story.ir)))
  const run = portable.create()
  run.send('amplitudeSample', { level: 0.5 }, 'Audio')
  run.advanceTo(1)
  assert.ok(Math.abs(run.read(ref('Rock', 'height')) - 94.5) < 1e-9)
  const restored = compileGame(view(run.ir)).restore(view(run.snapshot()))
  assert.deepEqual(restored.ir, direct.game.ir)
  assert.equal(restored.read(ref('Rock', 'gravity')), 11)
  run.dispose()
  restored.dispose()
})

test('Forged bindings are rejected even when their ends agree and the naked numeric values fit', () => {
  const body = ref('Rock', 'gravity'),
    audio = ref('Audio', 'amplitude')
  const wrongUnit = bind(inlet(body, normalized(), physics), level)
  const noSample = bind(
    rock.gravity,
    remap(signal(audio, normalized(), physics), normalized(), accelerationRange(2, 20)),
  )
  const reversed = bind(
    inlet(audio, normalized(), sound),
    remap(atTick(sound, signal(body, shape.accepts, physics)), shape.accepts, normalized()),
  )
  const fakeFrame = bind(
    inlet(body, shape.accepts, physics, 'local'),
    remap(atTick(physics, signal(audio, normalized(), sound, 'local')), normalized(), shape.accepts),
  )
  const wrongRange = bind(
    inlet(body, accelerationRange(2, 20), physics),
    remap(level, normalized(), accelerationRange(2, 20)),
  )
  for (const [binding, code, tail] of [
    [wrongUnit, 'unit.mismatch', ['target', 'range', 'unit']],
    [noSample, 'signal.clock', ['signal', 'source', 'clock']],
    [reversed, 'signal.direction', ['signal', 'source', 'ref']],
    [fakeFrame, 'signal.space', ['signal', 'source', 'space']],
    [wrongRange, 'signal.contract', ['target', 'range', 'min']],
    [bind(inlet(audio, normalized(), sound), meter.amplitude), 'signal.direction', ['target', 'ref']],
  ] as const) {
    const path = ['bindings', 0, ...tail]
    rejected(compileSignalsResult(view(signals('Link', source, binding))), code, ...path)
    const story = scenario(config, parts, wire('Link', binding))
    const expected = rejected(
      compileScenarioResult(view(story), { features: libraryOnly }),
      code,
      'wiring',
      ...path,
    )
    for (const format of ['json', 'yaml'] as const) {
      const text = value(declarationWriter(format)(story))
      const result = reviewer({ features: libraryOnly }).validate({
        name: 'wrong.' + format,
        format,
        text,
      })
      if (result.ok) assert.fail(code)
      assert.deepEqual(result.error, expected)
      assert.deepEqual(result.locations[0].source, ['wiring', ...path])
    }
  }
})

test('Publishing adjacent pieces is associative and accepts dual-direction intermediate storage', () => {
  const a = entity('Player', component('level', 0.4, bounds(0, 1)), derive('next', ref('level')))
  const out = signal(ref('Player', 'level'), normalized(), physics)
  const input = inlet(ref('Player', 'level'), normalized(), physics)
  const next = signal(ref('Player', 'next'), normalized(), physics)
  const first = expose(a, out, next)
  const second = expose(first, input)
  assert.deepEqual(second, expose(a, [input, next, out]))
  assert.deepEqual(expose(first, out), first)
  assert.deepEqual(value(exposeResult(entityResult('Player', a), ok([input, out]), next)), second)
  assert.equal(a.components[0].port, undefined)
  assert.equal(second.components[0].port?.direction, 'both')
  const plan = value(compileSignalsResult(signals('Pipe', game(second), bind(input, next))))
  assert.equal(plan.game.create().read(ref('Player', 'level')), 0.4)
  const denied = err(issue('music.absent', { phase: 'validation' }))
  assert.deepEqual(exposeResult(a, denied), denied)
  rejected(
    exposeResult(a, signal(ref('Enemy', 'level'), normalized(), physics)),
    'signal.reference',
    'ports',
    0,
    'ref',
  )
  rejected(
    exposeResult(a, signal(ref('Player', 'missing'), normalized(), physics)),
    'signal.reference',
    'ports',
    0,
    'ref',
  )
  rejected(exposeResult(a, atTick(physics, out)), 'signal.transformed', 'ports', 0, 'steps')
  rejected(
    exposeResult(a, inlet(ref('Player', 'next'), normalized(), physics)),
    'signal.readOnly',
    'ports',
    0,
    'ref',
  )
  rejected(
    exposeResult(first, signal(ref('Player', 'level'), normalized(), 'slow')),
    'signal.clock',
    'ports',
    0,
    'clock',
  )
})

test('Validate declarations without any links. A raw game cannot smuggle an inconsistent port through deployment', () => {
  const at = ['entities', 0, 'components', 0, 'port']
  const edit = (change: (port: PortContract) => void) => {
    const draft = view(source)
    change(draft.entities[0].components[0].port)
    return compileGameResult(draft)
  }
  rejected(
    edit((p) => (p.range.max = 2)),
    'unit.normalized',
    ...at,
    'range',
    'max',
  )
  rejected(
    edit((p) => {
      assert.notEqual(typeof p.clock, 'string')
      if (typeof p.clock !== 'string') p.clock.trigger.count = 1001
    }),
    'schedule.frequency',
    ...at,
    'clock',
    'trigger',
    'count',
  )
  rejected(
    edit((p) => {
      p.direction = 'input'
      p.clock = 'audio'
    }),
    'signal.clock',
    ...at,
    'clock',
  )
  rejected(
    edit((p) => (p.range = range('m', -1, 2))),
    'signal.bounds',
    ...at,
    'range',
  )
  rejected(
    edit((p) => (p.range.min = 0.1)),
    'unit.outOfRange',
    ...at.slice(0, -1),
    'initial',
  )
  const invalid = view(source)
  invalid.entities[1].components[2].port.clock = cadence('sound', frequency(55))
  rejected(compileGameResult(invalid), 'signal.clock', 'entities', 1, 'components', 2, 'port', 'clock')
})

for (const format of ['json', 'yaml'] as const)
  test(format + ' · completion honors published direction and leaves legacy columns available', () => {
    const api = languageTools()
    const output = signal(ref('Bus', 'voltage'), normalized(), physics)
    const input = inlet(ref('Bus', 'charge'), normalized(), physics)
    const bus = expose(
      entity('Bus', component('voltage', 0.1), component('charge', 0.1), component('old', 0.1)),
      output,
      input,
    )
    const text = value(declarationWriter(format)(signals('Link', game(bus), bind(input, output))))
    const file = { name: 'circuit.' + format, format, text }
    const choices = (name: string) =>
      value(api.complete(file, text.lastIndexOf('"' + name + '"') + 1))
        .map((s) => s.label)
        .sort()
    assert.deepEqual(choices('voltage'), ['old', 'voltage'])
    assert.deepEqual(choices('charge'), ['charge', 'old'])
  })
