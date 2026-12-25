import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter, declarationSource } from '../packages/engine/src/authoring'
import { issue, ok, err, type Result, type SourcePath } from '../packages/engine/src/composition'
import {
  inspector,
  inspectorResult,
  readout,
  valueAt,
  labels,
  replaceReadout,
  removeReadout,
  compileInspector,
  compileInspectorResult,
  fieldInspector,
  surfaceInspector,
  type Inspector,
} from '../packages/engine/src/inspection'
import {
  compileSurface,
  surface,
  scalarField,
  space,
  lattice,
  axis,
  inspectSurface,
} from '../packages/engine/src/field'
import { quantity } from '../packages/engine/src/units'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code)
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const deck = space('Deck', 'm')
const incline = scalarField(lattice(deck, axis(0, 4, 2), axis(0, 2, 2)), 'm', [0, 1, 0, 1])
const summary = inspectSurface(compileSurface(surface(incline, quantity('m', 0.25))))
const legend = readout('frame', '측량 기준', valueAt('lattice', 'space', 'id'))
const base = inspector('Survey', legend, readout('grid', '칸', valueAt('lattice', 'x', 'count')))
const radius = readout('distance', '반경', valueAt('radius', 'value'), ' ', valueAt('radius', 'unit'))
const title = readout(
  'frame',
  '현장',
  valueAt('lattice', 'space', 'id'),
  ' · ',
  valueAt('lattice', 'space', 'unit'),
)
const tune = [replaceReadout(title), removeReadout('grid'), radius]
const detailed = inspector('Landing', base, tune)
test('Nested inspector changes preserve the source panel, field order and provenance of replacements and removals', () => {
  const before = structuredClone(base)
  assert.deepEqual(value(inspectorResult('Landing', ok(base), ok(tune))), detailed)
  const failed = err(issue('preset.missing', { path: ['tools', 1] }))
  assert.deepEqual(inspectorResult('Landing', base, failed), failed)
  const layout = compileInspector(detailed)
  assert.deepEqual(
    layout.rows.map((x) => [x.id, x.source]),
    [
      ['frame', ['parts', 1, 'row']],
      ['distance', ['parts', 3]],
    ],
  )
  assert.deepEqual(layout.rows[0].reads, [
    ['lattice', 'space', 'id'],
    ['lattice', 'space', 'unit'],
  ])
  assert.deepEqual(layout.steps, [
    { kind: 'add', id: 'frame', source: ['parts', 0, 'parts', 0] },
    { kind: 'add', id: 'grid', source: ['parts', 0, 'parts', 1] },
    { kind: 'replace', id: 'frame', source: ['parts', 1], previous: ['parts', 0, 'parts', 0] },
    { kind: 'remove', id: 'grid', source: ['parts', 2], previous: ['parts', 0, 'parts', 1] },
    { kind: 'add', id: 'distance', source: ['parts', 3] },
  ])
  const expected = [
    { id: 'frame', label: '현장', value: 'Deck · m' },
    { id: 'distance', label: '반경', value: '0.25 m' },
  ]
  assert.deepEqual(value(layout.read(summary)), expected)
  const again = inspector(
    'Long',
    layout.ir,
    readout('edge', '경계', labels(valueAt('edge'), { reject: '거부', clamp: '경계값' })),
  )
  assert.deepEqual(value(compileInspector(again).read(summary)), [
    ...expected,
    { id: 'edge', label: '경계', value: '거부' },
  ])
  assert.deepEqual(base, before)
  assert.equal(Object.isFrozen(base), false)
  assert.equal(Object.isFrozen(layout.steps[2].source), true)
  assert.deepEqual(value(compileInspector(base).read(summary)), [
    { id: 'frame', label: '측량 기준', value: 'Deck' },
    { id: 'grid', label: '칸', value: '2' },
  ])
})
for (const format of ['json', 'yaml'] as const) {
  const round = (data: unknown) =>
    declarationSource(value(declarationWriter(format)(data)), format, 'survey.inspector.' + format)
  test(
    format +
      ' · built-in field and surface panels use the same public edits and selectors as an authored report',
    () => {
      const builtIn = surfaceInspector()
      assert.deepEqual(builtIn.parts[0], fieldInspector())
      const input = value(round(builtIn).read())
      assert.deepEqual(input, builtIn)
      const plan = value(compileInspectorResult(input))
      assert.deepEqual(
        value(plan.read(summary)).map((x) => x.value),
        ['Deck · m', '2 × 2', '0 ~ 4 m', '0 ~ 2 m', '0 ~ 1 m', '쌍선형', '거부', '0.25 m'],
      )
      const fieldTool = inspector(
        'Climate',
        fieldInspector(),
        removeReadout('grid'),
        replaceReadout(title),
      )
      const room = { ...summary, bounds: { unit: 'degC', min: -5, max: 15 } }
      assert.deepEqual(
        value(compileInspector(fieldTool).read(room)).map((x) => x.value),
        ['Deck · m', '0 ~ 4 m', '0 ~ 2 m', '-5 ~ 15 °C', '쌍선형', '거부'],
      )
      assert.equal(JSON.stringify(builtIn).includes('"Deck"'), false)
    },
  )
  test(
    format +
      ' · incomplete operations and missing source values point at the exact composing instruction',
    () => {
      for (const [tool, code, path] of [
        [inspector('Outer', base, legend), 'inspector.duplicate', ['parts', 1, 'id']],
        [
          inspector('Outer', base, replaceReadout(radius)),
          'inspector.unknown',
          ['parts', 1, 'row', 'id'],
        ],
        [inspector('Outer', base, removeReadout('speed')), 'inspector.unknown', ['parts', 1, 'id']],
      ] as const) {
        const doc = round(tool)
        const error = fault(compileInspectorResult(value(doc.read())), code, [...path])
        assert.equal(doc.diagnose(error)[0].match, 'exact')
      }
      const doc = round(detailed)
      const plan = compileInspector(value(doc.read()))
      const error = fault(plan.read({ ...summary, radius: { unit: 'm' } }), 'inspector.missing', [
        'parts',
        3,
        'content',
        0,
        'path',
        1,
      ])
      assert.deepEqual(error.context.input, ['radius', 'value'])
      assert.equal(doc.diagnose(error)[0].match, 'exact')
      assert.equal(value(plan.read(summary))[1].value, '0.25 m')
    },
  )
}
test('Only finite data leaves may be displayed. Accessors and inherited values are never executed', () => {
  const view = (...p: (string | number)[]) =>
    compileInspector(inspector('Replay', readout('first', '시각', valueAt(...p))))
  const frames = { frames: [{ tick: 0, paused: false, name: '계곡' }] }
  assert.equal(value(view('frames', 0, 'paused').read(frames))[0].value, 'false')
  assert.equal(value(view('frames', 0, 'tick').read(frames))[0].value, '0')
  const prefix = ['parts', 0, 'content', 0]
  fault(view('frames', 0).read(frames), 'inspector.scalar', prefix)
  fault(view('frames', 'length').read(frames), 'inspector.missing', [...prefix, 'path', 1])
  fault(view('constructor').read({}), 'inspector.missing', [...prefix, 'path', 0])
  let seen = false
  const plan = view('speed')
  assert.equal(
    plan.read(
      Object.defineProperty({}, 'speed', {
        get() {
          seen = true
          return 8
        },
      }),
    ).ok,
    false,
  )
  assert.equal(plan.read({ speed: Infinity }).ok, false)
  assert.equal(seen, false)
  const invalid: Inspector = inspector('Loop', legend)
  invalid.parts.push(invalid)
  assert.equal(compileInspectorResult(invalid).ok, false)
})

test('Removing a replacement and reinserting its ID appends it, preserving its intermediate origin', () => {
  const swapped = inspector('Swap', base, replaceReadout(title))
  const selection = inspector('View', swapped, removeReadout('frame'), legend)
  const plan = compileInspector(selection)
  assert.deepEqual(
    plan.rows.map((row) => row.id),
    ['grid', 'frame'],
  )
  assert.deepEqual(plan.steps[3].previous, ['parts', 0, 'parts', 1, 'row'])
  assert.deepEqual(plan.rows[1].source, ['parts', 2])
  assert.deepEqual(
    value(plan.read(summary)).map((row) => row.value),
    ['2', 'Deck'],
  )
})
test('The text budget is shared by all rows and is restored after failure', () => {
  const plan = compileInspector(
    inspector('Log', readout('first', '원문', valueAt('log')), readout('copy', '사본', valueAt('log'))),
  )
  fault(plan.read({ log: 'x'.repeat(131073) }), 'inspector.size', ['parts', 1, 'content', 0])
  assert.equal(value(plan.read({ log: 'x'.repeat(131072) }))[1].value.length, 131072)
  const symbol = labels(labels(valueAt('unit'), { degC: '°C' }), { m: '미터' })
  const units = compileInspector(inspector('Units', readout('value', '단위', symbol)))
  assert.equal(value(units.read({ unit: 'constructor' }))[0].value, 'constructor')
  assert.equal(value(units.read({ unit: 'degC' }))[0].value, '°C')
  assert.equal(value(units.read({ unit: null }))[0].value, 'null')
})

test('All edit sequences on two row IDs agree with an ordered list and resolve back to the input', () => {
  // 6^4 combinations, including the first failing operation in each invalid program.
  const initial = [readout('A', 'a', 'a'), readout('B', 'b', 'b')]
  const tree = (n: number) => {
    let code = n
    return Array.from({ length: 4 }, (_, i) => {
      const step = code % 6
      code = Math.floor(code / 6)
      const id = step % 2 === 0 ? 'A' : 'B'
      const entry = readout(id, 'turn' + i, String(i))
      return step < 2 ? entry : step < 4 ? replaceReadout(entry) : removeReadout(id)
    })
  }
  let successful = 0
  for (let i = 0; i < 6 ** 4; i++) {
    const steps = tree(i)
    const tool = inspector('Final', inspector('Start', initial), inspector('Edits', steps))
    const current = initial.slice()
    let failure = ''
    let index = 0
    for (const step of steps) {
      const id = step.kind === 'replaceReadout' ? step.row.id : step.id
      const active = current.findIndex((item) => item.id === id)
      if (step.kind === 'readout') {
        if (active >= 0) {
          failure = 'inspector.duplicate'
          break
        }
        current.push(step)
      } else {
        if (active < 0) {
          failure = 'inspector.unknown'
          break
        }
        if (step.kind === 'removeReadout') current.splice(active, 1)
        else current[active] = step.row
      }
      index++
    }
    const plan = compileInspectorResult(tool)
    if (failure) {
      assert.ok(!plan.ok)
      assert.equal(plan.error.code, failure)
      assert.deepEqual(plan.error.path.slice(0, 4), ['parts', 1, 'parts', index])
      continue
    }
    successful++
    const compiled = value(plan)
    const paths = compiled.rows.map((row) =>
      row.source.reduce<unknown>((part, key) => Reflect.get(part as object, key), tool),
    )
    assert.deepEqual(paths, current)
    assert.deepEqual(
      value(compiled.read({})),
      current.map((row) => ({ id: row.id, label: row.label, value: row.content[0] })),
    )
  }
  assert.ok(successful > 50)
})
