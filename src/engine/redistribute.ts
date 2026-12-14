import type { TerrainMesh } from './adaptive.js'
import { windFrame } from './sand.js'
import { rad, smooth } from './time.js'
import { trailField } from './trail.js'
import type { World } from './world.js'

type Site = NonNullable<World['terrain']['elevation']>

// A piecewise linear height change integrates as projected triangle area
// times mean vertex change. Weight by this area rather than vertex count:
// detail sites can have many more vertices on one side of the same ridge.
function surfaceWeights({ positions: p, indices }: TerrainMesh) {
  const area = new Float64Array(p.length / 3)
  const grade = new Float64Array(area.length)
  const pitch = new Float64Array(area.length)
  for (let k = 0; k < indices.length; k += 3) {
    const a = 3 * indices[k],
      b = 3 * indices[k + 1],
      c = 3 * indices[k + 2]
    const dx = p[b] - p[a],
      dy = p[b + 1] - p[a + 1],
      dz = p[b + 2] - p[a + 2]
    const ex = p[c] - p[a],
      ey = p[c + 1] - p[a + 1],
      ez = p[c + 2] - p[a + 2]
    const share = Math.abs(dx * ez - dz * ex) / 6
    const rise = Math.hypot(dy * ez - dz * ey, dx * ey - dy * ex) / 6
    for (let i = k; i < k + 3; i++) {
      area[indices[i]] += share
      grade[indices[i]] += rise
      // Mean triangle scale. The support area alone oscillates with
      // vertex valence on an otherwise uniform bintree lattice.
      pitch[indices[i]] += share * Math.sqrt(share * 6)
    }
  }
  return { area, grade, pitch }
}

// One authoring-time redistribution on the finished mesh. Each obstacle
// has a local windward source and lee sink. Limit both by the smaller
// volume, then write the net change once. No time-step or camera input.
export function redistributeSand(mesh: TerrainMesh, site: Site) {
  const dunes = site.dunes
  const limit = dunes?.bankHeight
  if (!dunes || limit === undefined) return
  const p = mesh.positions
  const offsets = new Float32Array(p.length / 3)
  if (!limit || !site.outcrops?.length) return { offsets, removed: 0, deposited: 0 }
  const { area, grade, pitch } = surfaceWeights(mesh)
  const wind = windFrame(dunes.heading)
  const trail = site.trail && trailField(site.trail)
  const delta = new Float64Array(area.length)
  const ids = new Uint32Array(area.length)
  const weights = new Float64Array(area.length)
  const maxCut = Math.min(0.48, limit * 0.4)
  // Stable order also fixes how intersecting footprints share their caps.
  for (const f of [...site.outcrops].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const { center, heading, length, width, rise } = f
    const angle = rad(heading - dunes.heading)
    const a = Math.cos(angle),
      b = Math.sin(angle)
    const h = length / 2,
      w = width / 2
    // Ellipse chords in wind space have a common linear shear.
    const radius = Math.hypot(b * h, a * w)
    const depth = (h * w) / radius
    const skew = (a * b * (h * h - w * w)) / (radius * radius)
    const thickness = Math.min(limit, rise * 0.24, radius * 0.22)
    const reach = Math.min(64, rise * 3.2, radius * 5)
    const extent = 2 * (Math.max(h, w) + reach) + radius
    let n = 0,
      source = 0,
      sink = 0
    for (let i = 0; i < area.length; i++) {
      const x = p[3 * i],
        z = p[3 * i + 2],
        dx = x - center[0],
        dz = z - center[1]
      if (Math.abs(dx) > extent || Math.abs(dz) > extent || !area[i]) continue
      const v = -dx * wind.z + dz * wind.x,
        side = Math.abs(v) / radius
      if (side >= 1.6) continue
      const u = dx * wind.x + dz * wind.z - skew * v
      const edge = depth * Math.sqrt(Math.max(0, 1 - (side / 1.12) ** 2))
      const toe = (Math.abs(u) - edge) / reach
      const lee = u > 0
      if (lee ? side >= 1.12 || toe >= 1 : toe >= 2.3) continue
      const resolved = 1 - smooth(0.12, 0.74, pitch[i] / (area[i] * Math.min(radius, reach)))
      let mobile = resolved * (1 - smooth(0.32, 0.68, grade[i] / area[i]))
      if (trail) mobile *= smooth(1.76, 3, trail.distance(x, z, 3 * trail.width) / trail.width)
      if (!mobile) continue
      // The shallow, broad deflation patch feeds a narrower tapering tail.
      const shoulder = smooth(-0.24, 0.06, toe) * smooth(0, 0.21, Math.abs(u) / reach)
      const shape = lee
        ? (1 - smooth(0, 1, toe)) * (1 - smooth(0.12, 1.12, side * (1 + Math.max(0, toe) * 0.81)))
        : (1 - smooth(0.12, 2.3, toe)) * (1 - smooth(0.27, 1.6, side))
      const change =
        mobile *
        shape *
        shoulder *
        (lee ? Math.min(thickness, limit - delta[i]) : -Math.min(maxCut, maxCut + delta[i]))
      if (!change) continue
      ids[n] = i
      weights[n++] = change
      if (lee) sink += area[i] * change
      else source -= area[i] * change
    }
    if (source <= 0 || sink <= 0) continue
    const take = Math.min(1, sink / source),
      give = Math.min(1, source / sink)
    for (let j = 0; j < n; j++) delta[ids[j]] += weights[j] * (weights[j] > 0 ? give : take)
  }
  // Report the actual post-quantisation volumes of the Float32 mesh.
  let removed = 0,
    deposited = 0
  for (let i = 0; i < area.length; i++) {
    if (!delta[i]) continue
    const old = p[3 * i + 1]
    p[3 * i + 1] = old + delta[i]
    offsets[i] = p[3 * i + 1] - old
    const volume = offsets[i] * area[i]
    if (volume > 0) deposited += volume
    else removed -= volume
  }
  return { offsets, removed, deposited }
}
