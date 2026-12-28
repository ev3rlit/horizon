import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClipmap, changedWords } from '../src/far/space'
import { packFarAsset } from '../src/far/draw'

test('word spans compare binary payloads including signed zero and subarray offsets', () => {
  const a = new Float32Array(16)
  const b = a.slice()
  a[0] = 7
  const bits = new Uint32Array(b.buffer)
  bits[4] = 0x80000000
  bits[6] = 0x7fc00000
  bits[7] = 0x7fc00001
  const previous = a.subarray(3),
    next = b.subarray(3)
  assert.deepEqual(changedWords(previous, next), [
    { start: 1, end: 2 },
    { start: 3, end: 5 },
  ])
  assert.deepEqual(changedWords(previous, next, 1), [{ start: 1, end: 5 }])
  assert.deepEqual(changedWords(previous, next, 0, 4), [{ start: 0, end: 8 }])
  assert.deepEqual(changedWords(previous, b), [{ start: 0, end: 16 }])
  assert.deepEqual(changedWords(previous, new Float32Array()), [])
  assert.deepEqual(changedWords(next, next.slice()), [])
  assert.throws(() => changedWords(a, b, -1))
  assert.throws(() => changedWords(a, b, 0, 0))
})

test('toroidal slots and hole permutation match an independent full mesh on arbitrary signed shifts', () => {
  const field = (x: number, z: number) => Math.sin(x * 0.3) * Math.cos(z * 1.04)
  for (const q of [16, 20, 32]) {
    const make = () => createClipmap({ stepM: 0.1, quads: q, levels: 4, origin: [-0.3, 0.02] }, field)
    const clip = make()
    for (let i = 0; i < 44; i++) {
      const x = 4 * Math.sin(i * 0.13),
        z = 7 * Math.cos(i * 0.28)
      clip.update(x, z)
      if (i % 7 === 0) continue // the consumer may skip one or more publications
      const reference = make()
      reference.update(x, z)
      const result = clip.mesh('terrain')
      assert.deepEqual(result, reference.mesh('terrain'))
      assert.equal(result, clip.mesh('terrain'))
      let projected = 0
      for (let k = 0; k < result.indices.length; k += 6) {
        const index = result.indices[k] * 3
        const up = result.indices[k + 1] * 3
        const right = result.indices[k + 2] * 3
        const area =
          (result.positions[up + 2] - result.positions[index + 2]) *
          (result.positions[right] - result.positions[index])
        assert.ok(area > 0)
        projected += area
      }
      assert.ok(Math.abs(projected - (q * 0.8) ** 2) < 0.0002)
    }
  }
})

test('height-only edits preserve topology and old immutable receipts, even after a failed update', () => {
  let amount = 0
  const field = (x: number, z: number) => (x === 1 && z === 1 ? amount : x - z)
  const clip = createClipmap({ quads: 32, stepM: 1, levels: 4 }, field)
  clip.update(0, 0)
  const first = clip.mesh('a')
  const snapshot = structuredClone(first)
  const edits = [{ x: 1, z: 1, width: 1, height: 1 }]
  amount = Infinity
  assert.throws(() => clip.update(0, 0, edits))
  assert.equal(first, clip.mesh('a'))
  amount = 2
  assert.equal(clip.update(0, 0, edits), 1)
  assert.deepEqual(clip.dirtyRanges().indices, [])
  const next = clip.mesh('a')
  assert.equal(next.indices, first.indices)
  assert.notDeepEqual(next.normals, first.normals)
  assert.deepEqual(first, snapshot)
  assert.deepEqual(clip.dirtyRanges(), { indices: [], vertices: [] })
  assert.deepEqual(changedWords(packFarAsset(next).words, packFarAsset(next).words), [])
})

test('a native 13-level movement patches the indexed buffer byte-for-byte, keeping distant slots stable', (t) => {
  const terrain = createClipmap(
    { quads: 256, stepM: 0.125, levels: 13 },
    (x, z) => Math.sin(0.15 * x) + Math.cos(0.2 * z),
  )
  assert.equal(terrain.update(0, 0), 13 * 257 ** 2)
  const before = terrain.mesh('terrain')
  const a = packFarAsset(before).words
  assert.equal(terrain.update(0.1, 0.1), 0)
  assert.equal(terrain.mesh('terrain'), before)
  assert.equal(terrain.update(0.25, 0.25), 1024)
  const dirty = terrain.dirtyRanges()
  assert.equal(dirty.vertices.length, 2)
  assert.equal(dirty.indices.length, 2)
  const b = packFarAsset(terrain.mesh('terrain')).words
  assert.equal(a.length, b.length)
  const shadow = a.slice()
  for (const gap of [32, 64, 128]) {
    shadow.set(a)
    const ranges = changedWords(a, b, gap, 4)
    let bytes = 0,
      end = 0
    for (const range of ranges) {
      assert.ok(range.start >= end && range.start < range.end && range.end <= a.length)
      assert.equal((range.start % 4) + (range.end % 4), 0)
      end = range.end
      bytes += (range.end - range.start) * 4
      shadow.set(b.subarray(range.start, range.end), range.start)
    }
    t.diagnostic(
      JSON.stringify({ gap, uploadBytes: bytes, fullBytes: a.byteLength, ranges: ranges.length }),
    )
    assert.ok(bytes > 0 && bytes < a.byteLength / 20)
    assert.equal(
      Buffer.compare(Buffer.from(shadow.buffer), Buffer.from(b.buffer, b.byteOffset, b.byteLength)),
      0,
    )
  }
})
