import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as representation from '@everlight/rendering/representation'

function target(length: number) {
  const memory = new Uint32Array(length)
  const callbacks: (() => void)[] = []
  const writes: number[] = []
  let generation = 1
  return {
    memory,
    writes,
    generation: () => generation,
    replace() {
      generation++
      memory.fill(0)
    },
    writeBuffer(id: string, offset: number, bytes: ArrayBufferView) {
      assert.equal(id, 'grove')
      assert.equal(offset % 4, 0)
      assert.equal(bytes.byteLength % 4, 0)
      memory.set(new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4), offset / 4)
      writes.push(bytes.byteLength)
    },
    afterSubmit: (fn: () => void) => callbacks.push(fn),
    accept: () => callbacks.splice(0).forEach((fn) => fn()),
  }
}

test('instance pages | arbitrary removals and insertions preserve a dense permutation without duplicate slots', () => {
  const dst = target(4096)
  const set = representation.instanceBuffer({ buffer: 'grove', words: 2, capacity: 2048 })
  const pages = Array.from({ length: 49 }, (_, i) => {
    const a = Array.from({ length: (i * 29) % 64 }, (_, j) => i * 100 + j)
    const words = new Uint32Array(a.flatMap((n) => [n, ~n]))
    const page = representation.instancePage(words, 2)
    words.fill(0)
    return { page, a }
  })
  let state = 33
  for (let k = 0; k < 80; k++) {
    const list = pages.filter(() => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return (state & 0xc0000000) !== 0
    })
    const count = set.write(
      dst,
      list.map((p) => p.page),
    )
    dst.accept()
    const expected = list.flatMap((p) => p.a)
    const actual = []
    assert.equal(count, expected.length)
    for (let i = 0; i < count; i++) {
      const id = dst.memory[2 * i]
      assert.equal(dst.memory[2 * i + 1], ~id >>> 0)
      actual.push(id)
    }
    assert.deepEqual(
      actual.sort((a, b) => a - b),
      expected,
    )
    const before = dst.writes.length
    set.write(
      dst,
      list.reverse().map((p) => p.page),
    )
    dst.accept()
    assert.equal(dst.writes.length, before)
  }
})

test('instance pages | bit patterns, empty sets, storage replacement and rejected submissions', () => {
  const set = representation.instanceBuffer({ buffer: 'grove', words: 2, capacity: 1000 })
  const a = representation.instancePage(
    new Float32Array(new Uint32Array([0x80000000, 0x7fc00037]).buffer),
    2,
  )
  const b = representation.instancePage(new Uint32Array([12, 94]), 2)
  const dst = target(2000)
  assert.equal(set.write(dst, [a]), 1)
  dst.accept()
  assert.deepEqual([...dst.memory.slice(0, 2)], [0x80000000, 0x7fc00037])
  assert.equal(set.write(dst, [b]), 1)
  // The first callback has deliberately not run. The next attempted frame
  // must re-publish the same bytes even if selection itself did not change.
  set.write(dst, [b])
  assert.deepEqual(dst.writes, [8, 8, 8])
  dst.accept()
  set.write(dst, [b])
  dst.accept()
  assert.equal(dst.writes.length, 3)
  dst.replace()
  set.write(dst, [b])
  dst.accept()
  assert.equal(dst.memory[0], 12)
  assert.equal(dst.writes.length, 4)
  assert.equal(set.write(dst, []), 0)
  dst.accept()
  assert.equal(dst.writes.length, 4)
})

test('instance pages | a sparse change updates only its local range and invalid input never writes', () => {
  const dst = target(40000)
  const set = representation.instanceBuffer({ buffer: 'grove', words: 2, capacity: 20000 })
  const pages = Array.from({ length: 20 }, (_, i) =>
    representation.instancePage(new Uint32Array(2000).fill(i + 1), 2),
  )
  set.write(dst, pages)
  dst.accept()
  const removed = pages.splice(2, 1)[0]
  set.write(dst, pages)
  dst.accept()
  assert.equal(dst.writes[0], 160000)
  assert.ok(dst.writes[1] <= 10240)
  assert.ok(!dst.memory.subarray(0, 38000).includes(3))
  const before = dst.writes.length
  assert.throws(() => set.write(dst, [removed, removed]))
  assert.throws(() => set.write(dst, [{ words: 2, count: 2 }]))
  assert.throws(() =>
    set.write(dst, [...pages, removed, representation.instancePage(new Uint32Array(2), 2)]),
  )
  assert.throws(() => set.write(dst, [representation.instancePage(new Uint32Array(3), 3)]))
  assert.throws(() => representation.instancePage(new Uint32Array(3), 2))
  assert.equal(dst.writes.length, before)
})
