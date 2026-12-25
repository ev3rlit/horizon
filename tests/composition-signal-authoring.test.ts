import test from 'node:test'
import assert from 'node:assert/strict'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  bounds,
  component,
  derive,
  emit,
  entity,
  frequency,
  game,
  ref,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { languageTools } from '../packages/engine/src/language'
import { reviewer, type DeclarationText } from '../packages/engine/src/review'
import { signal, inlet, atTick, bind, cadence, remap, signals } from '../packages/engine/src/signals'
import { accelerationRange, normalized, quantity, per, times } from '../packages/engine/src/units'
const review = reviewer()
const language = languageTools()
function value<T>(input: Result<T>) {
  if (!input.ok) assert.fail(JSON.stringify(input.error))
  return input.value
}
function document(input: unknown, format: 'yaml' | 'json'): DeclarationText {
  return { name: '신호.' + format, format, text: value(declarationWriter(format)(input)) }
}
const clock = cadence('physics', frequency(60))
function scene(level: number) {
  const audio = entity('Audio', component('level', level), derive('magnitude', ref('level')))
  const body = entity(
    'Body',
    component('gravity', 2, bounds(0, 20)),
    derive('net', ref('gravity')),
    when(clock.trigger, emit('weight', ref('gravity'))),
  )
  const source = signal(ref('Audio', 'magnitude'), normalized(), 'audio')
  return signals(
    'Link',
    game(audio, body),
    bind(
      inlet(ref('Body', 'gravity'), accelerationRange(0, 20), clock),
      remap(atTick(clock, source), normalized(), accelerationRange(2, 20)),
    ),
  )
}
const speed = per(quantity('m', 100), quantity('s', 5))
for (const format of ['json', 'yaml'] as const) {
  test(
    format +
      ' · authored expressions retain units during review, recursive completion and semantic checks',
    () => {
      const doc = document(times(speed, quantity('s', 2)), format)
      const result = review.preview({ ...doc, through: 1 })
      if (!result.ok) assert.fail(JSON.stringify(result))
      assert.equal(result.kind, 'measure')
      assert.deepEqual(result.measure, quantity('m', 40))
      const text = doc.text.replace('"m"', '"k"')
      const options = value(language.complete({ ...doc, text }, text.indexOf('"k"') + 2))
      assert.ok(options.some((item) => item.label === 'km'))
      const bad = document({ ...speed, right: quantity('kg', 10) }, format)
      const [where] = language.diagnostics(bad)
      assert.equal(where.code, 'unit.operation')
      assert.deepEqual(where.source, ['right'])
      assert.match(bad.text.slice(where.start.offset, where.end.offset), /kg/)
    },
  )
  test(
    format +
      ' · validation links the game without consuming the sample. Preview runs it and locates errors in the wiring',
    () => {
      const input = document(scene(0.5), format)
      const linked = review.validate(input)
      if (!linked.ok) assert.fail(JSON.stringify(linked))
      assert.deepEqual(linked.signals, { bindings: 1, clocks: 1 })
      const result = review.preview({ ...input, through: 1 })
      if (!result.ok) assert.fail(JSON.stringify(result))
      assert.equal(result.kind, 'signals')
      assert.equal(result.outputs, 60)
      assert.deepEqual(result.signals, {
        bindings: 1,
        clocks: 1,
        values: [{ target: 'Body.gravity', value: 11, unit: 'm/s2' }],
      })
      const outside = document(scene(1.5), format)
      assert.deepEqual(language.diagnostics(outside), [])
      const failure = review.preview({ ...outside, through: 1 })
      if (failure.ok) assert.fail('unexpected success')
      assert.equal(failure.error.code, 'signal.outOfRange')
      assert.deepEqual(failure.locations[0].source, ['bindings', 0, 'signal', 'source'])
      assert.deepEqual(failure.locations[0].path, failure.error.path)
      assert.match(
        outside.text.slice(failure.locations[0].start.offset, failure.locations[0].end.offset),
        /magnitude/,
      )
      const conflict = scene(0.25)
      conflict.bindings[0].target.space = 'local'
      const mismatch = document(conflict, format)
      assert.deepEqual(
        language.diagnostics(mismatch).map((d) => [d.code, d.source]),
        [['signal.space', ['bindings', 0, 'target', 'space']]],
      )
    },
  )
  test(
    format +
      ' · completion and definitions use the owned column, allowing derived sources but filtering read-only targets',
    () => {
      const doc = document(scene(0.5), format)
      const address = (token: string) => doc.text.lastIndexOf('"' + token + '"') + 2
      const destination = address('gravity')
      assert.deepEqual(
        value(language.definitions(doc, destination)).map((x) => x.path),
        [['game', 'entities', 1, 'components', 0, 'id']],
      )
      const origin = address('magnitude')
      assert.deepEqual(
        value(language.definitions(doc, origin)).map((x) => x.path),
        [['game', 'entities', 0, 'components', 1, 'id']],
      )
      const choices = (pos: number) =>
        value(language.complete(doc, pos - 1))
          .map((x) => x.label)
          .sort()
      assert.deepEqual(choices(destination), ['gravity'])
      assert.deepEqual(choices(origin), ['level', 'magnitude'])
    },
  )
}
