// Upper angular silhouette of a triangle height field. We only need the
// edges. Along a radial segment in any single triangle h(r) / r = A+B/r
// attains both extrema at the ends. Use an additional horizontal plane
// at the site boundary for water when the eye is above the waterline.
const turn = 2 * Math.PI
export const bins = 8192
const east = Float64Array.from({ length: bins }, (_, i) => Math.sin((i * turn) / bins))
const south = Float64Array.from({ length: bins }, (_, i) => -Math.cos((i * turn) / bins))
export function skyline(terrain, eye, water = -Infinity) {
  if (!eye.every(Number.isFinite) || eye.length !== 3 || !(eye[1] > water))
    throw new RangeError('수면 위의 눈 위치가 필요합니다.')
  const surface = terrain.surround ?? terrain
  const { positions: p, indices } = surface
  const extent = terrain.surround ? 40000 : 16000
  const [x, y, z] = eye
  if (Math.max(Math.abs(x), Math.abs(z)) >= extent) throw new RangeError('시점이 지형 바깥입니다.')
  const phase = new Float64Array(p.length / 3)
  for (let i = 0; i < phase.length; i++)
    phase[i] = (Math.atan2(p[3 * i] - x, z - p[3 * i + 2]) * bins) / turn
  const result = new Float64Array(bins).fill(-Infinity)
  if (Number.isFinite(water))
    for (let i = 0; i < bins; i++) {
      const r = Math.min(
        east[i] ? (Math.sign(east[i]) * extent - x) / east[i] : Infinity,
        south[i] ? (Math.sign(south[i]) * extent - z) / south[i] : Infinity,
      )
      result[i] = (water - y) / r
    }
  function edge(a, b) {
    let i = phase[a],
      j = phase[b]
    if (j - i > bins / 2) j -= bins
    if (i - j > bins / 2) j += bins
    // Internal edges have two orientations. Visit each once. A boundary
    // edge with no matching reverse half edge must be considered too.
    if (i > j) {
      if (!(
        (Math.abs(p[a * 3]) === extent && p[a * 3] === p[b * 3]) ||
        (Math.abs(p[a * 3 + 2]) === extent && p[a * 3 + 2] === p[b * 3 + 2])
      ))
        return
      const t = j
      j = i
      i = t
    }
    const first = Math.ceil(i)
    if (first > j) return
    const ax = p[3 * a] - x,
      ay = p[3 * a + 1] - y,
      az = p[3 * a + 2] - z
    const bx = p[3 * b] - x,
      by = p[3 * b + 1] - y,
      bz = p[3 * b + 2] - z
    const det = ax * bz - az * bx
    if (det === 0) return
    // Plane through the eye and the edge. Every direction in the
    // angular interval intersects that edge with slope dx*sx+dz*sz.
    const sx = (ay * bz - az * by) / det,
      sz = (ax * by - ay * bx) / det
    for (let k = first; k <= j; k++) {
      const index = k & (bins - 1)
      const h = east[index] * sx + south[index] * sz
      if (h > result[index]) result[index] = h
    }
  }
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k],
      b = indices[k + 1],
      c = indices[k + 2]
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  if (!result.every(Number.isFinite)) throw Error('지형에 닿지 않은 광선이 있습니다.')
  return result
}
