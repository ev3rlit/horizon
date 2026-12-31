import assert from 'node:assert/strict'
import { test } from 'node:test'
import { receiverSweep } from '../../src/lighting/receiver-read'

// Decode the actual Float32Array by the same integer rules as the per-pixel pass.
function read(tiles: number, phase: number, previous = new Map<number, number>()) {
  const { start, cursor, consumed } = receiverSweep(tiles, phase, previous)
  assert.equal(cursor.byteLength, 1024)
  const rows = []
  for (let bucket = 0; bucket < Math.min(256, tiles); bucket++) {
    const stripe = ((start + bucket) % tiles) & 255
    const first = stripe * (tiles >>> 8) + Math.min(stripe, tiles & 255)
    const tile = first + (cursor[bucket] >>> 8)
    assert(tile >= 0 && tile < tiles)
    assert.equal(cursor[bucket] & 255, previous.get(tile) ?? 0)
    rows.push(tile)
  }
  assert.equal(new Set(rows).size, rows.length)
  assert.deepEqual(
    consumed,
    rows.filter((id) => previous.has(id)),
  )
  return rows
}

test('P0: stratified readback is a complete permutation, including camera edges and a partial last packet', () => {
  for (const count of [1, 2, 17, 255, 256, 257, 510, 511, 512, 513, 8160, 9984, 10824, 32400, 129600]) {
    const packets = Math.ceil(count / 256)
    const rows = Array.from({ length: packets * 2 }, (_, i) => read(count, i)).flat()
    assert.equal(new Set(rows.slice(0, count)).size, count)
    assert.deepEqual(rows.slice(count, 2 * count), rows.slice(0, count))
  }
})
test('P0: the first full packet observes every sixteenth of both FHD views with the same 256 physical tiles', () => {
  const ids = read(68 * 120, 0)
  for (const cols of [68, 120]) {
    const rows = 8160 / cols
    const bands = ids.map((tile) => Math.floor((Math.floor(tile / cols) * 16) / rows))
    assert.equal(new Set(bands).size, 16)
    assert(Math.min(...Array.from({ length: 16 }, (_, i) => bands.filter((b) => b === i).length)) >= 14)
  }
})
test('P0: overflow pixels resume on the original tile, not on a bucket reused across a wrap', () => {
  const n = 8160
  const cursors = new Map([
    [0, 3],
    [33, 248],
    [8159, 221],
    [100, 99],
  ])
  const original = new Map(cursors)
  const front = read(n, 0, cursors)
  assert(front.includes(0) && front.includes(33))
  assert(!front.includes(100))
  const tail = read(n, 31, cursors)
  assert(tail.includes(0) && tail.includes(33))
  assert.deepEqual(cursors, original, 'an unsubmitted read cannot spend a continuation')
  assert.deepEqual(read(n, Number.MAX_SAFE_INTEGER), read(n, Number.MAX_SAFE_INTEGER % n))
})
test('P0: 24 bits survive uniform encoding exactly and corrupt cursors never change the tile', () => {
  const n = 2 ** 24
  const phase = 65535 - 255
  const next = new Map([[n - 1, 255]])
  assert.equal(receiverSweep(n, phase, next).cursor[255], 0xffffff)
  assert.equal(read(n, phase, next)[255], n - 1)
  for (const count of [-1, 0, 1.2, NaN, n + 1, Infinity])
    assert.throws(() => receiverSweep(count, 0, new Map()), /count/)
  for (const bad of [-1, 1.2, NaN, 256, Infinity])
    assert.throws(() => receiverSweep(n, 0, new Map([[0, bad]])), /pixel cursor/)
  for (const bad of [-1, 1.2, NaN, Infinity, 2 ** 53])
    assert.throws(() => receiverSweep(n, bad, new Map()), /phase/)
})
