import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import {
  at,
  component,
  cue,
  emit,
  entity,
  event,
  fail,
  game,
  matching,
  system,
  onError,
  parallel,
  recover,
  ref,
  reject,
  rule,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { trials, trial, compileTrials, until } from '../packages/engine/src/trials'
import { asset, chunk, grid, meters, streaming } from '../packages/engine/src/streaming'
import { reviewer, type DeclarationText } from '../packages/engine/src/review'
import { languageTools } from '../packages/engine/src/language'
import { reviewSource } from '../works/review'

const editor = reviewer()
const language = languageTools()
const coast = game(
  entity(
    'Harbor',
    component('stock', 2),
    rule('open', when(at(seconds(0)), emit('bell'))),
    rule(
      'delay',
      when(at(seconds(1)), recover(reject('ferry.late'), onError('ferry.late', emit('hail')))),
    ),
    rule(
      'closed',
      when(event('dock'), recover(reject('gate.closed'), onError('gate.closed', fail('key.missing')))),
    ),
  ),
)
const chart = trials(
  coast,
  ref('Harbor', 'stock'),
  trial('calm', { through: 0.25 }),
  trial('rough', { through: 4, inputs: [cue(seconds(1), 'dock')] }),
)
function file(doc: unknown, format: 'json' | 'yaml' = 'json'): DeclarationText {
  return {
    name: 'harbor.' + format,
    format,
    text:
      format === 'json'
        ? JSON.stringify(doc, null, 2)
        : '# ⚓ 정박 🌦\r\n' + stringify(doc, { aliasDuplicateObjects: false }).replaceAll('\n', '\r\n'),
  }
}
function failure(doc: DeclarationText, expected: string, through?: number) {
  const result = editor.preview({ ...doc, through })
  assert.deepEqual(result, reviewSource({ ...doc, through }))
  if (result.ok) assert.fail('expected ' + expected)
  assert.equal(result.error.code, expected)
  return {
    error: result.error,
    locations: result.locations,
    picks: result.locations.map(({ start, end }) => {
      const selection = doc.text.slice(start.offset, end.offset)
      return doc.format === 'json'
        ? JSON.parse(selection)
        : parse(' '.repeat(start.column - 1) + selection)
    }),
  }
}

test('Static validation checks the whole study without running it. Preview clips each route independently', () => {
  const doc = file(chart)
  const expected = { ok: true, kind: 'trials', entities: 1, rules: 3, trials: { runs: 2, signals: 1 } }
  assert.deepEqual(editor.validate(doc), expected)
  assert.deepEqual(language.diagnostics(doc), [])
  const short = editor.preview({ ...doc, through: 0.75 })
  assert.deepEqual(short, { ...expected, time: 0.75, outputs: 2, recovered: 0 })
  const safe = file({ ...chart, runs: [chart.runs[0], trial('long', { through: 2 })] })
  const entire = { ...expected, time: 2, outputs: 3, recovered: 1 }
  assert.deepEqual(editor.preview(safe), entire)
  assert.deepEqual(editor.preview({ ...safe, through: 10 }), entire)
  assert.deepEqual(editor.preview({ ...doc, through: 0 }), {
    ...expected,
    time: 0,
    outputs: 2,
    recovered: 0,
  })
  assert.deepEqual(editor.validate(doc), expected)
})
test('A failed input locates its own delivery, then its shared rule and cause in JSON and YAML', () => {
  for (const fmt of ['json', 'yaml'] as const) {
    const result = failure(file(chart, fmt), 'trial.unhandled')
    assert.equal(result.error.context.trial, 'rough')
    assert.equal(result.error.kind, 'failure')
    assert.deepEqual(
      result.locations.map((x) => [x.code, x.parent]),
      [
        ['trial.unhandled', undefined],
        ['key.missing', 0],
        ['gate.closed', 1],
      ],
    )
    assert.deepEqual(result.locations[0].source, ['runs', 1, 'recording', 'inputs', 0])
    assert.deepEqual(result.picks[0], chart.runs[1].recording.inputs[0])
    assert.deepEqual(
      result.picks.slice(1).map((x) => x.code),
      ['key.missing', 'gate.closed'],
    )
    assert.ok(result.locations.slice(1).every((x) => x.source[0] === 'game'))
  }
})
test('Dense capture failure remains in its own row. A timer scheduled before the next delivery selects the trial, not an unrelated command', () => {
  const dense = trials(coast, ref('Harbor', 'stock'), trial('busy', { through: 0.1, step: 0.000001 }))
  const stopped = failure(file(dense), 'trial.captureLimit')
  assert.deepEqual(stopped.locations[0].source, ['runs', 0])
  const interrupted = trials(
    game(
      entity(
        'Port',
        component('x', 1),
        when(event('later'), emit('bell')),
        when(at(seconds(0)), reject('tide.low')),
      ),
    ),
    ref('Port', 'x'),
    trial('early', { through: 1, inputs: [cue(seconds(1), 'later')] }),
  )
  const timer = failure(file(interrupted), 'trial.unhandled')
  assert.deepEqual(timer.locations[0].source, ['runs', 0])
  assert.equal(timer.error.kind, 'rejection')
  assert.equal(timer.error.cause?.code, 'tide.low')
})
const survey = streaming(
  'Route',
  grid(meters(16), 1),
  chunk('west', -2, 0, coast),
  chunk('remote', 20, 17, asset('mountain')),
  chunk('east', 2, 0, coast),
)
test('A manifest reports deferred assets and previews each inline cell without opening a store or loading assets', () => {
  const expected = {
    ok: true,
    kind: 'streaming',
    entities: 2,
    rules: 6,
    streaming: { chunks: 3, inline: 2, bodies: 0, deferred: [{ chunk: 'remote', asset: 'mountain' }] },
  }
  for (const format of ['json', 'yaml'] as const) {
    const doc = file(survey, format)
    assert.deepEqual(editor.validate(doc), expected)
    assert.deepEqual(language.diagnostics(doc), [])
    assert.deepEqual(editor.preview(doc), { ...expected, time: 0, outputs: 2, recovered: 0 })
    assert.deepEqual(editor.preview({ ...doc, through: 1 }), {
      ...expected,
      time: 1,
      outputs: 4,
      recovered: 2,
    })
  }
})
test('Cell preview points parallel branches and nested recovery at the failing cell even with identical rule paths in another cell', () => {
  const broken = game(
    entity(
      'Harbor',
      component('stock', 2),
      rule(
        'open',
        when(
          at(seconds(0)),
          recover(
            parallel(reject('gate.closed'), fail('ship.lost')),
            onError('parallel.failed', fail('key.missing')),
          ),
        ),
      ),
    ),
  )
  const draft = streaming(
    'Route',
    grid(meters(8)),
    chunk('good', 0, 0, coast),
    chunk('bad', 1, 0, broken),
  )
  for (const fmt of ['json', 'yaml'] as const) {
    const doc = file(draft, fmt)
    assert.equal(editor.validate(doc).ok, true)
    const { locations, error } = failure(doc, 'stream.unhandled')
    assert.equal(error.context.chunk, 'bad')
    assert.deepEqual(
      locations.map((x) => x.code),
      ['stream.unhandled', 'key.missing', 'parallel.failed', 'gate.closed', 'ship.lost'],
    )
    assert.deepEqual(
      locations.map((x) => x.parent),
      [undefined, 0, 1, 2, 2],
    )
    for (const x of locations.slice(1)) {
      assert.deepEqual(x.source.slice(0, 3), ['chunks', 1, 'source'])
      assert.equal(x.match, 'exact')
    }
  }
})
test('Language diagnostics and preview find a duplicate cell or an unknown signal at the same location. Recording and report files have their own schemas', () => {
  for (const [raw, code, source] of [
    [
      { ...survey, chunks: [survey.chunks[0], { ...survey.chunks[2], x: -2 }] },
      'stream.occupied',
      ['chunks', 1],
    ],
    [{ ...chart, signals: [ref('Ghost', 'stock')] }, 'trial.signal', ['signals', 0]],
  ] as const) {
    const doc = file(raw, 'yaml')
    const { locations } = failure(doc, code)
    assert.deepEqual(locations, language.diagnostics(doc))
    assert.deepEqual(locations[0].source, source)
  }
  const runs = compileTrials(chart).run()
  if (!runs.ok) assert.fail()
  assert.deepEqual(language.diagnostics(file(runs.value)), [])
  assert.deepEqual(language.diagnostics(file(chart.runs[1].recording)), [])
  const wrong = language.diagnostics(file({ through: 3, step: 0 }))
  assert.deepEqual(wrong[0].path, ['step'])
})
test('Completion follows the selected recording or grid, without offering game root fields', () => {
  for (const [sample, key, format] of [
    ['{"kind":"trials","runs":[{"recording":{"th|":3}}]}', 'through', 'json'],
    ['kind: streaming\ngrid:\n  rad|', 'radius', 'yaml'],
    ['kind: trials\nruns:\n  - recording:\n      sam|', 'samples', 'yaml'],
  ] as const) {
    const result = language.complete(
      { format, name: 'harbor.' + format, text: sample.replace('|', '') },
      sample.indexOf('|'),
    )
    if (!result.ok) assert.fail(result.error.code)
    assert.deepEqual(
      result.value.map((x) => x.label),
      [key],
    )
  }
})

test('Trial completions propose signals and input routes linked in the same embedded game', () => {
  const yard = game(
    ...coast.entities,
    entity('Ferry', component('cargo', 0), when(event('sail'), emit('sails'))),
    system('Receive', matching('cargo'), when(event('load'), emit('loaded'))),
  )
  const source = trials(
    yard,
    ref('Harbor', 'stock'),
    trial('inspect', { through: 1, inputs: [cue(seconds(1), 'sail', 1, 'Ferry')] }),
  )
  for (const format of ['json', 'yaml'] as const) {
    function options(replace: (ir: typeof source) => void) {
      const draft = structuredClone(source)
      replace(draft)
      const doc = file(draft, format)
      const result = language.complete(doc, doc.text.indexOf('FlagHere'))
      if (!result.ok) assert.fail(result.error.code)
      return result.value.map((x) => x.label)
    }
    assert.deepEqual(
      options((d) => {
        d.signals[0].entity = 'FlagHere'
      }),
      ['Harbor'],
    )
    assert.deepEqual(
      options((d) => {
        d.signals[0].component = 'FlagHere'
      }),
      ['stock'],
    )
    assert.deepEqual(
      options((d) => {
        d.runs[0].recording.inputs[0].entity = 'FlagHere'
      }),
      ['Ferry'],
    )
    assert.deepEqual(
      options((d) => {
        d.runs[0].recording.inputs[0].event = 'FlagHere'
      }),
      ['sail', 'load'],
    )
  }
})

test('Trimming is immutable and composable and retains future input validation', () => {
  const clip = until(seconds(0.5))
  const clipped = clip(chart)
  assert.deepEqual(clip(until(seconds(3))(chart)), until(seconds(3))(clipped))
  assert.deepEqual(
    clipped.runs.map((x) => x.recording.through),
    [0.25, 0.5],
  )
  assert.deepEqual(clipped.runs[1].recording.inputs, chart.runs[1].recording.inputs)
  assert.equal(chart.runs[1].recording.through, 4)
  const bad = structuredClone(chart)
  bad.runs[1].recording.inputs[0].event = 'absent'
  const { locations } = failure(file(bad), 'input.event', 0.5)
  assert.deepEqual(locations[0].source, ['runs', 1, 'recording', 'inputs', 0])
})
test('Inline body completion stays within the referenced cell. Deferred assets have no fabricated local names', () => {
  for (const [index, expected] of [
    [0, ['Harbor']],
    [1, []],
  ] as const) {
    const draft = structuredClone(survey)
    const raw = {
      ...draft,
      chunks: draft.chunks.map((row, i) =>
        i === index ? { ...row, bodies: [{ kind: 'sphere', entity: 'FlagHere' }] } : row,
      ),
    }
    const doc = file(raw)
    const result = language.complete(doc, doc.text.indexOf('FlagHere'))
    if (!result.ok) assert.fail(result.error.code)
    assert.deepEqual(
      result.value.map((x) => x.label),
      expected,
    )
  }
})
test('The triggering input is selected when multiple commands share the same tick', () => {
  const port = game(
    entity(
      'Port',
      component('x', 1),
      when(event('ring'), emit('bell')),
      when(event('wait'), reject('pier.wait')),
    ),
  )
  const doc = file(
    trials(
      port,
      ref('Port', 'x'),
      trial('busy', {
        through: 0,
        inputs: [cue(seconds(0), 'ring', 1), cue(seconds(0), 'wait', 2), cue(seconds(0), 'ring', 3)],
      }),
    ),
  )
  const { locations, picks } = failure(doc, 'trial.unhandled')
  assert.deepEqual(locations[0].source, ['runs', 0, 'recording', 'inputs', 1])
  assert.equal(picks[0].value, 2)
})
