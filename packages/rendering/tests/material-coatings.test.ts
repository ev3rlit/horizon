import assert from 'node:assert/strict'
import test from 'node:test'
import { compileMaterialCoats, type MaterialCoat } from '@everlight/rendering/material'

const rim: MaterialCoat = {
  top: 'oxide',
  amount: 0.7,
  follow: 0.4,
  strokes: [
    {
      points: [
        [0, 0],
        [1, 0],
      ],
      radius: 0.25,
      value: 1,
    },
  ],
}
test('local coat stacks preserve order and reuse only equivalent coverage planes', () => {
  const top = { ...rim, top: 'alloy', amount: 1, follow: 0 }
  const blended = { ...top, filters: [{ kind: 'blur', radius: 2 } as const] }
  const data = { frame: [rim, top], pin: [structuredClone(top), blended], clean: [] }
  const a = compileMaterialCoats(data, ['alloy', 'oxide'], 16)
  assert.deepEqual(a, compileMaterialCoats(JSON.parse(JSON.stringify(data)), ['alloy', 'oxide'], 16))
  assert.equal(a.planes.length, 2)
  assert.deepEqual(a.stacks.frame, [
    { mask: 0, top: 1, amount: 0.7, follow: 0.4 },
    { mask: 0, top: 0, amount: 1, follow: 0 },
  ])
  assert.deepEqual(
    a.stacks.pin.map((row) => row.mask),
    [0, 1],
  )
  assert.deepEqual(a.stacks.clean, [])
  assert.equal(a.planes[0][8], 255)
  assert.equal(a.planes[0][128], 0)
  assert.notDeepEqual(a.planes[0], a.planes[1])
})
test('missing sources, duplicates, invalid masks and unbounded strengths are rejected', () => {
  assert.throws(() => compileMaterialCoats({ frame: [rim] }, ['ink']), /Missing coating source/)
  assert.throws(() => compileMaterialCoats({ frame: [rim] }, ['oxide', 'oxide']), /unique/)
  for (const patch of [
    { amount: 1.01 },
    { follow: -1 },
    { amount: NaN },
    { strokes: [{ points: [], value: 1, radius: 0.2 }] },
  ])
    assert.throws(() => compileMaterialCoats({ frame: [{ ...rim, ...patch }] }, ['oxide']))
  assert.throws(() => compileMaterialCoats({}, [], 0))
})
