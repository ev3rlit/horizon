import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { domainFeatures } from '../packages/engine/src/domains'
import {
  marker,
  pauseWhen,
  playhead,
  playWhen,
  resumeWhen,
  seekWhen,
} from '../packages/engine/src/animation'
import { declarationWriter } from '../packages/engine/src/authoring'
import {
  add,
  at,
  emit,
  event,
  field,
  numberInput,
  payload,
  library,
  entity,
  defineFeature,
  seconds,
  type Result,
} from '../packages/engine/src/composition'
import { languageTools } from '../packages/engine/src/language'
import { reviewer } from '../packages/engine/src/review'
import { reviewSource } from '../works/review'

const engine = reviewer()
const tools = languageTools()
function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}

for (const format of ['json', 'yaml'] as const) {
  const file = (source: unknown) => ({
    name: '승강대.playhead.' + format,
    format,
    text: value(declarationWriter(format)(source)),
  })
  const lift = playhead(
    'Lift',
    playWhen(at(seconds(0))),
    pauseWhen(at(seconds(0.25))),
    resumeWhen(at(seconds(0.75))),
  )
  test(format + ' · queued markers are distinct from emitted output and elapsed position', () => {
    const input = file(
      playhead(
        lift,
        marker(seconds(0.75), emit('open')),
        marker(seconds(0.5), emit('ring', 3)),
        marker(seconds(0.5), emit('light', 2)),
      ),
    )
    const valid = engine.validate(input)
    if (!valid.ok) assert.fail(JSON.stringify(valid.error))
    assert.deepEqual(valid.playhead, { id: 'Lift', controls: 3, markers: 3 })
    for (const [through, next, events] of [
      [0.5, undefined, []],
      [0.875, { index: 1, position: 500000, tick: 1000000 }, []],
      [1, { index: 0, position: 750000, tick: 1250000 }, ['ring', 'light']],
      [1.25, undefined, ['ring', 'light', 'open']],
    ] as const) {
      const preview = reviewSource({ ...input, through })
      if (!preview.ok) assert.fail(JSON.stringify(preview.error))
      assert.deepEqual(preview.playhead?.state?.nextMarker, next)
      assert.deepEqual(
        preview.playhead?.state?.recent?.map((o) => o.name),
        events,
      )
      assert.equal(preview.outputs, events.length)
      assert.deepEqual(JSON.parse(JSON.stringify(preview)), preview)
    }
  })
  test(format + ' · inspection bounds the event window independently of the total', () => {
    const output = Array.from({ length: 20 }, (_, i) => emit('light', i))
    const preview = engine.preview({ ...file(playhead(lift, marker(seconds(0.5), output))), through: 1 })
    if (!preview.ok) assert.fail(JSON.stringify(preview.error))
    assert.equal(preview.outputs, 20)
    assert.deepEqual(
      preview.playhead?.state?.recent?.map((o) => o.value),
      [12, 13, 14, 15, 16, 17, 18, 19],
    )
  })
  test(
    format +
      ' · static playback inspection has no state. Preview returns exact local time and play state',
    () => {
      const doc = file(lift)
      const valid = engine.validate(doc)
      if (!valid.ok) assert.fail(JSON.stringify(valid.error))
      assert.equal(valid.kind, 'playhead')
      assert.deepEqual(valid.playhead, { id: 'Lift', controls: 3 })
      assert.deepEqual(tools.diagnostics(doc), [])
      for (const [through, position, playing] of [
        [0, 0, true],
        [0.5, 250000, false],
        [1.000001, 500001, true],
      ] as const) {
        const preview = reviewSource({ ...doc, through })
        if (!preview.ok) assert.fail(JSON.stringify(preview.error))
        assert.equal(preview.time, through)
        assert.deepEqual(preview.playhead, { id: 'Lift', controls: 3, state: { position, playing } })
        assert.equal(preview.entities, 1)
        assert.equal(preview.rules, 3)
        assert.deepEqual(JSON.parse(JSON.stringify(preview)), preview)
      }
    },
  )

  test(
    format +
      ' · a generated seek reports its expression, and resolves only fields on the enclosing event',
    () => {
      const to = field('targetTime', numberInput(0, 60))
      const offset = field('offsetTime', numberInput(-1, 1))
      const seek = (name: string) =>
        file(
          playhead(
            lift,
            seekWhen(event('jump', to, offset), add(payload(name), payload(offset))),
            seekWhen(event('cut', field('otherTime', numberInput(0, 1))), payload('otherTime')),
          ),
        )
      const bad = seek('wrongField')
      const failure = reviewSource(bad)
      if (failure.ok) assert.fail('unknown input')
      assert.equal(failure.error.code, 'input.unknownField')
      assert.deepEqual(failure.locations, tools.diagnostics(bad))
      assert.equal(failure.locations[0].match, 'generated')
      assert.deepEqual(failure.locations[0].source, ['controls', 3, 'seconds', 'left', 'field'])
      const atField = bad.text.indexOf('wrongField')
      const offered = value(tools.complete(bad, atField))
        .map((i) => i.label)
        .sort()
      assert.deepEqual(offered, ['offsetTime', 'targetTime'])
      const good = seek('targetTime')
      assert.deepEqual(tools.diagnostics(good), [])
      const targets = value(tools.definitions(good, good.text.lastIndexOf('targetTime') + 2))
      assert.deepEqual(
        targets.map((t) => t.path),
        [['controls', 3, 'trigger', 'fields', 0, 'id']],
      )
    },
  )

  test(
    format + ' · dynamic refusal is local to preview. It preserves both the ECS and the authored path',
    () => {
      const doc = file(playhead(lift, seekWhen(at(seconds(1)), add(-2, 1))))
      const accepted = engine.validate(doc)
      assert.equal(accepted.ok, true)
      assert.deepEqual(tools.diagnostics(doc), [])
      assert.equal(reviewSource({ ...doc, through: 0.99 }).ok, true)
      const refusal = reviewSource({ ...doc, through: 1 })
      if (refusal.ok) assert.fail('negative seek')
      assert.equal(refusal.error.code, 'time.duration')
      assert.equal(refusal.error.kind, 'rejection')
      assert.equal(refusal.error.phase, 'runtime')
      assert.deepEqual(refusal.error.path.slice(0, 4), ['entities', 0, 'rules', 3])
      assert.deepEqual(refusal.locations[0].source, ['controls', 3, 'seconds'])
    },
  )
}

for (const format of ['json', 'yaml'] as const) {
  test(
    format +
      ' · a renamed playback feature offers only its own event fields without executing any sibling feature',
    () => {
      let expanded = 0
      const opaque = defineFeature(z.unknown(), () => {
        expanded++
        return entity('Spare')
      })
      const features = library({ lift: domainFeatures.playhead, playhead: opaque })
      const linked = languageTools({ features })
      const { controls } = playhead(
        'Lift',
        seekWhen(event('move', field('target', numberInput(0, 30))), add(1, payload('target'))),
      )
      const spec = {
        version: 1,
        compose: [
          features.use('playhead', { id: 'Other', controls }),
          features.use('lift', { id: 'Lift', controls }),
        ],
      }
      const doc = {
        name: 'lift.compose.' + format,
        format,
        text: value(declarationWriter(format)(spec)),
      }
      const named = doc.text.lastIndexOf('target')
      assert.deepEqual(
        value(linked.complete(doc, named)).map((s) => s.label),
        ['target'],
      )
      assert.deepEqual(
        value(linked.definitions(doc, named + 2)).map((d) => d.path),
        [['compose', 1, 'options', 'controls', 0, 'trigger', 'fields', 0, 'id']],
      )
      const hidden = doc.text.indexOf('target', doc.text.indexOf('target') + 1)
      assert.deepEqual(value(linked.definitions(doc, hidden + 2)), [])
      assert.deepEqual(
        value(linked.complete(doc, hidden)).map((s) => s.label),
        [],
      )
      assert.equal(expanded, 0)
    },
  )
}
