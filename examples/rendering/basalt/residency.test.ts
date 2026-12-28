import assert from 'node:assert/strict'
import { test } from 'node:test'
import { farSpace } from '@everlight/rendering/host'
import { directory, resident, uploadRanges } from './residency'
import { selection, layers } from './geometry'
import { survey, vantage } from './island'

function apply(previous: Float32Array | undefined, next: Float32Array) {
  const mirror = new Float32Array(next.length)
  if (previous) mirror.set(previous.subarray(0, next.length))
  let bytes = 0
  for (const { start, end } of uploadRanges(previous, next)) {
    assert.ok(start >= 0 && end <= next.length && start < end && start % 8 === 0 && end % 8 === 0)
    const slice = next.subarray(start, end)
    mirror.set(slice, start)
    bytes += slice.byteLength
  }
  assert.deepEqual(mirror, next)
  return bytes
}

test('fixed capacity uploads reconstruct the current draw from the last successful submission', () => {
  const a = new Float32Array(240).fill(1)
  const b = a.slice()
  b[1] = 2
  const c = new Float32Array(248).fill(1)
  c[7] = 3
  c[245] = 4
  assert.equal(apply(undefined, a), a.byteLength)
  assert.equal(apply(a, a.slice()), 0)
  assert.equal(apply(a, b), 32)
  assert.equal(apply(a, c), 64)
  assert.equal(apply(b, c), 64)
  assert.equal(apply(c, c.slice(0, 104)), 0)
  assert.equal(apply(b, new Float32Array()), 0)
  assert.equal(apply(undefined, c), c.byteLength)
})

test('dense slots survive shrinking, re-entry, zero visible pages and changed traversal order', () => {
  const pages = Array.from({ length: 23 }, (_, i) =>
    Float32Array.from({ length: 8 * (1 + (i % 4)) }, (_, n) => i * 100 + n),
  )
  const pool = resident(directory(pages))
  let last: Float32Array = new Float32Array()
  for (let k = 0; k < 58; k++) {
    const selected = pages.map((_, i) => i).filter((i) => k % 8 !== 0 && (i * 11 + k * 2) % 13 < 10)
    if (k % 2) selected.reverse()
    const expected = selected.flatMap((id) => Array.from(pages[id])).sort((a, b) => a - b)
    for (const id of selected) pool.include(id)
    const before = last.slice()
    const next = pool.pack()
    assert.deepEqual(
      Array.from(next).sort((a, b) => a - b),
      expected,
    )
    assert.deepEqual(last, before)
    apply(last, next)
    last = next
  }
})

test('D22 keeps all visible records during a turn and transfers only the changed slots', () => {
  const island = survey()
  const select = selection(island)
  const pose = { ...vantage(1), x: 0, z: 0, yaw: 0, pitch: 0.027 }
  const first = select.update(pose)
  assert.equal(select.update({ ...pose, yaw: 0.005 }), first)
  const moved = { ...pose, yaw: 0.04 }
  const next = select.update(moved)
  // A cold traversal also models the old, packed-in-tile-order arrangement.
  const cold = selection(island).update(moved)
  let total = 0,
    delta = 0,
    linear = 0
  for (const key of layers) {
    const rows = (buffer: Float32Array) => {
      const values = []
      for (let i = 0; i < buffer.length; i += 8)
        values.push(Buffer.from(buffer.buffer, buffer.byteOffset + 4 * i, 32).toString('hex'))
      return values.sort()
    }
    assert.deepEqual(rows(next[key]), rows(cold[key]), key)
    total += next[key].byteLength
    delta += apply(first[key], next[key])
    for (const r of farSpace.changedWords(first[key], cold[key], 96, 8)) linear += 4 * (r.end - r.start)
  }
  assert.ok(delta > 0 && delta * 4 < linear && linear <= total)
  console.log({ total, linear, delta })
})
