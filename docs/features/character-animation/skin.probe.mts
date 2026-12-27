// Run from the repository root with node --import tsx docs/features/character-animation/skin.probe.mts
// No downloads or GPU. Three.js is an independent reader of the very same in-memory GLB.
import assert from 'node:assert/strict'
import { Matrix4, Quaternion, REVISION, Vector3 } from 'three'
import { fixture, reference, type Options } from './triangle.mts'
import { loadGltf, loadGltfResult } from '../../../packages/rendering/src/host/index.ts'
import {
  compose,
  decompose,
  multiply,
  normalizeQuaternion,
  rotate,
} from '../../../packages/rendering/src/scene/math.ts'

const expectedNotes = [
  'Animations are not loaded.',
  'Morph targets are not loaded; the base shape is used.',
  'Skins are not loaded; meshes keep their bind pose.',
].sort()
async function check(opts: Options) {
  const data = fixture(opts)
  const fixed = await loadGltf(data)
  assert.deepEqual([...fixed.notes].sort(), expectedNotes)
  assert.equal(fixed.meshes.length, 1)
  assert.equal(fixed.instances.length, 1)
  assert.deepEqual([...fixed.meshes[0].positions.slice(0, 3)], [1, 0, 0])
  assert.equal(fixed.instances[0].position[0], (opts.parentX ?? 0) + (opts.meshX ?? 0))
  const read = await reference(data)
  const samples = []
  for (const time of [0, 0.5, 1]) {
    const points = read(time)
    // Closed-form oracle for these fixtures. Middle node and Tip offsets must cancel the inverse bind.
    const a = (time * Math.PI) / 2,
      x = opts.parentX ?? 0
    const want = [
      opts.turn ? [x + 1.1 * Math.cos(a), 1.1 * Math.sin(a), 0] : [x + 1.1, 1.5 * time, 0],
      [x, 1, 0],
      [x, opts.turn ? 0 : 2 * time, 0],
    ]
    for (const [i, p] of points.entries())
      assert.ok(p.distanceTo(new Vector3(...want[i])) < 1e-6, JSON.stringify({ opts, time, i, p, want }))
    samples.push(points[0].toArray().map((n) => +n.toFixed(6)))
  }
  return {
    staticX: fixed.instances[0].position[0] + fixed.meshes[0].positions[0],
    atHalf: samples[1],
    atEnd: samples[2],
  }
}

const cases = [
  {},
  { pivotX: 1 },
  { parentX: 10 },
  { meshX: 7 },
  { pivotX: 1, parentX: 10, meshX: 7 },
  { turn: true },
]
for (const options of cases) {
  const a = await check(options)
  const b = await check({ ...options, reversed: true })
  assert.deepEqual(a, b)
  console.log(JSON.stringify({ three: REVISION, options, orders: 2, ...a }))
}
for (const invalid of ['joint', 'bind', 'positions'] as const) {
  const result = await loadGltfResult(fixture({ invalid }))
  if (invalid === 'positions') {
    assert.ok(!result.ok)
    assert.match(result.error.code, /gltfRange/)
    assert.deepEqual(result.error.path, ['accessors', 0])
  } else {
    assert.ok(result.ok)
    assert.deepEqual([...result.value.notes].sort(), expectedNotes)
  }
  console.log(invalid, result.ok ? 'static only' : result.error.code)
}

// Static rendering math is useful, but its fallbacks cannot validate a dynamic binding.
const h = Math.SQRT1_2
const q = [0, 0, h, h] as const
const neg = [0, 0, -h, -h] as const
const naive = normalizeQuaternion([
  (q[0] + neg[0]) / 2,
  (q[1] + neg[1]) / 2,
  (q[2] + neg[2]) / 2,
  (q[3] + neg[3]) / 2,
])
assert.deepEqual(rotate(naive, [1, 0, 0]), [1, 0, 0])
const shortest = new Quaternion(...q).slerp(new Quaternion(...neg), 0.5)
assert.ok(new Vector3(1, 0, 0).applyQuaternion(shortest).distanceTo(new Vector3(0, 1, 0)) < 1e-12)
const origin = [0, 0, 0] as const
const singular = compose(origin, undefined, [1, 0, 1])
assert.deepEqual(decompose(singular)?.scale, [1, 0, 1])
assert.equal(new Matrix4().fromArray(singular).determinant(), 0)
const angled = compose(origin, [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
const skew = multiply(compose(origin, undefined, [2, 1, 1]), angled)
assert.equal(decompose(skew), null)
assert.ok(Math.abs(new Matrix4().fromArray(skew).determinant() - 2) < 1e-12)
