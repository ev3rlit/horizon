import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import {
  boughIndex,
  rangeStart,
  structureSize,
  sectionSize,
  shoots,
  recordCount,
  lastBough,
} from './boughs'
import { vantage } from './camera'

const skeleton = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)

test('every near sprig of all eight variants has an unbroken path to its trunk', () => {
  assert.equal(skeleton.length, 8 * structureSize)
  const id = (at: number) => skeleton.subarray(at, at + 3).join()
  let next = rangeStart + 8,
    joined = 0
  for (let species = 0; species < 8; species++) {
    const base = 8 * species * recordCount
    const header = 8 * (rangeStart + species),
      start = skeleton[header],
      count = skeleton[header + 1]
    assert.equal(start, next)
    next = start + 2 * Math.ceil(count / sectionSize) * sectionSize
    assert.ok(count > 1000 && next <= structureSize)
    const roots = new Set(Array.from({ length: 64 }, (_, i) => id(base + i * 8 + 4)))
    const prev = new Map<string, number>()
    for (let j = 0; j < count; j++) {
      const at = 8 * (start + 2 * j)
      assert.notEqual(id(at), id(at + 4))
      assert.ok(skeleton[at + 3] > 0 && skeleton[at + 7] > 0)
      assert.ok(!prev.has(id(at + 4)))
      prev.set(id(at + 4), at)
      for (const k of [at + 8, at + 12]) {
        assert.ok(Math.abs(Math.hypot(...skeleton.subarray(k, k + 3)) - 1) < 1e-6)
      }
      assert.ok(Math.abs(skeleton[at + 15]) > Math.abs(skeleton[at + 11]))
    }
    for (const at of prev.values()) {
      const parent = prev.get(id(at))
      // The bark UV and the full frame at both sides of an internal joint match exactly.
      if (parent === undefined || Math.abs(skeleton[at + 11]) < 0.0001) continue
      assert.deepEqual(skeleton.subarray(parent + 12, parent + 16), skeleton.subarray(at + 8, at + 12))
      assert.equal(skeleton[parent + 7], skeleton[at + 3])
      joined++
    }
    for (let k = 0; k < shoots; k++) {
      let key = id(base + (384 + k) * 8)
      let steps = 0
      while (prev.has(key)) {
        key = id(prev.get(key)!)
        assert.ok(++steps <= count)
      }
      assert.ok(roots.has(key) && steps > 0)
    }
  }
  assert.equal(next, structureSize)
  assert.ok(joined > 10000)
})
test('camera and light select the detailed branch groups independently and reject distant wood', () => {
  const pick = boughIndex(skeleton)
  const land = {
    height: () => 0,
    shadeAtEye: () => 0,
    data: new Uint16Array(),
    trees: new Float32Array(),
  }
  const positions = new Float32Array([0, 3, 8, 1.32, 0, -3, 9, 2.25])
  const p = vantage(1)
  const a = pick(land, positions, p),
    b = pick(land, positions, { ...p, yaw: Math.PI })
  const keys = (array: Float32Array) =>
    new Set(Array.from({ length: array.length / 8 }, (_, i) => array.subarray(i * 8, i * 8 + 5).join()))
  assert.deepEqual(keys(a.all), keys(b.all))
  assert.ok(a.visible > 0 && a.visible < a.all.length / 8)
  assert.notDeepEqual(keys(a.all.subarray(0, 8 * a.visible)), keys(b.all.subarray(0, 8 * b.visible)))
  assert.equal(pick(land, positions, { ...p, height: 20 + lastBough }).all.length, 0)
})

test('invalid branch offsets, counts and missing tails fail before selecting GPU sections', () => {
  assert.throws(() => boughIndex(skeleton.subarray(0, skeleton.length - 8)), /survey/)
  for (const [offset, bad] of [
    [0, -1],
    [1, 1.5],
    [1, Infinity],
    [1, NaN],
    [1, structureSize],
    [57, 1],
  ]) {
    const broken = skeleton.slice()
    broken[8 * rangeStart + offset] = bad
    assert.throws(() => boughIndex(broken), /Invalid branch/)
  }
})
