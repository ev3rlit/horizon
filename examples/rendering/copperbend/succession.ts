import type { Patch } from './basin'
import type { Weather, growingConditions } from './ecology'
import { touches } from './flood'
import { exposure } from './growing-season'
import { fade, field, grid, saturate } from './terrain'

// Each triangle can support a stem. The supply is relative to the default
// seed rain. It determines arrival, never a target population.
export const maxSupply = 2
export const formation = { years: 50, conifer: 1, broadleaf: 1 }
export type Formation = typeof formation
export const decade = 10
const { side, center, tile } = grid
const size = side * side
type Substrate = ReturnType<typeof growingConditions>
type BasinInputs = {
  key: number
  map: Uint8Array
  height: (x: number, s: number) => number
  patches: Patch[]
}

// Independent events: rejecting a site never consumes another site's draw.
function draw(key: number, cell: number, round: number, channel: number) {
  let k =
    key ^ Math.imul(cell, 0x9e3779b1) ^ Math.imul(round, 0x85ebca6b) ^ Math.imul(channel, 0x27d4eb2d)
  k = Math.imul(k ^ (k >>> 16), 0x7feb352d)
  k = Math.imul(k ^ (k >>> 15), 0x846ca68b)
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296
}

export function validateFormation(plan: Formation) {
  if (
    !Number.isInteger(plan.years) ||
    plan.years < 0 ||
    plan.years > formation.years ||
    plan.years % decade ||
    ![plan.conifer, plan.broadleaf].every((v) => Number.isFinite(v) && v >= 0 && v <= maxSupply)
  )
    throw RangeError('Expected decades 0–50 and seed supplies in [0,2]')
}

/** A signed cohort is positive for broadleaves and negative for conifers.
 * Only earlier cohorts supply seeds and cast shade. All cells in the same
 * round therefore see the same neighbours, including across tile edges. */
export function recruitment(
  land: BasinInputs,
  ground: Float32Array,
  site: Substrate,
  coords: Float32Array,
  beam: Float32Array,
) {
  const { key, map } = land
  const incoming = field(key + 391)
  const source = new Float32Array(size)
  const cells: number[] = []
  for (let j = 3; j < side - 3; j++)
    for (let i = 3; i < side - 3; i++) {
      const k = i + j * side
      if (
        coords[i + 1] - coords[i] > 17 ||
        coords[j + 1] - coords[j] > 17 ||
        ground[k] > 735 ||
        !site.habitat[k]
      )
        continue
      cells.push(k)
      source[k] = saturate(
        0.48 +
          0.83 * incoming(coords[i] * 0.0037, coords[j] * 0.0037) +
          0.24 * incoming(coords[i] * 0.014, coords[j] * 0.014),
      )
    }
  const active = Uint32Array.from(cells)
  const birth = new Int8Array(2 * size)
  const vigour = new Float32Array(birth.length)
  const tops = new Float32Array(size)
  // Each triangle shares three edges with opposing triangles and a
  // vertex with six nearby triangles of its own orientation.
  const neighbours = [1, -1, 1 - 2 * side, -2, 2, -2 * side, 2 * side, 2 * side - 2, 2 - 2 * side]
  const reverse = neighbours.map((offset) => -offset)
  // Fold the draw uniformly into its terrain triangle. A narrow margin
  // keeps opposite stems apart and the same address after quantization.
  function rootAt(id: number, t: number) {
    const k = id >>> 1,
      i = k % side,
      j = Math.floor(k / side)
    let u = draw(key, id, t, 1),
      v = draw(key, id, t, 2)
    if (u + v > 1) {
      u = 1 - u
      v = 1 - v
    }
    u = 0.075 + 0.74 * u
    v = 0.075 + 0.74 * v
    if (id & 1) {
      u = 1 - u
      v = 1 - v
    }
    const x = Math.fround(coords[i] + u * (coords[i + 1] - coords[i]))
    const s = Math.fround(center + coords[j] + v * (coords[j + 1] - coords[j]))
    return { x, s, y: land.height(x, s) }
  }
  function mean(a: Float32Array, k: number, tip: number) {
    return (a[tip] + a[k + 1] + a[k + side]) / 3
  }

  function establish(plan: Formation, weather: Weather, level: Float32Array, wet: Float32Array) {
    validateFormation(plan)
    birth.fill(0)
    const rounds = plan.years / decade
    let local = 0
    // Water reserve for the establishment climate. The daily budget starts
    // from this value; a later rain event cannot rewrite a cohort's history.
    for (let k = 0; k < size; k++) {
      const bank = 1 - fade(weather.stage, weather.stage + 4, level[k])
      wet[k] = saturate(
        site.moisture[k] * (0.28 + (0.72 * weather.rain) / 2) + 0.22 * bank - 0.073 * (weather.wind - 1),
      )
    }
    for (let t = 1; t <= rounds; t++) {
      for (let n = 0; n < active.length; n++) {
        const k = active[n]
        for (let half = 0; half < 2; half++) {
          const id = 2 * k + half
          if (birth[id]) continue
          const tip = k + half * (side + 1)
          const y = mean(ground, k, tip)
          const moisture = mean(wet, k, tip)
          const wind = weather.wind * exposure(y, 0)
          const open = mean(site.habitat, k, tip) * (1 - 0.81 * fade(1.1, 3, wind))
          if (open <= 0 || moisture < 0.14) continue
          let pine = 0,
            leaf = 0,
            pressure = 0
          for (const offset of half ? reverse : neighbours) {
            const old = birth[id + offset]
            const age = t - Math.abs(old)
            if (!old || age <= 0) continue
            // Older neighbours intercept light and draw from the root layer.
            const shade = Math.min(1, age * 0.48)
            pressure += shade
            if (old > 0) leaf += shade
            else pine += shade
          }
          const upwind = birth[id - 6]
          if (upwind && Math.abs(upwind) < t) {
            if (upwind > 0) leaf += wind
            else pine += wind
          }
          const sky = (map[4 * tip + 2] + map[4 * (k + 1) + 2] + map[4 * (k + side) + 2]) / 765
          const light = sky * (1 - 0.087 * pressure)
          const available = Math.max(0, moisture - 0.013 * pressure)
          const fertility = mean(site.capacity, k, tip) / 105
          const cold = fade(65, 420, y)
          const space = open * (1 - 0.091 * pressure)
          const pineSite =
            space *
            fade(0.135, 0.35, available) *
            (1 - 0.94 * fade(0.49, 0.77, available)) *
            (0.62 + 0.38 * light) *
            (0.9 + 0.1 * cold)
          const leafSite =
            space * fade(0.31, 0.64, available) * (0.22 + 0.78 * light) * (1 - 0.91 * cold) * fertility
          const p0 = plan.conifer * (0.04 + 0.43 * source[k])
          const b0 = plan.broadleaf * (0.05 + 0.62 * (1 - source[k]))
          const p = pineSite * (p0 + 0.108 * pine)
          const b = leafSite * (b0 + 0.17 * leaf)
          if (draw(key, id, t, 3) >= p + b) continue
          const { x, s, y: root } = rootAt(id, t)
          if (root < 1.3 || root > 735 || (root <= weather.stage && touches(level, weather.stage, x, s)))
            continue
          const broad = draw(key, id, t, 4) * (p + b) < b
          birth[id] = broad ? t : -t
          const external = broad ? b0 * leafSite : p0 * pineSite
          if (draw(key, id, t, 5) * (broad ? b : p) >= external) local++
          vigour[id] = saturate(
            0.31 +
              0.31 * fertility +
              0.24 * light +
              0.29 * (broad ? leafSite : pineSite) -
              0.033 * pressure,
          )
        }
      }
    }

    // Build renderer records only after solving the shared population.
    // Growth is indexed by age, so the same recruits persist on a replay.
    const patches: Patch[] = []
    const cohortSizes = Array.from({ length: rounds }, () => 0)
    tops.set(ground)
    for (const patch of land.patches) {
      const trees: number[] = []
      for (let j = patch.j; j < patch.j + tile; j++)
        for (let i = patch.i; i < patch.i + tile; i++) {
          const k = i + j * side
          for (let id = k * 2; id < k * 2 + 2; id++) {
            const t = Math.abs(birth[id])
            if (!t) continue
            cohortSizes[t - 1]++
            const broad = birth[id] > 0
            const { x, s, y: root } = rootAt(id, t)
            const variation = Math.floor(draw(key, id, t, 6) * 16) + (broad ? 16 : 0)
            const age = rounds - t + 1
            const adult =
              (broad ? 9 + 12 * draw(key, id, t, 7) : 12 + 14 * draw(key, id, t, 7)) *
              (0.58 + 0.48 * vigour[id])
            const height = adult * (1 - Math.exp(-age * (broad ? 0.69 : 0.48)))
            trees.push(x, root - 0.38, s, height + variation * 32)
            tops[k] = Math.max(tops[k], root + height * (broad ? 0.82 : 0.72))
          }
        }
      patches.push({ ...patch, trees: new Float32Array(trees) })
    }
    // Direct illumination for the renderer is distinct from the light
    // available before germination.
    for (let j = 0; j < side; j++) {
      let skyline = -500
      for (let i = 0; i < side; i++) {
        const k = j * side + i
        if (i) skyline -= 0.445 * (coords[i] - coords[i - 1])
        const top = tops[k]
        tops[k] = skyline
        skyline = Math.max(skyline, top)
      }
    }
    for (const patch of patches) {
      let index = 3
      for (let j = patch.j; j < patch.j + tile; j++)
        for (let i = patch.i; i < patch.i + tile; i++) {
          const k = i + j * side
          for (let id = k * 2; id < k * 2 + 2; id++) {
            if (!birth[id]) continue
            const crown =
              patch.trees[index - 2] + 0.38 + (patch.trees[index] % 32) * (birth[id] > 0 ? 0.82 : 0.72)
            patch.trees[index] += 1024 * Math.round(31 * fade(-7, 5, crown - tops[k]) * beam[k])
            index += 4
          }
        }
    }
    land.patches = patches
    return { cohortSizes, local }
  }
  return { establish, capacity: 2 * active.length }
}
