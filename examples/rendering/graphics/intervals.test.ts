import { test } from 'node:test'
import assert from 'node:assert/strict'
import { intervals } from './intervals'

const pass = (label: string, begin: number, end: number) => ({
  label,
  begin,
  end,
  milliseconds: end - begin,
})

test('nested, disjoint, tied and repeated pass endings partition the measured union', () => {
  const { union, overlap, gaps } = intervals([
    pass('a', 0, 6),
    pass('b', 1, 3),
    pass('a', 4, 7),
    pass('c', 8, 9),
    pass('d', 8, 9),
    { label: 'empty', begin: 0, end: 0, milliseconds: null },
  ])
  assert.equal(union, 8)
  assert.equal(overlap, 5)
  assert.deepEqual(
    [...gaps],
    [
      ['b', 3],
      ['a', 4],
      ['(simultaneous)', 1],
    ],
  )
  assert.throws(() => intervals([pass('bad', 4, 3)]), /Invalid interval/)
  assert.throws(() => intervals([]), /Missing/)
})
