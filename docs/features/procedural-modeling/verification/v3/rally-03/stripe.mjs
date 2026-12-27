// C-42 screen-space probes. Reuse the viewer's picking on the submitted
// assembly. Differentiate the interpolated mesh normal before any lighting,
// normal mapping, raster packing, stripe thresholds or pixel filtering.
import { Matrix3, Quaternion, Ray, Triangle, Vector3 } from 'three'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { pickPart } from '../../../../../../examples/procedural-modeling/rally/viewer.ts'
import { buildCar } from '../../../../../../examples/procedural-modeling/rally/car.ts'
import { sweep } from '../../../../../../examples/procedural-modeling/rally/camera.ts'
import { matrix } from '../../../../../../examples/procedural-modeling/rally/parts.ts'
const artifact = buildCar().artifact(),
  cam = sweep(42)
const width = 1920,
  height = 1080,
  aspect = width / height,
  tan = Math.tan(cam.fov / 2)
const origin = new Vector3(...cam.position),
  rotation = new Quaternion(...cam.rotation)
const deg = 180 / Math.PI
function sample(x, y) {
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
    const bary = tri.getBarycoord(hit, new Vector3())
    const n = new Vector3()
      .fromArray(normals, a * 3)
      .multiplyScalar(bary.x)
      .addScaledVector(new Vector3().fromArray(normals, b * 3), bary.y)
      .addScaledVector(new Vector3().fromArray(normals, c * 3), bary.z)
      .applyMatrix3(nm)
      .normalize()
    const reflected = dir.clone().reflect(n)
    result = { id, face: i / 3, n, el: deg * Math.asin(Math.max(-1, Math.min(1, reflected.y))) }
  }
  assert.ok(result)
  return result
}
const points = []
for (const [x, y] of [
  [625, 669],
  [635, 670],
  [645, 670],
  [655, 670],
  [665, 670],
  [455, 338],
  [472, 328],
  [490, 343],
  [1240, 205],
  [1470, 274],
  [1550, 333],
  [1370, 405],
  [900, 510],
]) {
  const { id, face, n, el } = sample(x, y)
  const changes = [
    [1, 0],
    [0, 1],
  ].map(([dx, dy]) => {
    const next = sample(x + dx, y + dy)
    return { id: next.id, face: next.face, angle: deg * n.angleTo(next.n), deltaEl: next.el - el }
  })
  points.push({ x, y, id, face, el, changes })
}
console.log(
  JSON.stringify(
    {
      build: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      shot: 'C-42',
      width,
      height,
      points,
    },
    null,
    2,
  ),
)
