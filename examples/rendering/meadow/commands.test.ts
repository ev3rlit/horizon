import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tipReceipts } from './commands'
import { listCapacity } from './gaps'

function sample(frame: number) {
  return { frame, submission: 1007 + frame * 7, directTriangles: 1200, triangles: null, tips: null }
}
function receipt(frame: number, survivors: number, triangles: number, candidates = 5_000_000) {
  return {
    frame,
    submission: sample(frame).submission,
    view: 'range',
    to: 'tipDraw',
    pixels: {
      width: 8,
      height: 1,
      channels: 1,
      data: new Uint32Array([3 * triangles, 1, 0, 0, survivors, candidates, 0, 0]),
    },
  }
}
test('reordered indirect commands resolve only their own view, frame and submission, exactly once', () => {
  const queue = tipReceipts()
  const a = sample(0),
    b = sample(1)
  queue.expect(a)
  queue.expect(b)
  queue.accept({ ...receipt(0, 100, 100), frame: 1 })
  queue.accept({ ...receipt(0, 100, 100), view: 'other' })
  queue.accept({ ...receipt(0, 100, 100), to: 'another' })
  queue.accept(receipt(1, 5, 5))
  queue.accept(receipt(1, 7, 7))
  assert.equal(a.triangles, null)
  assert.equal(b.triangles, 1205)
  queue.accept(receipt(0, 0, 0))
  assert.equal(a.triangles, 1200)
})
test('a list overflow must issue every candidate in the same frame, never a prefix', () => {
  const queue = tipReceipts()
  const full = sample(7),
    overflow = sample(8)
  queue.expect(full)
  queue.expect(overflow)
  queue.accept(receipt(7, listCapacity, listCapacity))
  queue.accept(receipt(8, listCapacity + 1, listCapacity))
  assert.equal(full.triangles, 1200 + listCapacity)
  assert.equal(overflow.triangles, null)
  queue.accept(receipt(8, listCapacity + 1, 5_000_000))
  assert.equal(overflow.triangles, 5_001_200)
})
