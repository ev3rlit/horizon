import type { Patch } from './basin'
import { formation, recruitment, validateFormation, type Formation } from './succession'
import { grid, sampleAt, saturate, fade, distance, rootAddress } from './terrain'
import { connection, reach, sill, touches, vertex, type Site } from './flood'
import {
  autumn,
  succession,
  exposure,
  herbCover,
  herbHabitat,
  herbDay,
  lightAt,
  precipitation,
  waterDay,
} from './growing-season'

const { side, center } = grid
const length = side * side
const column = () => new Float32Array(length)
type Terrain = {
  key: number
  map: Uint8Array
  height: (x: number, s: number) => number
  patches: Patch[]
  population: number
}

export function growingConditions(coords: Float32Array, ground: Float32Array, substrate: Float32Array) {
  const rain = precipitation(coords)
  const capacity = column(),
    habitat = column(),
    meadow = column(),
    moisture = column()
  for (let j = 1; j < side - 1; j++) {
    const ds = coords[j + 1] - coords[j - 1]
    for (let i = 1; i < side - 1; i++) {
      const k = i + j * side
      const dx = (ground[k + 1] - ground[k - 1]) / (coords[i + 1] - coords[i - 1])
      const dz = (ground[k + side] - ground[k - side]) / ds
      const slope = Math.sqrt(dx * dx + dz * dz)
      const bank = 1 - fade(1.5, 9, ground[k])
      const depth = saturate(1 - slope * 1.3)
      capacity[k] = 28 + 38 * depth + 41 * substrate[k] + 12 * bank
      moisture[k] = saturate(
        0.02 + 0.25 * rain[k] + 0.094 * depth + 0.24 * substrate[k] + 0.19 * bank - 0.14 * slope,
      )
      habitat[k] = depth * fade(0, 0.95, ground[k]) * (1 - fade(475, 735, ground[k]))
      meadow[k] = herbHabitat(ground[k], slope)
    }
  }
  return { rain, capacity, habitat, meadow, moisture }
}

export type Weather = typeof autumn
export type WeatherInput = Partial<Weather>

/** The terrain, mature stands and understorey share one revision. Only the
 * observation texture is quantized. Neither display density nor camera
 * time is an input to this model. */
export function catchment(
  land: Terrain,
  ground: Float32Array,
  initial: ReturnType<typeof growingConditions>,
  coords: Float32Array,
  beam: Float32Array,
  initialForest: Formation,
) {
  const { map } = land
  const cellSpan = Float32Array.from({ length: side - 1 }, (_, i) => distance(i + 1) - distance(i))
  const nursery = recruitment(land, ground, initial, coords, beam)
  let plan = { ...formation },
    weather = { ...autumn }
  let history: ReturnType<typeof nursery.establish>
  const wet = column()
  const broad = column()
  let broadleaf = 0
  const originalHeight = sill.vertices.map((k) => ground[k])
  const { rain, capacity, meadow } = initial
  const soil = column(),
    surface = column(),
    crown = column()
  const days = new Uint32Array(length),
    consecutive = new Uint8Array(2 * length)
  let grass = column(),
    next = column()
  const pixels = new Uint8Array(map.length)
  let controls = { ...autumn },
    day = 0,
    revision = 0
  let level = connection(ground)
  const sun = (k: number) => map[4 * k + 2] / 255

  function canopy() {
    crown.fill(0)
    broad.fill(0)
    broadleaf = 0
    let count = 0
    for (const { trees } of land.patches) {
      count += trees.length / 4
      for (let t = 0; t < trees.length; t += 4) {
        const u = sampleAt(trees[t]),
          v = sampleAt(trees[t + 2] - center)
        const i = Math.floor(u),
          j = Math.floor(v),
          k = j * side + i
        const leaf = Math.floor(trees[t + 3] / 32) % 32 >= 16
        if (leaf) broadleaf++
        const radius = (trees[t + 3] % 32) * (leaf ? 0.323 : 0.21)
        const mass = (Math.PI * radius * radius) / (cellSpan[i] * cellSpan[j])
        const x = u - i,
          z = v - j
        crown[k] += mass * (1 - x) * (1 - z)
        crown[k + 1] += mass * x * (1 - z)
        crown[k + side] += mass * (1 - x) * z
        crown[k + side + 1] += mass * x * z
        if (leaf) {
          broad[k] += mass * (1 - x) * (1 - z)
          broad[k + 1] += mass * x * (1 - z)
          broad[k + side] += mass * (1 - x) * z
          broad[k + side + 1] += mass * x * z
        }
      }
    }
    land.population = count
    for (let k = 0; k < length; k++) {
      broad[k] /= Math.max(1, crown[k])
      crown[k] = saturate(crown[k])
      map[k * 4 + 3] = Math.round(crown[k] * 255)
    }
  }

  function reform(target: Formation, climate: Weather = controls) {
    validateFormation(target)
    check(climate)
    if (climate.open !== controls.open) cut(climate.open)
    plan = { ...target }
    controls = { ...climate }
    weather = { ...climate }
    day = 0
    days.fill(0)
    consecutive.fill(0)
    surface.fill(0)
    history = nursery.establish(plan, weather, level, wet)
    canopy()
    for (let k = 0; k < length; k++) {
      soil[k] = capacity[k] * wet[k]
      grass[k] = herbCover(
        meadow[k],
        wet[k],
        lightAt(sun(k), crown[k]),
        level[k] <= weather.stage && ground[k] < weather.stage,
      )
    }
    publish()
  }
  function cut(open: boolean) {
    for (let i = 0; i < sill.vertices.length; i++) {
      const k = sill.vertices[i]
      ground[k] = open ? Math.min(sill.height, originalHeight[i]) : originalHeight[i]
      const height = (ground[k] + 32) * 16
      map[k * 4] = height >>> 8
      map[k * 4 + 1] = height & 255
    }
    level = connection(ground)
  }

  // Patch identity is a cache key. Replace just the stands whose trees were
  // removed or whose root heights changed when the sill was excavated.
  function stands(gap?: Site, reseat = false) {
    let changed = false
    const patches = land.patches.map((p) => {
      if (gap && Math.hypot(p.x - gap.x, p.s - gap.s) > p.radius + succession.gapRadius) return p
      if (reseat && Math.hypot(p.x - 42, p.s - 510) > p.radius + 45) return p
      if (!gap && !reseat && p.y - p.radius > reach.max) return p
      const a = p.trees
      let b: Float32Array | undefined
      let n = 0
      for (let t = 0; t < a.length; t += 4) {
        const x = a[t],
          s = a[t + 2]
        const y = reseat ? Math.fround(land.height(x, s) - 0.38) : a[t + 1]
        const tolerance =
          Math.floor(a[t + 3] / 32) % 32 >= 16 ? succession.broadleafDays : succession.coniferDays
        let drop = false
        if (gap) drop = (x - gap.x) ** 2 + (s - gap.s) ** 2 <= succession.gapRadius ** 2
        else if (!reseat && y < reach.max) {
          // The adjacent stem in the other triangle can be dry.
          const k = rootAddress(sampleAt(x), sampleAt(s - center))
          const wet = land.height(x, s) < controls.stage && touches(level, controls.stage, x, s)
          consecutive[k] = wet ? consecutive[k] + 1 : 0
          drop = consecutive[k] >= tolerance
        }
        if ((drop || y !== a[t + 1]) && !b) b = a.slice()
        if (drop) continue
        if (b) {
          b[n] = x
          b[n + 1] = y
          b[n + 2] = s
          b[n + 3] = a[t + 3]
        }
        n += 4
      }
      if (!b) return p
      changed = true
      return { ...p, trees: b.subarray(0, n) }
    })
    if (changed) {
      land.patches = patches
      canopy()
    }
    return changed
  }
  function localSeeds(k: number) {
    if (k < side || k >= length - side || k % side === 0 || k % side === side - 1) return 0
    return 0.4 * grass[k] + 0.15 * (grass[k - 1] + grass[k + 1] + grass[k - side] + grass[k + side])
  }
  function tick() {
    for (let k = 0; k < length; k++) {
      if (!capacity[k]) continue
      const flood = level[k] <= controls.stage && ground[k] < controls.stage
      const light = lightAt(sun(k), crown[k])
      const wind = controls.wind * exposure(ground[k], crown[k])
      const budget = waterDay(
        soil[k],
        surface[k],
        capacity[k],
        rain[k] * controls.rain,
        flood,
        light,
        wind,
        crown[k],
      )
      surface[k] = budget.surface
      soil[k] = budget.soil
      days[k] += Number(flood)
      next[k] = Math.min(
        meadow[k],
        herbDay(grass[k], localSeeds(k), soil[k] / capacity[k], light, flood),
      )
    }
    const swap = grass
    grass = next
    next = swap
    day++
    if (controls.stage > 0) stands()
    else consecutive.fill(0)
  }

  // Fit the fields in the original RGBA8 upload. R/G stay the exact terrain.
  // B = sky 4 + wetness 4, A = connected 1 + crown 3 + herbs 4.
  function publish() {
    for (let k = 0; k < length; k++) {
      const p = 4 * k
      pixels[p] = map[p]
      pixels[p + 1] = map[p + 1]
      pixels[p + 2] =
        (Math.round(map[p + 2] / 17) << 4) | Math.round((15 * soil[k]) / (capacity[k] || 1))
      pixels[p + 3] =
        (level[k] <= controls.stage ? 128 : 0) |
        (Math.round(7 * crown[k]) << 4) |
        Math.round(15 * grass[k])
    }
    revision++
  }
  function check(v: Weather) {
    if (
      !Number.isFinite(v.stage) ||
      v.stage < 0 ||
      v.stage > reach.max ||
      !Number.isFinite(v.rain) ||
      v.rain < 0 ||
      v.rain > 40 ||
      !Number.isFinite(v.wind) ||
      v.wind < 0 ||
      v.wind > 3 ||
      typeof v.open !== 'boolean'
    )
      throw RangeError('Invalid catchment conditions')
  }
  function set(input: WeatherInput) {
    const v = { ...controls, ...input }
    check(v)
    const terrain = v.open !== controls.open
    const change = terrain || v.stage !== controls.stage
    controls = v
    if (terrain) {
      cut(v.open)
      stands(undefined, true)
    }
    if (change) publish()
  }
  function advance(n: number) {
    if (!Number.isInteger(n) || n < 1 || n > 31) throw RangeError('Expected 1 to 31 days')
    for (let d = 0; d < n; d++) tick()
    publish()
  }
  function clearGap(at: Site) {
    if (!Number.isFinite(at.x) || !Number.isFinite(at.s)) throw RangeError('Invalid gap')
    const before = land.population
    if (stands(at)) publish()
    return before - land.population
  }
  function reset() {
    reform(initialForest, autumn)
  }
  function sample(at: Site) {
    const k = vertex(at)
    return {
      height: ground[k],
      threshold: level[k],
      connected: level[k] <= controls.stage,
      depth: level[k] <= controls.stage ? Math.max(0, controls.stage - ground[k]) : 0,
      days: days[k],
      surface: surface[k],
      soil: soil[k],
      capacity: capacity[k],
      moisture: soil[k] / (capacity[k] || 1),
      rain: rain[k] * controls.rain,
      crown: crown[k],
      light: lightAt(sun(k), crown[k]),
      wind: controls.wind * exposure(ground[k], crown[k]),
      grass: grass[k],
      seeds: localSeeds(k),
    }
  }
  function floor(x: number, s: number) {
    const ground = land.height(x, s)
    return ground < controls.stage && touches(level, controls.stage, x, s) ? controls.stage : ground
  }
  let mixPixels: Uint8Array | undefined,
    mixRevision = -1
  function speciesMap() {
    if (!mixPixels) mixPixels = new Uint8Array(pixels.length)
    if (mixRevision !== revision) {
      mixPixels.set(pixels)
      for (let k = 0; k < length; k++) {
        mixPixels[4 * k + 2] = (pixels[4 * k + 2] & 240) | Math.round(15 * broad[k])
        mixPixels[4 * k + 3] = (pixels[4 * k + 3] & 240) | Math.round(15 * (crown[k] - broad[k]))
      }
      mixRevision = revision
    }
    return mixPixels
  }
  reset()
  return {
    reform,
    speciesMap,
    get stand() {
      return { plan, weather, ...history, broadleaf, conifer: land.population - broadleaf }
    },
    set,
    advance,
    clearGap,
    reset,
    sample,
    floor,
    pixels,
    capacity: Math.max(1, nursery.capacity),
    get weather(): Readonly<Weather> {
      return controls
    },
    get day() {
      return day
    },
    get revision() {
      return revision
    },
  }
}
