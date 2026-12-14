import type { TerrainMesh } from './adaptive.js'
import { readElevation, type ElevationGrid } from './elevation.js'
import { clamp, mix, smooth } from './time.js'
import { trailField } from './trail.js'
import type { World } from './world.js'

type Site = NonNullable<World['terrain']['elevation']>
type Parameters = NonNullable<Site['piedmont']>
type Noise = (x: number, z: number, seed: number) => number

// One weathering event on a fixed square survey. Split the load between
// ALL downhill neighbours. Strict descent makes this a DAG, even over
// quantised salt flats. The queue guarantees that each receiver has the
// entire upstream load before it sorts by grain size. Lengths in metres,
// volumes in m³ on the analysis grid, independent of camera and mesh LOD.
export function routeSediment(
  side: number,
  heights: Float32Array,
  pitch: number,
  erosion: number,
  runout: number,
  gravelShare = 0.68,
) {
  const count = side * side
  if (
    !Number.isInteger(side) ||
    side < 2 ||
    heights.length !== count ||
    ![pitch, erosion, runout, gravelShare].every(Number.isFinite) ||
    pitch <= 0 ||
    erosion < 0 ||
    runout <= 0 ||
    gravelShare < 0 ||
    gravelShare > 1
  )
    throw new RangeError('퇴적 계산에는 정사각형 표고 격자와 유효한 침식 깊이, 이동 거리가 필요합니다.')
  if (!heights.every(Number.isFinite)) throw new RangeError('표고가 유한한 수가 아닙니다.')
  const pending = new Uint8Array(count)
  const queue = new Uint32Array(count)
  const gravel = new Float64Array(count)
  const fines = new Float64Array(count)
  const offsets = new Float32Array(count)
  const drainage = new Float32Array(count).fill(1)
  const weights = new Float64Array(8)
  const steps = [-side - 1, -side, -side + 1, -1, 1, side - 1, side, side + 1]
  const inv = Math.SQRT1_2
  const lengths = [inv, 1, inv, 1, 1, inv, 1, inv]
  // A one-cell open boundary receives outflow and never supplies material.
  let end = 0
  for (let z = 1; z < side - 1; z++) {
    for (let x = 1; x < side - 1; x++) {
      const i = z * side + x
      const h = heights[i]
      let incoming = 0
      for (let k = 0; k < 8; k++) {
        const j = i + steps[k]
        if (heights[j] > h && j >= side && j < count - side && j % side && j % side !== side - 1)
          incoming++
      }
      pending[i] = incoming
      if (!incoming) queue[end++] = i
    }
  }
  let removed = 0,
    coarse = 0,
    fine = 0,
    trapped = 0,
    exported = 0
  // Limit the visible thickness at unresolved sinks, carrying surplus
  // forward wherever an outlet exists. Never turn a pit into a cone.
  const capacity = Math.min(pitch * 0.11, 4.5)
  for (let at = 0; at < end; at++) {
    const i = queue[at]
    let sum = 0,
      grade = 0
    for (let k = 0; k < 8; k++) {
      const slope = (Math.max(0, heights[i] - heights[i + steps[k]]) * lengths[k]) / pitch
      grade = Math.max(grade, slope)
      weights[k] = slope * slope
      sum += weights[k]
    }
    // Drainage area in m² feeds a bounded stream-power proxy (m=1/2,
    // n=1). No runoff is invented at a closed sink. Allow steep rock
    // to shed debris even near the divide where contributing area is low.
    const power = Math.sqrt(drainage[i]) * pitch * grade
    const entrained = smooth(8, 95, power) * smooth(0.045, 0.32, grade)
    const weathered = smooth(0.27, 0.91, grade)
    const release = Math.min(grade * pitch * 0.12, erosion * Math.max(weathered, entrained))
    removed += release
    // A break in slope shortens transport. Fine sediment remains mobile
    // on a shallow fan long after the angular clasts come to rest.
    const g = gravel[i] + release * gravelShare
    const f = fines[i] + release * (1 - gravelShare)
    const fall = (scale: number) => (sum ? -Math.expm1(-pitch / (scale * runout)) : 1)
    const restingG = g * fall(0.105 + 1.57 * smooth(0.07, 0.61, grade))
    const restingF = f * fall(0.42 + 4.9 * smooth(0.007, 0.28, grade))
    const fraction = sum ? capacity / Math.max(capacity, restingG + restingF) : 1
    gravel[i] = restingG * fraction
    fines[i] = restingF * fraction
    offsets[i] = -release
    const loadG = g - gravel[i],
      loadF = f - fines[i]
    if (!sum) continue
    for (let k = 0; k < 8; k++) {
      if (!weights[k]) continue
      const j = i + steps[k],
        share = weights[k] / sum
      if (pending[j] === 0) {
        exported += (loadG + loadF) * share
        continue
      }
      drainage[j] += drainage[i] * share
      gravel[j] += loadG * share
      fines[j] += loadF * share
      if (--pending[j] === 0) queue[end++] = j
    }
  }
  // Resolve the width of deposits across shallow fan channels. Apply each
  // pair transfer once in a separate buffer. A deposit cannot spill over
  // an adjacent bank higher than its capped surface. The diagonal weight
  // is 1/2. Even with eight lower neighbours a pass transfers at most 72%.
  const flux = new Float64Array(count)
  function spread(bed: Float64Array, rate: number) {
    flux.fill(0)
    function pair(a: number, b: number, weight: number) {
      const diff = bed[a] - bed[b]
      if (!diff) return
      const i = diff > 0 ? a : b,
        j = diff > 0 ? b : a
      const head = Math.min(capacity, bed[i]) + heights[i] - heights[j]
      if (head <= 0) return
      const move = weight * rate * Math.min(Math.abs(diff), head)
      flux[i] -= move
      flux[j] += move
    }
    for (let z = 1; z < side - 1; z++)
      for (let x = 1; x < side - 1; x++) {
        const i = z * side + x
        if (x < side - 2) pair(i, i + 1, 1)
        if (z === side - 2) continue
        pair(i, i + side, 1)
        if (x < side - 2) pair(i, i + side + 1, 0.5)
        if (x > 1) pair(i, i + side - 1, 0.5)
      }
    for (let i = 0; i < count; i++) bed[i] += flux[i]
  }
  if (removed) {
    const factor = Math.min(1, runout / (pitch * 8))
    for (let pass = 0; pass < 3; pass++) {
      if (pass < 2 && gravelShare > 0) spread(gravel, 0.075 * factor)
      if (gravelShare < 1) spread(fines, 0.12 * factor)
    }
  }
  for (let i = 0; i < count; i++) {
    const sum = gravel[i] + fines[i]
    if (sum > capacity) {
      const fraction = capacity / sum
      gravel[i] *= fraction
      fines[i] *= fraction
      trapped += sum - capacity
    }
    coarse += gravel[i]
    fine += fines[i]
    offsets[i] += gravel[i] + fines[i]
  }
  const area = pitch * pitch
  const budget = {
    removed: removed * area,
    gravel: coarse * area,
    fines: fine * area,
    trapped: trapped * area,
    exported: exported * area,
  }
  return { side, offsets, gravel: Float32Array.from(gravel), fines: Float32Array.from(fines), budget }
}

export type Piedmont = {
  // Interleaved bedrock, gravel, loose sand and dry earth, in this order.
  weights: Float32Array
  offsets: Float32Array
  budget: ReturnType<typeof routeSediment>['budget']
}

export function deposit(mesh: TerrainMesh, world: World, grid: ElevationGrid, layer: Parameters) {
  const site = world.terrain.elevation!
  const side = Math.min(1025, grid.side)
  const pitch = 32000 / (side - 1)
  const heights = new Float32Array(side * side)
  const stride = (grid.side - 1) / (side - 1)
  for (let i = 0; i < heights.length; i++) {
    const col = i % side,
      row = Math.floor(i / side)
    const x = col * pitch - 16000,
      z = row * pitch - 16000
    const h = Number.isInteger(stride)
      ? grid.heights[(row * grid.side + col) * stride]
      : readElevation(grid, x, z)
    heights[i] =
      ((h - site.datum - (x * site.grade[0] + z * site.grade[1]) * 0.001) * world.terrain.relief) / 1600
  }
  const survey = { id: grid.id, side, heights }
  const fields = routeSediment(side, heights, pitch, layer.erosion, layer.runout, layer.gravelShare)
  const trail = site.trail && trailField(site.trail)
  const p = mesh.positions
  const offsets = new Float32Array(p.length / 3)
  const weights = new Float32Array(offsets.length * 4)
  for (let i = 0; i < offsets.length; i++) {
    const x = p[3 * i],
      z = p[3 * i + 2]
    const protection = trail
      ? smooth(0, 1, trail.distance(x, z, trail.width * 3) / trail.width - 0.5)
      : 1
    const before = p[3 * i + 1]
    p[3 * i + 1] += readElevation(survey, x, z, fields.offsets) * protection
    offsets[i] = p[3 * i + 1] - before
    // Temporary thicknesses are consumed once after all bed edits.
    weights[4 * i + 1] = readElevation(survey, x, z, fields.gravel)
    weights[4 * i + 2] = readElevation(survey, x, z, fields.fines)
  }
  mesh.piedmont = { weights, offsets, budget: fields.budget }
}

// Use the actual triangle normals on ridges and artist-authored outcrops.
// Areas in plan view keep tiny triangles from dominating coarse neighbours.
function slopes({ positions: p, indices }: TerrainMesh) {
  const n = new Float32Array(p.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3
    const u = p[b] - p[a],
      v = p[b + 1] - p[a + 1],
      w = p[b + 2] - p[a + 2]
    const x = p[c] - p[a],
      y = p[c + 1] - p[a + 1],
      z = p[c + 2] - p[a + 2]
    const nx = v * z - w * y,
      ny = w * x - u * z,
      nz = u * y - v * x
    for (let k = i; k < i + 3; k++) {
      const j = indices[k] * 3
      n[j] += nx
      n[j + 1] += ny
      n[j + 2] += nz
    }
  }
  return n
}

export function classify(mesh: TerrainMesh, world: World, noise: Noise) {
  const site = world.terrain.elevation!
  const layer = site.piedmont!
  const wind = site.dunes!
  const a = (wind.heading * Math.PI) / 180,
    dx = Math.sin(a) / wind.wavelength,
    dz = -Math.cos(a) / wind.wavelength
  const trail = site.trail && trailField(site.trail)
  const { weights, offsets } = mesh.piedmont!
  const n = slopes(mesh)
  const p = mesh.positions
  for (let i = 0; i < offsets.length; i++) {
    const k = 4 * i,
      j = 3 * i
    const x = p[j],
      z = p[j + 2]
    const coarse = weights[k + 1],
      fine = weights[k + 2]
    const grade = Math.hypot(n[j], n[j + 2]) / Math.max(Math.abs(n[j + 1]), 1e-8)
    const wash = noise(x / 105 + z / 177, z / 53, world.seed + 740)
    const bar = noise(x / 17 - z / 29, z / 13, world.seed + 741)
    const mottling = (wash - 0.5) * 0.66 + (bar - 0.5) * 0.34
    const low = 1 - smooth(-4, 15, p[j + 1] - layer.basinLevel + 9 * mottling)
    const flat = 1 - smooth(0.023, 0.19, grade)
    const basin = low * flat
    const exposure = smooth(0.24, 0.7, grade + 0.115 * mottling)
    const cut = smooth(0.04, 1.1, -offsets[i])
    const rock = mix(exposure, 1, cut * 0.56)
    const fan = 1 - Math.exp(-coarse * 2.45)
    const silt = 1 - Math.exp(-fine * 3.2)
    const shade = mesh.windShadow?.[i] ?? 0
    const rubble = smooth(0.025, 0.27, grade + 0.09 * mottling) * 0.71
    const pavement = 0.34 + 0.81 * mottling + 0.56 * fan + rubble - 0.36 * silt - 0.24 * shade
    const gravel = (1 - rock) * clamp(pavement) * (1 - 0.96 * basin)
    const left = Math.max(0, 1 - rock - gravel)
    const mud = clamp(0.13 + 0.79 * basin + 0.51 * silt - 0.77 * mottling - 0.26 * shade)
    const earth = left * mud
    weights[k] = rock
    weights[k + 1] = gravel
    weights[k + 2] = left - earth
    weights[k + 3] = earth
    // Accumulate a low sand mantle on sheltered, shallow ground only.
    // This wind contribution is separate from the mineral transport budget.
    if (wind.height && shade && flat) {
      const protect = trail ? smooth(0.6, 2, trail.distance(x, z, 3 * trail.width) / trail.width) : 1
      const lobe = noise((x * dx + z * dz) * 0.58, (x * dz - z * dx) * 1.67, world.seed + 742)
      p[j + 1] += wind.height * weights[k + 2] * shade * flat * protect * (0.24 + 0.76 * lobe)
    }
  }
}
