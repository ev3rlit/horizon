import { lineIndex } from '../../../src/engine/source-text'
import assert from 'node:assert/strict'
import test from 'node:test'
import { indexLines, pointAt, offsetAt, offsetFor, windowLines } from '../src/model/reading'
test('textarea offsets normalize line endings and preserve UTF-16 columns', () => {
  const index = indexLines('봄\r\n봄🌲\r가을\n')
  assert.deepEqual(index.starts, [0, 2, 6, 9])
  assert.equal(index.length, 9)
  assert.deepEqual(pointAt(index, 5), { line: 2, column: 4 })
  assert.equal(offsetAt(index, '2:4'), 5)
  assert.equal(offsetAt(index, '4'), 9)
  assert.equal(offsetAt(index, ' 3, 2 '), 7)
  for (const invalid of ['-1', '0', '1.5', '5', '1:3', '4:0', '2:5', '', ':', '2+2', '1:1:1']) {
    assert.equal(offsetAt(index, invalid), undefined, invalid)
  }
  for (let i = 0; i <= index.length; i++) {
    const { line, column } = pointAt(index, i)
    assert.equal(offsetAt(index, line + ':' + column), i)
  }
})
test('number gutter only scales with the visible lines', () => {
  const index = indexLines('x\n'.repeat(50000))
  assert.deepEqual(windowLines(index, 0, 0, 20), { first: 1, last: 2 })
  const { first, last } = windowLines(index, 420000.1, 620, 20)
  assert.ok(first <= 21001 && last >= 21032)
  assert.ok(last - first < 36)
  assert.equal(windowLines(index, 999880, 500, 20).last, 50001)
})

test('engine diagnostics in original CRLF text select the same substring after browser normalization', () => {
  const original = '한글🌲\r\nsecond\r\nvalue: m/s2\r\n'
  const locate = lineIndex(original)
  const index = indexLines(original)
  const offset = original.indexOf('m/s2')
  assert.equal(
    original
      .replaceAll('\r\n', '\n')
      .slice(offsetFor(index, locate(offset)), offsetFor(index, locate(offset + 4))),
    'm/s2',
  )
})
