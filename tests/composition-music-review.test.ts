import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { seconds, type Output } from '../packages/engine/src/composition'
import {
  music,
  soundtrack,
  stem,
  onOutput,
  crossfade,
  replaceRoute,
  compileSoundtrack,
} from '../packages/engine/src/audio'
import { reviewer } from '../packages/engine/src/review'
import type { SourceSpan } from '../packages/engine/src/authoring'

const route = (target: string) => onOutput('dock', crossfade(target, seconds(2)), 'Pilot')
const theme = music(
  'Deck',
  music('Shore', stem('wind'), stem('water'), route('wind')),
  stem('bell'),
  replaceRoute(route('water')),
  onOutput('ring', crossfade('bell', seconds(1))),
)
const cue = (time: number, name: string, entity = 'Pilot'): Output => ({
  time,
  name,
  entity,
  rule: 'call',
  value: 1,
})
const take = soundtrack(theme, cue(0, 'dock', 'Crew'), cue(1, 'dock'), cue(1.5, 'dock'), cue(2, 'ring'))
const tools = reviewer()
const json = (input: unknown) => ({
  name: 'score.json',
  text: JSON.stringify(input),
  format: 'json' as const,
})
function pick(text: string, span: SourceSpan) {
  return text.slice(span.start.offset, span.end.offset).replaceAll('"', '')
}

for (const format of ['json', 'yaml'] as const) {
  const name = '⚓️.' + format
  const doc = {
    name,
    format,
    text:
      format === 'json' ? json(take).text : '# ⚓️ 소리\r\n' + stringify(take).replaceAll('\n', '\r\n'),
  }
  test(
    format + ' · effective mix links include nested stems, replacement targets and applied outputs only',
    () => {
      const result = tools.validate(doc)
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      assert.equal(result.kind, 'soundtrack')
      assert.ok(result.music)
      const { stems, routes, transitions, duration, frame } = result.music
      assert.equal(frame, undefined)
      assert.equal('time' in result, false)
      assert.equal(duration, 3)
      assert.deepEqual(
        stems.map((s) => pick(doc.text, s.source)),
        ['wind', 'water', 'bell'],
      )
      assert.deepEqual(
        routes.map((r) => [r.id, r.entity, r.target, r.duration, pick(doc.text, r.source)]),
        [
          ['dock', 'Pilot', 'water', 2, 'water'],
          ['ring', undefined, 'bell', 1, 'bell'],
        ],
      )
      assert.deepEqual(routes[0].source.source, ['music', 'parts', 2, 'route', 'fade', 'target'])
      assert.deepEqual(
        transitions.map((t) => [t.output, t.tick, t.length, pick(doc.text, t.source)]),
        [
          [1, 1000000, 2000000, 'dock'],
          [3, 2000000, 1000000, 'ring'],
        ],
      )
      assert.deepEqual(transitions[1].source.source, ['outputs', 3, 'name'])
      assert.equal(transitions[1].source.file, name)
      assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
    },
  )
  test(
    format + ' · interrupted transitions retain both sources and lookups never dispatch game outputs',
    () => {
      const recorded = compileSoundtrack(take)
      for (const through of [0, 1, 1.000001, 1.999999, 2, 2.5000002, 3]) {
        const result = tools.preview({ ...doc, through })
        if (!result.ok) assert.fail(JSON.stringify(result.error))
        assert.deepEqual({ ok: true, value: result.music?.frame }, recorded.read(through))
        assert.equal(result.time, result.music?.frame?.time)
        assert.deepEqual([result.outputs, result.recovered], [0, 0])
        if (result.time === 2.5) {
          for (const [i, expected] of [0.5, 0.5, Math.SQRT1_2].entries())
            assert.ok(Math.abs(result.music!.frame!.gains[i] - expected) < 1e-12)
        }
      }
    },
  )
}

test('a score without events stays on its first live stem and preserves relative source paths', () => {
  const result = tools.preview(json(theme))
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  assert.equal(result.kind, 'music')
  assert.deepEqual(result.music?.stems[0].source.source, ['parts', 0, 'parts', 0, 'id'])
  assert.deepEqual(result.music?.frame, { time: 0, target: 'wind', progress: 1, gains: [1, 0, 0] })
  assert.equal(result.music?.outputs, 0)
})

test('a cut at the same tick keeps both source sites even when the earlier mix is not audible', () => {
  const take = soundtrack(theme, cue(2, 'dock'), cue(2, 'ring'))
  const result = tools.preview({ ...json(take), through: 2 })
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  assert.deepEqual(
    result.music?.transitions.map((t) => t.output),
    [0, 1],
  )
  assert.equal(result.music?.frame?.output, 1)
  assert.equal(result.music?.frame?.target, 'bell')
})

test('a last-tick fade may finish the following day without widening the game clock', () => {
  const doc = json(soundtrack(theme, cue(86400, 'dock')))
  const mid = tools.preview({ ...doc, through: 86401 })
  if (!mid.ok) assert.fail(JSON.stringify(mid.error))
  assert.equal(mid.music?.frame?.progress, 0.5)
  for (const through of [NaN, Infinity, -0.000001, 172800.000001]) {
    const wrong = tools.preview({ ...doc, through })
    assert.ok(!wrong.ok && wrong.error.code === 'review.time')
  }
  const game = tools.preview({ ...json({ kind: 'game' }), through: 86401 })
  assert.ok(!game.ok && game.error.code === 'review.time')
})

test('validation and preview point to the same edited target even inside a recording', () => {
  const input = json(soundtrack(music('Broken', theme, replaceRoute(route('mist')))))
  for (const pass of [tools.validate(input), tools.preview(input)]) {
    if (pass.ok) assert.fail('missing target')
    assert.equal(pass.error.code, 'music.target')
    assert.deepEqual(pass.error.path, ['music', 'parts', 1, 'route', 'fade', 'target'])
    assert.equal(pick(input.text, pass.locations[0]), 'mist')
  }
})

test('navigation ignores cancelled fade ends, keeps the final tail and skips equal launch times', () => {
  const score = music('Port', theme, onOutput('long', crossfade('bell', seconds(7))))
  const doc = json(soundtrack(score, cue(1, 'dock'), cue(2, 'ring'), cue(2, 'long')))
  for (const [through, window] of [
    [0, { nextTick: 1000000 }],
    [1.5, { previousTick: 1000000, nextTick: 2000000 }],
    [2, { previousTick: 1000000, nextTick: 9000000 }],
    [3, { previousTick: 2000000, nextTick: 9000000 }],
    [9, { previousTick: 2000000 }],
  ] as const) {
    const result = tools.preview({ ...doc, through })
    if (!result.ok) assert.fail(result.error.code)
    assert.deepEqual(result.music?.window, window)
  }
})
