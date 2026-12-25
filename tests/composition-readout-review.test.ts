import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import { declarationWriter } from '../src/engine/authoring'
import {
  inspector,
  readout,
  valueAt,
  removeReadout,
  replaceReadout,
  surfaceInspector,
} from '../src/engine/inspection'
import { selectionOffsets } from '../examples/studio/app/declaration-file'
import { reviewRows } from '../examples/studio/app/inspect-rows'

const data = {
  lattice: {
    space: { id: 'Deck', unit: 'm' },
    x: { count: 2, min: 0, max: 2 },
    z: { count: 2, min: 0, max: 4 },
  },
  bounds: { unit: 'm', min: 0, max: 1 },
  filter: 'linear',
  edge: 'reject',
  radius: { unit: 'm', value: 0.5 },
}
for (const format of ['json', 'yaml'] as const) {
  const read = (value: unknown) => {
    const source = declarationWriter(format)(value)
    if (!source.ok) assert.fail(JSON.stringify(source.error))
    const tool = { name: 'terrain.inspector.' + format, text: source.value, format }
    const result = reviewRows({ tool, input: data })
    assert.deepEqual(structuredClone(result), result)
    return {
      result,
      select: ({ start, end }: { start: { offset: number }; end: { offset: number } }) =>
        tool.text.slice(start.offset, end.offset),
    }
  }
  test(
    format + ' · a replacement points back to its input readout and the original surface definition',
    () => {
      const radius = readout('radius', '🧭 간격', valueAt('radius', 'value'), ' m')
      const { result, select } = read(
        inspector('Dock', surfaceInspector(), removeReadout('grid'), replaceReadout(radius)),
      )
      if (!result.ok) assert.fail(result.error.code)
      assert.equal(result.id, 'Dock')
      assert.equal(result.values.length, 7)
      assert.equal(result.values.at(-1)?.value, '0.5 m')
      const edit = result.steps.at(-1)!
      assert.match(select(edit.source), /🧭 간격/)
      assert.ok(edit.previous)
      assert.match(select(edit.previous), /표본 반경/)
      assert.equal(edit.previous.file, 'terrain.inspector.' + format)
      assert.match(select(result.steps.at(-2)!.previous!), /격자/)
    },
  )
  test(format + ' · a mismatched inspector links directly to the missing input selector', () => {
    const { result, select } = read(
      inspector('Wrong', readout('station', '현재 온도', valueAt('bounds', 'temperature'))),
    )
    if (result.ok) assert.fail('a bad selector was accepted')
    assert.equal(result.error.code, 'inspector.missing')
    assert.equal(select(result.locations[0]).replace(/"/g, ''), 'temperature')
    assert.ok(!('values' in result))
    const invalid = reviewRows({ tool: { name: 'broken', format, text: '[' }, input: data })
    assert.ok(!invalid.ok)
    assert.equal(invalid.locations[0].match, 'syntax')
  })
}

test('The built-in panel is editable and can travel through a YAML serializer without aliases', () => {
  const source = surfaceInspector()
  const result = reviewRows({
    tool: { name: 'stock.inspector.yaml', format: 'yaml', text: stringify(source) },
    input: data,
  })
  if (!result.ok) assert.fail(result.error.message ?? result.error.code)
  assert.equal(result.values.length, 8)
})

test('CRLF source positions agree with the visible selection after newline normalization', () => {
  const doc = inspector(
    'Deck',
    surfaceInspector(),
    replaceReadout(readout('radius', '🧭 발판 간격', valueAt('radius', 'value'))),
  )
  const text = stringify(doc).replaceAll('\n', '\r\n')
  const result = reviewRows({ tool: { format: 'yaml', name: 'new.inspector.yaml', text }, input: data })
  if (!result.ok) assert.fail(result.error.code)
  const where = result.steps.at(-1)!.source
  const plain = text.replaceAll('\r\n', '\n')
  const raw = text.slice(where.start.offset, where.end.offset).replaceAll('\r\n', '\n')
  assert.notEqual(plain.slice(where.start.offset, where.end.offset), raw)
  const { start, end } = selectionOffsets(text, where)
  assert.equal(plain.slice(start, end), raw)
})
