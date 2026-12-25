// A camera scouting example over the actual triangulated ground. The
// score is an authoring heuristic, not a measure of photographic quality.
const deg = 180 / Math.PI
const rings = 96
const directions = Array.from({ length: rings }, (_, i) => {
  const a = (2 * Math.PI * i) / rings
  return [Math.sin(a), -Math.cos(a)]
})
const distances = []
for (let r = 8; r < 6400; r *= 1.085) distances.push(r)
distances.push(6400)

// Halton's radical inverse. Independent of the order and number of
// bookmarks requested, or how many earlier candidates were excluded.
function inverse(index, base) {
  let f = 1,
    value = 0
  for (; index > 0; index = Math.floor(index / base)) {
    f /= base
    value += (index % base) * f
  }
  return value
}

// Over a height field, a sample rises into view if its angle exceeds
// all the preceding ones. Compare slopes to postpone atan to the end.
export function horizon(eye, dir, height, level) {
  const [x, y, z] = eye
  let top = -Infinity,
    near = -Infinity,
    mid = -Infinity,
    range = 0
  for (const r of distances) {
    const h = height(x + r * dir[0], z + r * dir[1])
    const slope = (Math.max(h, level) - y) / r
    if (slope > top) {
      top = slope
      range = r
    }
    if (r <= 480) near = top
    if (r <= 1700) mid = top
  }
  const peak = deg * Math.atan(top)
  return {
    peak,
    range,
    middle: deg * (Math.atan(mid) - Math.atan(near)),
    far: peak - deg * Math.atan(mid),
  }
}

// A vertical 41 degree lens at the 2.40 gate covers ~84 degrees.
// Compare overlapping windows using 23 rays each. Reward an open
// background but also variation in the ridge line and visible depth bands.
function view(profile, orientation) {
  let sum = 0,
    square = 0,
    high = -90,
    openness = 0,
    contrast = 0,
    far = 0
  for (let i = -11; i <= 11; i++) {
    const ray = profile[(orientation + i + rings) % rings]
    sum += ray.peak
    square += ray.peak * ray.peak
    high = Math.max(high, ray.peak)
    openness += Math.min(1, ray.range / 3200)
    contrast += Math.min(1, ray.middle / 5) + Math.min(1, ray.far / 4)
    if (ray.range > 1700) far++
  }
  const mean = sum / 23
  const spread = Math.sqrt(Math.max(0, square / 23 - mean * mean))
  const pitch = Math.max(mean - 5, high - 18)
  // Very high blocking cliffs and an entirely flat sea do not meet
  // this experiment's brief, even if the farthest sample is visible.
  if (high > 27 || pitch < -21 || far < 6 || spread < 1.4) return
  const score = 0.33 * Math.min(1, spread / 6) + (0.35 * openness) / 23 + (0.32 * contrast) / 46
  return { orientation, pitch, score, spread, far }
}

function blocked(eye, bounds) {
  for (const [x, y, z, r] of bounds) {
    const dx = eye[0] - x,
      dy = eye[1] - y,
      dz = eye[2] - z
    if (dx * dx + dy * dy + dz * dz < (r + 2) ** 2) return true
  }
  return false
}

// Retain viewing angles after tessellation changes the support height.
// Never move existing authored keys or marks as a side effect of scouting.
export function alignViews(picks, { height, level = -Infinity, bounds = [], clearance, ceiling }) {
  const kept = []
  for (const pick of picks) {
    const [x, y, z] = pick.eye
    const ground = height(x, z)
    const h = ground + clearance
    const eye = [x, h, z]
    if (
      !Number.isFinite(h) ||
      ground < level ||
      h > ceiling ||
      Math.abs(h) > 47000 ||
      blocked(eye, bounds)
    )
      continue
    const [a, b, c] = pick.target
    kept.push({ ...pick, initialEye: pick.eye, eye, target: [a, b + (h - y), c] })
  }
  return kept
}
export function scout({
  height,
  level = -Infinity,
  clearance = 28,
  ceiling = 50000,
  sites = 256,
  count = 6,
  bounds = [],
}) {
  if (!Number.isFinite(ceiling) || Math.abs(ceiling) > 50000)
    throw RangeError('최고 고도는 월드 기준 ±50 km 안에서 정하세요.')
  if (
    !Number.isFinite(clearance) ||
    clearance < 1 ||
    clearance > 4000 ||
    !Number.isInteger(sites) ||
    sites < 1 ||
    sites > 2048 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 64
  )
    throw RangeError('지표 간격 1~4000 m, 후보 1~2048곳, 결과 1~64개를 사용하세요.')
  const candidates = []
  for (let i = 1; i <= sites; i++) {
    const x = Math.round((inverse(i, 2) - 0.5) * 19000)
    const z = Math.round((inverse(i, 3) - 0.5) * 19000)
    const y = height(x, z)
    if (!Number.isFinite(y) || y < level || y + clearance > ceiling || Math.abs(y + clearance) > 47000)
      continue
    const eye = [x, y + clearance, z]
    if (blocked(eye, bounds)) continue
    const profile = directions.map((dir) => horizon(eye, dir, height, level))
    let best
    for (let j = 0; j < rings; j++) {
      const item = view(profile, j)
      if (item && (!best || item.score > best.score)) best = item
    }
    if (!best) continue
    const [dx, dz] = directions[best.orientation],
      d = 2000
    const target = [x + d * dx, eye[1] + d * Math.tan(best.pitch / deg), z + d * dz]
    candidates.push({ eye, target, fov: 41, ...best })
  }
  const selected = []
  for (const item of candidates.sort((a, b) => b.score - a.score)) {
    const [x, , z] = item.eye
    if (selected.some((t) => Math.hypot(t.eye[0] - x, t.eye[2] - z) < 2400)) continue
    selected.push(item)
    if (selected.length === count) break
  }
  return selected
}

// Keep authored bookmarks, generator IDs and camera keys intact. Output
// remains an ordinary world, with no dependencies on these script files.
export function appendViews(world, picks, frame) {
  const doc = structuredClone(world)
  const list = (doc.bookmarks ??= [])
  if (list.length + picks.length > 64) throw RangeError('기존 북마크와 합쳐 64개를 초과합니다.')
  const used = new Set(
    [list, doc.architecture.features, doc.rocks ?? [], doc.meadows ?? []].flat().map((o) => o.id),
  )
  let serial = 0
  for (const { eye, target, fov, orientation } of picks) {
    let id
    do {
      id = 'vista-' + ++serial
    } while (used.has(id))
    used.add(id)
    const label = '전망 ' + serial + ' · ' + Math.round((orientation * 360) / rings) + '°'
    list.push({ id, label, frame, eye, target, fov })
  }
  return doc
}
