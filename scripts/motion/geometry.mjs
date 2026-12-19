// Offline camera check. Use the actual RTIN triangle indices, never the
// elevation raster or an interpolated camera track baked into the player.
import { Box3, Ray, Vector3 } from 'three'
import { clipping } from 'everlight-engine/core'

const V = (a) => new Vector3().fromArray(a)

// Augment the two pre-order trees with axis-aligned bounds, bottom up.
// The root in slot 0 joins the existing north-west and south-east trees.
export function terrainRay({ positions, indices, branches }) {
  if (!branches) throw Error('적응형 삼각형 지형이 필요합니다.')
  const bounds = new Float32Array(branches.length * 6)
  const box = new Box3()
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  function face(node) {
    const i = ~branches[node]
    a.fromArray(positions, indices[i] * 3)
    b.fromArray(positions, indices[i + 1] * 3)
    c.fromArray(positions, indices[i + 2] * 3)
  }
  for (let i = branches.length - 1; i >= 0; i--) {
    const other = branches[i],
      offset = 6 * i
    if (other < 0) {
      face(i)
      box.min.copy(a).min(b).min(c).toArray(bounds, offset)
      box.max
        .copy(a)
        .max(b)
        .max(c)
        .toArray(bounds, offset + 3)
    } else {
      for (let axis = 0; axis < 3; axis++) {
        const l = offset + 6 + axis,
          r = 6 * other + axis
        bounds[offset + axis] = Math.min(bounds[l], bounds[r])
        bounds[offset + 3 + axis] = Math.max(bounds[l + 3], bounds[r + 3])
      }
    }
  }
  const temp = new Vector3(),
    result = new Vector3(),
    ray = new Ray()
  let best
  function visit(i) {
    box.min.fromArray(bounds, i * 6)
    box.max.fromArray(bounds, i * 6 + 3)
    if (!box.containsPoint(ray.origin)) {
      if (!ray.intersectBox(box, temp) || ray.origin.distanceToSquared(temp) > best) return
    }
    if (branches[i] >= 0) {
      visit(i + 1)
      visit(branches[i])
      return
    }
    face(i)
    if (ray.intersectTriangle(a, b, c, false, temp)) {
      const dist = ray.origin.distanceToSquared(temp)
      if (dist < best) {
        result.copy(temp)
        best = dist
      }
    }
  }
  return function hit(eye, direction) {
    best = Infinity
    ray.set(eye, direction)
    visit(0)
    return Number.isFinite(best) ? result.clone() : null
  }
}

// Continuous pixels measured from the upper left corner. A positive
// depth points forward. A taller film gate preserves vertical FOV.
export function camera(pose, width, height) {
  const eye = V(pose.eye)
  const forward = V(pose.target).sub(eye).normalize()
  const right = forward
    .clone()
    .cross(new Vector3(0, 1, 0))
    .normalize()
  if (right.lengthSq() < 0.5) throw Error('카메라 방향을 계산할 수 없습니다.')
  const up = right.clone().cross(forward)
  const focal = height / (2 * Math.tan((pose.fov * Math.PI) / 360))
  return {
    eye,
    direction(x, y) {
      return forward
        .clone()
        .multiplyScalar(focal)
        .addScaledVector(right, x - width / 2)
        .addScaledVector(up, height / 2 - y)
        .normalize()
    },
    // For translation only, pass another eye while holding basis and focal length.
    project(point, origin = eye) {
      const v = point.clone().sub(origin)
      const z = v.dot(forward)
      if (z < clipping.near || z > clipping.far) return null
      return [width / 2 + (focal * v.dot(right)) / z, height / 2 - (focal * v.dot(up)) / z]
    },
  }
}
