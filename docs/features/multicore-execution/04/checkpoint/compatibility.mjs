// Check old and new codecs in both directions, including cases absent from
// the village fixture. All values below are generated from a fixed sequence.
import assert from 'node:assert/strict'
import * as before from '../../../../../dist/multicore-04/B3/core/cpu/wire.js'
import * as after from '../../../../../dist/multicore-04/checkpoint/C2/core/cpu/wire.js'
import { checksum as oldSum } from '../../../../../dist/multicore-04/B3/core/worlds/resident-transport.js'
import { checksum as newSum } from '../../../../../dist/multicore-04/checkpoint/C2/core/worlds/resident-transport.js'

let seed = 354647
function next(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed % n
}
const keys = [
  'scene',
  '마을',
  '__proto__',
  'constructor',
  'entries',
  'value',
  'toJSON',
  '0',
  '\u0000',
  '$cpu',
]
const leaves = [
  null,
  false,
  true,
  0,
  -0,
  Number.MIN_VALUE,
  Number.MAX_VALUE,
  undefined,
  '',
  '🌊',
  '"\\u0024cpu"',
  '\ud800',
  '한글',
]
function value(depth) {
  const k = next(10)
  if (!depth || k < 3) return leaves[next(leaves.length)]
  if (k === 3) return new Float32Array([-0, next(65536) / 3, 0])
  if (k === 4) return new Uint8Array([next(255), next(255)])
  if (k === 5) return new ArrayBuffer(next(12))
  const children = Array.from({ length: next(6) }, () => value(depth - 1))
  if (k === 6) return children
  return Object.fromEntries(children.map((v) => [keys[next(keys.length)], v]))
}
for (let i = 0; i < 4096; i++) {
  const data = value(5)
  const old = before.encode(data),
    current = after.encodeCheckpoint(data)
  assert.deepEqual(current, old)
  for (const part of current.parts) assert.equal(newSum(part), oldSum(part))
  assert.deepEqual(before.decode(current.parts), data)
  assert.deepEqual(after.decode(old.parts), data)
}
console.log('4096 records matched in both directions, including bytes and checksums')
