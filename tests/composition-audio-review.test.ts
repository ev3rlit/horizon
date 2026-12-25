import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { milliseconds } from '../packages/engine/src/chrono'
import {
  audioGraph,
  bus,
  compileAudioGraph,
  control,
  gain,
  looping,
  lowpass,
  mix,
  pan,
  removeBus,
  replaceBus,
  sampleSource,
  speaker,
} from '../packages/engine/src/audio'
import { normalized, range } from '../packages/engine/src/units'
import { languageTools } from '../packages/engine/src/language'
import { audioGraphReviewSchema, reviewer } from '../packages/engine/src/review'
import type { SourceSpan } from '../packages/engine/src/authoring'

const shared = control('volume', normalized(), milliseconds(25))
const air = bus('air', looping('wind'), lowpass(control('hz', range('Hz', 200, 6000)), -3), gain(shared))
const base = audioGraph('Field', air, bus('rain', looping('rain')), speaker('out', mix('rain')))
const cove = audioGraph(
  'Cove',
  base,
  removeBus('rain'),
  bus('busA', mix('chimes', 'air'), pan(-0.6), gain(control('volume', normalized(), milliseconds(50)))),
  bus('chimes', sampleSource('bell')),
  bus('echo', mix('air')),
  replaceBus(bus('echo', mix('chimes'))),
  replaceBus(speaker('out', mix('busA', 'air'), 0.6, milliseconds(40), milliseconds(90))),
)
const levels = { hz: 4500, volume: 0.09 }
const tools = reviewer()
const inspect = languageTools()
for (const format of ['json', 'yaml'] as const) {
  const file = {
    name: '🔊.' + format,
    format,
    text:
      format === 'json'
        ? JSON.stringify(cove, null, 2)
        : '# 🔊 버스\r\n' + stringify(cove, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n'),
  }
  const token = (source: SourceSpan) => {
    assert.equal(source.file, file.name)
    return file.text.slice(source.start.offset, source.end.offset).replaceAll('"', '')
  }
  test(
    format +
      ' · graph review traces final buses, edits, two separate uses of one control and their links',
    () => {
      const staticReview = tools.validate(file)
      if (!staticReview.ok) assert.fail(JSON.stringify(staticReview))
      assert.equal(staticReview.kind, 'audioGraph')
      assert.equal('time' in staticReview, false)
      const graph = audioGraphReviewSchema.parse(staticReview.audioGraph)
      const plan = compileAudioGraph(cove)
      assert.deepEqual(
        graph.buses.map((x) => x.id),
        plan.buses.map((x) => x.id),
      )
      assert.deepEqual(graph.assets, ['wind', 'bell'])
      assert.deepEqual(
        graph.unused.map((x) => token(x.source)),
        ['echo'],
      )
      assert.deepEqual(graph.unused[0].source.source, ['parts', 5, 'bus', 'id'])
      assert.deepEqual(graph.output.source.source, ['parts', 6, 'bus', 'id'])
      assert.deepEqual(
        graph.output.inputs.map((x) => token(x.source)),
        ['busA', 'air'],
      )
      assert.equal(graph.output.attack, 0.04)
      assert.equal(graph.output.release, 0.09)
      assert.ok(graph.controls.every((c) => c.value === undefined))
      const [wind, bell, sum] = graph.buses
      assert.deepEqual(wind.source.source, ['parts', 0, 'parts', 0, 'id'])
      assert.equal(token(bell.source), 'chimes')
      assert.equal(bell.input.kind, 'sampleSource')
      assert.equal(token(bell.input.source), 'bell')
      assert.equal(bell.input.loop, false)
      assert.equal(sum.input.kind, 'mix')
      assert.deepEqual(
        sum.input.inputs.map((e) => token(e.source)),
        ['chimes', 'air'],
      )
      assert.deepEqual(
        sum.input.inputs.map((e) => e.id),
        ['chimes', 'air'],
      )
      const [filter, first] = wind.stages
      const [panner, second] = sum.stages
      assert.equal(filter.kind, 'lowpass')
      assert.equal(filter.resonanceDb, -3)
      assert.equal(token(filter.source), 'lowpass')
      assert.equal(panner.value.kind, 'constant')
      assert.equal(panner.value.value, -0.6)
      assert.equal(first.value.kind, 'control')
      assert.equal(second.value.kind, 'control')
      assert.equal(first.value.slot, second.value.slot)
      assert.equal(graph.controls[second.value.slot].id, 'volume')
      assert.equal(first.value.tau, 0.025)
      assert.equal(second.value.tau, 0.05)
      assert.equal(token(first.value.source), 'volume')
      assert.equal(token(second.value.source), 'volume')
      assert.notDeepEqual(first.value.source, second.value.source)
      const frame = tools.preview({ ...file, controls: levels })
      if (!frame.ok) assert.fail(JSON.stringify(frame))
      assert.ok(frame.audioGraph)
      assert.deepEqual(
        frame.audioGraph.controls.map((c) => c.value),
        [4500, 0.09],
      )
      assert.equal(frame.outputs, 0)
      assert.equal(frame.time, 0)
      assert.deepEqual(
        audioGraphReviewSchema.parse(JSON.parse(JSON.stringify(frame.audioGraph))),
        frame.audioGraph,
      )
      const again = tools.preview(file)
      assert.ok(again.ok)
      assert.deepEqual(again.audioGraph, staticReview.audioGraph)
      assert.deepEqual(inspect.diagnostics(file), [])
    },
  )
}

test('controls belong to the request, graph diagnostics belong to the original text', () => {
  const file = { name: 'sound.json', format: 'json' as const, text: JSON.stringify(cove) }
  const bad = tools.preview({ ...file, controls: { ...levels, volume: 2 } })
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'audio.range')
  assert.deepEqual(bad.error.path, ['controls', 'volume'])
  assert.deepEqual(bad.locations, [])
  const noInput = tools.preview({ ...file, controls: {} })
  assert.ok(!noInput.ok)
  assert.equal(noInput.error.code, 'audio.missing')
  const wrong = tools.preview({ ...file, text: JSON.stringify({ kind: 'game' }), controls: levels })
  assert.ok(!wrong.ok)
  assert.equal(wrong.error.code, 'review.controls')
  const broken = { ...file, text: file.text.replace('"busA","air"', '"old","air"') }
  const failed = tools.preview({ ...broken, controls: {} })
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'audio.input')
  const [span] = failed.locations
  assert.equal(broken.text.slice(span.start.offset, span.end.offset), '"old"')
  assert.deepEqual(failed.locations, inspect.diagnostics(broken))
})
