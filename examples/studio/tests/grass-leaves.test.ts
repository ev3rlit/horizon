import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three/webgpu'
import { alpineHerbs } from '../../../src/three/alpine-herbs'
import { fallenBlades } from '../../../src/three/grass-litter'

test('A folded blade grows a ridge from the animated coarse edge and keeps its tip joined', () => {
  const g = alpineHerbs(false, true, true, true, true)
  const { position, uv, leafCurve, leafEdge } = g.attributes
  const point = (i: number) => new Vector3().fromBufferAttribute(position, i)
  const delta = (i: number) => new Vector3().fromBufferAttribute(leafCurve, i)
  // First long blade. Test both a full-width row and the extra half-row below the tip.
  for (const [left, t] of [
    [2, 0.32],
    [4, 0.8525],
  ]) {
    const centre = point(left).lerp(point(left + 1), 0.5)
    const gust = leafCurve.getW(left)
    if (left === 4) centre.lerp(point(6), 0.5)
    const i = Array.from({ length: position.count }, (_, i) => i).find(
      (i) =>
        Math.abs(uv.getY(i) - t) < 1e-6 && leafEdge.getX(i) === 0 && point(i).distanceTo(centre) < 1e-6,
    )
    assert.ok(i !== undefined)
    assert.ok(Math.abs(leafCurve.getW(i) - (left === 4 ? (gust + leafCurve.getW(6)) / 2 : gust)) < 1e-6)
    assert.ok(
      delta(i)
        .cross(
          point(left)
            .sub(point(left + 1))
            .normalize(),
        )
        .length() > 0.001,
    )
    if (left === 4) {
      const faces = g.index!.array
      let joined = 0
      for (let k = 0; k < faces.length; k += 3) {
        const tri = Array.from(faces.slice(k, k + 3))
        if (tri.includes(i) && tri.includes(6)) joined++
      }
      assert.equal(joined, 2)
    }
  }
})

test('Age is constant per blade, shares the UV buffer and stays out of distant batches', () => {
  const g = alpineHerbs(false, true, true, true, true)
  const { uv, leafAge, leafCurve } = g.attributes
  assert.ok('data' in leafAge && 'data' in uv && 'data' in leafCurve)
  assert.equal(leafAge.data, uv.data)
  assert.equal(leafAge.data, leafCurve.data)
  const faces = g.index!.array
  const ages = new Set<number>()
  for (let k = 0; k < faces.length; k += 3) {
    const age: number = leafAge.getX(faces[k])
    assert.ok(age >= 0 && age <= 1)
    assert.equal(leafAge.getX(faces[k + 1]), age)
    assert.equal(leafAge.getX(faces[k + 2]), age)
    ages.add(age)
  }
  assert.ok(ages.size > 30)
  assert.equal(alpineHerbs(false, false, true, true, true).attributes.leafAge, undefined)
  assert.equal(alpineHerbs(false, true, false, true, true).attributes.leafAge, undefined)
})

test('Fallen ribbons begin below the bed, arch above it and retain a broken end', () => {
  const g = fallenBlades()
  const { position, bladeIndex } = g.attributes
  assert.equal(g.index!.count, 4 * 8 * 6)
  const point = (i: number) => new Vector3().fromBufferAttribute(position, i)
  for (let blade = 0; blade < 4; blade++) {
    const root = blade * 18
    assert.ok(point(root).y < 0 && point(root + 1).y < 0)
    assert.ok(point(root + 8).lerp(point(root + 9), 0.5).y > 0)
    for (let j = root; j < root + 18; j += 2) {
      assert.equal(bladeIndex.getX(j), blade)
      assert.ok(point(j).distanceTo(point(j + 1)) > 0)
    }
    const tipWidth = point(root + 16).distanceTo(point(root + 17))
    assert.equal(tipWidth > 0.001, blade === 1)
  }
})
