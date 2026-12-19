import { cameraAt, fps, surfaceAt } from 'everlight-engine/core'

const rate = 4 * fps
const length = (v) => Math.hypot(...v)
const slope = (a, b, t) => a.map((p, i) => (p - b[i]) / t)

// Convert each cardinal cubic into its four Bézier control points and
// the three points of its derivative. Convex hulls bound the entire curve,
// including horizontal overshoots between authoring keys.
function curves(keys, vector, position, velocity) {
  const v = keys.map(vector)
  const tangents = keys.map((_, i) => {
    const u = Math.max(0, i - 1),
      w = Math.min(keys.length - 1, i + 1)
    return slope(v[w], v[u], keys[w].at - keys[u].at)
  })
  for (let i = 1; i < v.length; i++) {
    const dt = keys[i].at - keys[i - 1].at
    const p = v[i - 1],
      q = v[i],
      a = tangents[i - 1],
      b = tangents[i]
    if (position) {
      position(p)
      position(p.map((x, j) => x + (a[j] * dt) / 3))
      position(q.map((x, j) => x - (b[j] * dt) / 3))
      position(q)
    }
    if (velocity) {
      velocity(a)
      velocity(p.map((x, j) => (3 * (q[j] - x)) / dt - a[j] - b[j]))
      velocity(b)
    }
  }
}

export function trackBox(keys, padding = 0) {
  const box = { left: Infinity, right: -Infinity, near: Infinity, far: -Infinity }
  curves(
    keys,
    (k) => k.eye,
    ([x, , z]) => {
      box.left = Math.min(box.left, x - padding)
      box.right = Math.max(box.right, x + padding)
      box.near = Math.min(box.near, z - padding)
      box.far = Math.max(box.far, z + padding)
    },
  )
  return box
}

export function surveyBounds({ terrain, rocks, sections }, keys, padding) {
  const box = trackBox(keys, padding)
  const { positions: p, indices: faces } = terrain
  let slope = 0,
    patches = 0
  // All triangles under any candidate path. The maximum norm of a plane's
  // gradient bounds vertical change, even across a shared edge. Clamping the
  // surface against a horizontal water plane does not increase this norm.
  for (let i = 0; i < faces.length; i += 3) {
    const a = faces[i] * 3,
      b = faces[i + 1] * 3,
      c = faces[i + 2] * 3
    if (
      Math.max(p[a], p[b], p[c]) < box.left ||
      Math.min(p[a], p[b], p[c]) > box.right ||
      Math.max(p[a + 2], p[b + 2], p[c + 2]) < box.near ||
      Math.min(p[a + 2], p[b + 2], p[c + 2]) > box.far
    )
      continue
    const dx = p[b] - p[a],
      dy = p[b + 1] - p[a + 1],
      dz = p[b + 2] - p[a + 2]
    const u = p[c] - p[a],
      v = p[c + 1] - p[a + 1],
      w = p[c + 2] - p[a + 2]
    const area = Math.abs(dx * w - u * dz)
    if (!area) throw Error('폭이 없는 지형 삼각형입니다.')
    slope = Math.max(slope, Math.hypot(dy * w - v * dz, dx * v - u * dy) / area)
    patches++
  }
  if (!patches) throw RangeError('카메라가 지형 밖에 있습니다.')
  // Full component extents of each box are orthogonal. The terrain rock
  // prototypes all fit in 0.8 local units. Work in metres after scaling.
  const spheres = [
    ...rocks.map((r) => [...r.center, 0.8 * Math.max(...r.scale)]),
    ...sections.map((s) => [...s.center, 0.5 * Math.hypot(...s.x, ...s.y, ...s.z)]),
  ]
  // A far sphere cannot affect a clearance below this cap.
  const cap = 4
  const nearby = spheres.filter(
    ([x, , z, r]) =>
      x + r + cap >= box.left &&
      x - r - cap <= box.right &&
      z + r + cap >= box.near &&
      z - r - cap <= box.far,
  )
  return { slope, patches, nearby, cap }
}

export function inspect(keys, frames, ground, bounds) {
  const { slope, nearby, cap } = bounds
  let vMax = 0,
    gMax = 0,
    aimRate = 0
  curves(
    keys,
    (k) => k.eye,
    null,
    (v) => {
      vMax = Math.max(vMax, length(v))
      gMax = Math.max(gMax, Math.abs(v[1]) + slope * Math.hypot(v[0], v[2]))
    },
  )
  curves(
    keys,
    (k) => [k.target[0] - k.eye[0], k.target[2] - k.eye[2]],
    null,
    (v) => {
      aimRate = Math.max(aimRate, length(v))
    },
  )
  let low = Infinity,
    high = -Infinity,
    obstacle = cap,
    aim = Infinity
  let fastest = 0,
    slowest = Infinity,
    distance = 0,
    rough = 0,
    filtered = 0
  let previous
  const base = [],
    eye = []
  for (let i = 0; i <= frames * 4; i++) {
    const pose = cameraAt(keys, i / rate)
    const [x, y, z] = pose.eye
    const h = ground(x, z)
    low = Math.min(low, y - h)
    high = Math.max(high, y - h)
    aim = Math.min(aim, Math.hypot(pose.target[0] - x, pose.target[2] - z))
    for (const [u, v, w, r] of nearby) {
      const d2 = (u - x) ** 2 + (v - y) ** 2 + (w - z) ** 2
      if (obstacle + r > 0 && d2 < (obstacle + r) ** 2) obstacle = Math.sqrt(d2) - r
    }
    if (i % 4 !== 0) continue
    if (previous) {
      const step = Math.hypot(x - previous[0], z - previous[2])
      fastest = Math.max(fastest, step * fps)
      slowest = Math.min(slowest, step * fps)
      distance += step
    }
    previous = pose.eye
    if (base.length >= 2) {
      rough += ((h - 2 * base.at(-1) + base.at(-2)) * fps * fps) ** 2
      filtered += ((y - 2 * eye.at(-1) + eye.at(-2)) * fps * fps) ** 2
    }
    base.push(h)
    eye.push(y)
  }
  const gapSlack = gMax / (2 * rate),
    obstacleSlack = vMax / (2 * rate)
  return {
    rate,
    low,
    high,
    obstacle,
    obstacleCap: cap,
    lower: low - gapSlack,
    upper: high + gapSlack,
    separation: obstacle - obstacleSlack,
    targetXZ: aim - aimRate / (2 * rate),
    gapSlack,
    obstacleSlack,
    distance,
    slowest,
    fastest,
    rawAcceleration: Math.sqrt(rough / (frames - 1)),
    fittedAcceleration: Math.sqrt(filtered / (frames - 1)),
  }
}

export function floor(terrain, world) {
  const level = world.water?.level ?? -Infinity
  return (x, z) => Math.max(level, surfaceAt(terrain, x, z))
}
