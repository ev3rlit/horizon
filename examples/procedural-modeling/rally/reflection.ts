import { Matrix3, Quaternion, Ray, Triangle, Vector3 } from 'three'
import assert from 'node:assert/strict'
import { pickPart } from './viewer'
import { sweep } from './camera'
import { matrix } from './parts'
import type { ModelArtifact } from '../../../packages/engine/src/modeling'
export function stripe(artifact: ModelArtifact) {
  const cam = sweep(42)
  const width = 1920,
    height = 1080,
    aspect = width / height,
    tan = Math.tan(cam.fov / 2)
  const origin = new Vector3(...cam.position),
    rotation = new Quaternion(...cam.rotation)
  const deg = 180 / Math.PI
  function sample(x: number, y: number) {
    const u = (x + 0.5) / width,
      v = (y + 0.5) / height
    const id = pickPart(artifact, cam, aspect, u, v)
    const item = artifact.instances.find((i) => i.part === id)
    assert.ok(item)
    const m = matrix(item.matrix),
      nm = new Matrix3().getNormalMatrix(m)
    const dir = new Vector3((2 * u - 1) * tan * aspect, (1 - 2 * v) * tan, -1)
      .normalize()
      .applyQuaternion(rotation)
    const ray = new Ray(origin.clone(), dir.clone()).applyMatrix4(m.clone().invert())
    const { positions, indices, normals } = item.mesh
    const tri = new Triangle(),
      hit = new Vector3()
    let nearest = Infinity,
      result
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2]
      tri.a.fromArray(positions, a * 3)
      tri.b.fromArray(positions, b * 3)
      tri.c.fromArray(positions, c * 3)
      if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) continue
      const z = hit.clone().applyMatrix4(m).distanceTo(origin)
      if (z < cam.near || z >= nearest) continue
      nearest = z
      const bary = tri.getBarycoord(hit, new Vector3())!
      const n = new Vector3()
        .fromArray(normals, a * 3)
        .multiplyScalar(bary.x)
        .addScaledVector(new Vector3().fromArray(normals, b * 3), bary.y)
        .addScaledVector(new Vector3().fromArray(normals, c * 3), bary.z)
        .applyMatrix3(nm)
        .normalize()
      const reflected = dir.clone().reflect(n)
      const coord = (j: number) =>
        [bary.x, bary.y, bary.z].reduce((s, w, k) => s + w * item.mesh.uvs![2 * indices[i + k] + j], 0)
      result = {
        u: coord(0),
        v: coord(1),
        id,
        face: i / 3,
        n,
        el: deg * Math.asin(Math.max(-1, Math.min(1, reflected.y))),
      }
    }
    assert.ok(result)
    return result
  }
  const samples = [
    [625, 669],
    [635, 670],
    [645, 670],
    [655, 670],
    [665, 670],
  ].map(([x, y]) => {
    const first = sample(x, y),
      next = sample(x + 1, y)
    assert.equal(first.id, 'LeftNose')
    assert.equal(next.id, first.id)
    return { x, y, face: first.face, u: first.u, v: first.v, change: Math.abs(first.el - next.el) }
  })
  return { samples, max: Math.max(...samples.map((s) => s.change)) }
}
