import { classify, deposit } from './piedmont.js'
import { prepareSurvey, reliefDetail, type Survey } from './landform.js'
import { redistributeSand } from './redistribute.js'
import { crestSources, refineWindShadow, sandBed } from './sand.js'
import { jointRelief } from './joints.js'
import { outcropRelief } from './outcrop.js'
import { trailField } from './trail.js'
import { ergHeight, vertexWindShadow } from './aeolian.js'
import { vertexRunoff, vertexShelter } from './shelter.js'
import { adaptive, type TerrainMesh } from './adaptive.js'
import { readElevation, type ElevationGrid } from './elevation.js'
import { mix, smooth } from './time.js'
import type { World } from './world.js'

export function hash(x: number, z: number, seed: number) {
  let v = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(z, 0x6c8e9cf5) ^ seed
  v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
  v = Math.imul(v ^ (v >>> 15), 0x846ca68b)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}

export function noise(x: number, z: number, seed: number, mask = -1) {
  const i = Math.floor(x),
    j = Math.floor(z)
  const u = smooth(0, 1, x - i),
    v = smooth(0, 1, z - j)
  const a = hash(i & mask, j & mask, seed),
    b = hash((i + 1) & mask, j & mask, seed)
  const c = hash(i & mask, (j + 1) & mask, seed),
    d = hash((i + 1) & mask, (j + 1) & mask, seed)
  return mix(mix(a, b, u), mix(c, d, u), v)
}

// Compile once per survey or mesh build. Sample the undeformed terrain
// for the path profile independently of the export resolution and LOD.
export function heightSampler(world: World, elevation?: ElevationGrid) {
  return sampler(
    world,
    elevation && world.terrain.elevation?.piedmont ? prepareSurvey(world, elevation, hash) : elevation,
  )
}
function sampler(world: World, elevation?: Survey) {
  if (world.terrain.elevation) {
    if (!elevation || elevation.id !== world.terrain.elevation.id)
      throw new Error('월드와 일치하는 표고 자료가 필요합니다.')
    const line = world.terrain.elevation.trail
    const lift = outcropRelief(world.terrain.elevation.outcrops, world.seed, noise)
    const trail =
      line && trailField(line, (x, z) => highland(world, x, z, 0.5, elevation, undefined, lift))
    return (x: number, z: number, spacing = 1) => highland(world, x, z, spacing, elevation, trail, lift)
  }
  return (x: number, z: number, spacing = 1) => proceduralHeight(world, x, z, spacing)
}

export function heightAt(world: World, x: number, z: number, spacing = 1, elevation?: ElevationGrid) {
  return heightSampler(world, elevation)(x, z, spacing)
}

function proceduralHeight(world: World, x: number, z: number, spacing: number) {
  const {
    seed,
    terrain: { profile, frequency, relief, valley },
  } = world
  const u = x / frequency,
    v = z / frequency
  const warp = noise(u * 0.86 + 11, v * 0.86, seed) - 0.5
  const width = Math.abs(x + valley * warp * 0.72)
  const side = smooth(0.58, 2.1, width / valley)
  const end = smooth(4600, 9500, -z)
  const mountain = Math.max(side, end)
  let r = u + 0.39 * warp,
    s = v + 0.37 * noise(u, v, seed + 3)
  let sum = 0,
    weight = 1,
    amplitude = 0.54
  for (let k = 0; k < 10 && frequency / 2 ** k > spacing * 0.75; k++) {
    const ridge = 1 - Math.abs(2 * noise(r, s, seed + 101 * k) - 1)
    sum += amplitude * ridge * ridge * weight
    weight = 0.42 + 0.58 * ridge
    amplitude *= 0.51
    const next = 1.64 * r + 1.27 * s
    s = 1.64 * s - 1.27 * r
    r = next
  }
  if (profile === 'alpine') {
    return relief * (mountain * (0.16 + sum * 1.2) + 0.081 * sum - 0.043)
  }
  const plateau = noise(u * 1.31 + warp * 0.45, v * 1.31, seed + 57) + sum * 0.17
  const cliff = smooth(0.5, 0.59, plateau) * 0.41 + smooth(0.64, 0.7, plateau) * 0.28
  return (
    relief * (mountain * (0.12 + cliff + sum * 0.36) + 0.074 * sum + 0.019 * Math.sin(v * 5 + warp * 4))
  )
}

// Continuous change in cell size concentrates vertices around the survey area.
export function terrainMesh(world: World, cells = 384, source?: ElevationGrid): TerrainMesh {
  const elevation =
    source && world.terrain.elevation?.piedmont ? prepareSurvey(world, source, hash) : source
  const terrain = buildMesh(world, cells, elevation)
  if (
    (world.terrain.snowDrift !== undefined ||
      world.terrain.elevation?.biome ||
      world.terrain.weathering !== undefined) &&
    elevation
  )
    terrain.shelter = vertexShelter(elevation, terrain.positions)
  const site = world.terrain.elevation
  if (site?.piedmont && elevation && source) {
    deposit(terrain, world, elevation, site.piedmont)
    terrain.reliefDetail = reliefDetail(world, source, terrain.positions, hash)
  }
  if (site?.dunes?.bankHeight !== undefined) terrain.sandBudget = redistributeSand(terrain, site)
  if (world.terrain.weathering !== undefined && elevation)
    terrain.runoff = vertexRunoff(elevation, terrain.positions)
  if (elevation && site?.dunes && (site.dunes.transport || terrain.runoff)) {
    terrain.windShadow = vertexWindShadow(
      elevation,
      terrain.positions,
      site.dunes.heading,
      world.terrain.relief,
      site.grade,
    )
    if (site.dunes.transport) {
      refineWindShadow(terrain, site, terrain.windShadow)
      if (terrain.piedmont) classify(terrain, world, noise)
      if (site.biome === 'sandstone' || terrain.piedmont)
        terrain.sandBed = sandBed(terrain, site.focus ?? [0, 0])
      terrain.crests = crestSources(terrain, site, world.seed)
    }
  }
  return terrain
}
function buildMesh(world: World, cells: number, elevation?: Survey): TerrainMesh {
  const sample = sampler(world, elevation)
  if (world.terrain.elevation?.sampling === 'adaptive') {
    if (!elevation || elevation.id !== world.terrain.elevation.id)
      throw new Error('월드와 일치하는 표고 자료가 필요합니다.')
    return adaptive(world, cells, elevation, sample)
  }
  const row = cells + 1,
    positions = new Float32Array(row * row * 3),
    indices = new Uint32Array(cells * cells * 6)
  const [cx, cz] = world.terrain.elevation?.focus ?? [0, 0]
  const axis = (i: number, center: number) => {
    const a = (i * 2) / cells - 1
    if (world.terrain.elevation) {
      const near = 94
      return center + near * a + (16000 - Math.sign(a) * center - near) * a * Math.abs(a) ** 3.18
    }
    return 3200 * a + 12800 * a ** 5
  }
  let p = 0,
    j = 0
  for (let iz = 0; iz <= cells; iz++) {
    const z = axis(iz, cz)
    for (let ix = 0; ix <= cells; ix++) {
      const x = axis(ix, cx)
      const spacing = Math.max(
        axis(ix + 0.5, cx) - axis(ix - 0.5, cx),
        axis(iz + 0.5, cz) - axis(iz - 0.5, cz),
      )
      positions[p++] = x
      positions[p++] = sample(x, z, spacing)
      positions[p++] = z
      if (ix < cells && iz < cells) {
        const a = iz * row + ix
        indices[j++] = a
        indices[j++] = a + row
        indices[j++] = a + 1
        indices[j++] = a + 1
        indices[j++] = a + row
        indices[j++] = a + row + 1
      }
    }
  }
  return { positions, indices }
}

// Periodic, linear data. R stores a fractal field, GB two independent noise bands.
export function noiseTile(seed: number, size = 512) {
  const texels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (x + y * size) * 4
      let sum = 0,
        w = 0.46
      for (let j = 0; j < 6; j++) {
        const n = 8 << j
        sum += w * noise((x * n) / size, (y * n) / size, seed + j, n - 1)
        w *= 0.55
      }
      texels[i] = Math.round(255 * sum)
      texels[i + 1] = 255 * noise((x * 128) / size, (y * 128) / size, seed + 8, 127)
      texels[i + 2] = 255 * noise((x * 128) / size, (y * 128) / size, seed + 9, 127)
      texels[i + 3] = 255
    }
  return texels
}

// Combine a surveyed valley with shorter wavelengths and a shallow braid
// of channels. The grade in metres/km removes the mean fall of the bed
// for a horizontal water plane. This is a landform model, not a flow solver.
function highland(
  world: World,
  x: number,
  z: number,
  spacing: number,
  grid: Survey,
  trail?: ReturnType<typeof trailField>,
  lift?: ReturnType<typeof outcropRelief>,
) {
  const { terrain, seed } = world
  const {
    datum,
    grade,
    channelDepth,
    channelOffset,
    incision = 0,
    dunes,
    biome,
    jointing = 0,
  } = terrain.elevation!
  const scale = terrain.relief / 1600
  const sourceHeight = grid.sample ? grid.sample(x, z, spacing) : readElevation(grid, x, z)
  const y = (sourceHeight - datum - (x * grade[0] + z * grade[1]) * 0.001) * scale
  const upland = smooth(4, 76, y)
  const wear = trail?.wear(x, z, spacing) ?? 0
  const rut = wear * (trail?.depth ?? 0)
  const ground = (base: number) => {
    const y = lift ? base + lift(x, z, spacing) : base
    return trail ? trail.shape(x, z, spacing, y) - rut : y
  }
  // Surveyed fans and tributaries already carry coherent relief. The
  // generic sandstone ridges and valley functions would stamp over it.
  if (terrain.elevation!.piedmont) return ground(y)
  const wavelength = Math.max(10, terrain.frequency)
  const u = x / wavelength,
    v = z / wavelength
  const f = (x: number, z: number, k: number) => noise(x, z, seed + k) - 0.5
  const w = f(u * 0.92, v * 0.92, 3)
  const broad = f(u * 1.8 + w * 1.3, v * 1.9, 43)
  const inland = biome === 'sandstone'
  // Geometric cuts are bounded in metres, band limited and taper to zero
  // before reaching flat shorelines or distant, under-resolved triangles.
  let cut = 0
  if (incision && upland && spacing < 100) {
    if (!grid.channels) throw new Error('절개에 필요한 배수망 자료가 없습니다.')
    cut = readElevation(grid, x, z, grid.channels) * incision * upland * (1 - smooth(36, 100, spacing))
  }
  if (terrain.profile === 'desert')
    return ground(ergHeight(world, grid, x, z, spacing, y - cut, sourceHeight, noise))
  let beach = 0
  if (dunes && !inland && y < 48) {
    const h = (dunes.heading * Math.PI) / 180
    const u = (Math.sin(h) * x - Math.cos(h) * z) / dunes.wavelength
    const v = (Math.cos(h) * x + Math.sin(h) * z) / dunes.wavelength
    const warp = f(u * 1.25, v * 1.4, 273) * 0.42
    const crest = noise(u * 0.77 + warp, v * 1.62 + warp, seed + 274)
    const cross = noise(u * 1.81, v * 3.94 + warp, seed + 275)
    const field = noise(u * 0.34 + warp * 0.2, v * 0.55, seed + 276)
    const mound = smooth(0.33, 0.76, crest * 0.54 + cross * 0.18 + field * 0.28)
    const dry = smooth(-1.23, 0.84, y)
    const sand = f(u * 4.1, v * 8.74, 277) * 0.225 * (1 - smooth(0.3, 1.25, spacing))
    const frequency = 1 - smooth(0.12, 0.78, spacing / dunes.wavelength)
    beach =
      y * 0.72 + dry * dunes.height * ((mound * mound * 0.88 + field * 0.45 - 0.32) * frequency + sand)
    if (y <= 3.5) return ground(beach)
  }
  const bank = terrain.valley
  // Orient the channels along the long axis of the drainage basin.
  const across = (z - channelOffset) / bank
  const axis = across + w * 0.41 + f(u * 0.42, across * 0.95, 106) * 0.38
  const tributary = (dx: number, k: number) => {
    const t = u * 1.24 + dx
    return Math.abs(
      axis +
        dx * 0.33 +
        f(t, across * 1.27, k) * 0.58 +
        broad * 0.125 +
        f(t * 4, across * 6, k + 1) * 0.061,
    )
  }
  const streams = Math.min(
    tributary(0, 120) * 0.74,
    tributary(1, 130) * 1.45,
    tributary(-0.83, 140) * 1.8,
    tributary(0.36, 150) * 1.55,
  )
  const bars = f(u * 5.6 + v * 1.4, v * 11.4, 195) * 0.036 * (1 - smooth(8, 55, spacing))
  const groove = 1 - smooth(0.012, 0.113, streams + bars)
  const floodplain = (1 - smooth(0.32, 0.89, Math.abs(across))) * (1 - smooth(4, 18, y))
  const uplift = channelDepth * (0.16 + f(u * 3, v * 4, 172) * 0.14 - groove * 0.48)
  const floor = mix(y, 0.17 * Math.max(-6, y) + uplift, floodplain * smooth(0, 1.5, channelDepth))
  let ridge = 0,
    amp = 1
  let a = u * 1.65 + w * 0.82,
    b = v * 1.65 - broad * 0.67
  for (let j = 0; j < 8; j++) {
    const gain = 1 - smooth(0.28, 1.25, (spacing * 1.65 * 2.05 ** j) / wavelength)
    if (gain === 0) break
    const r = 1 - 2 * Math.abs(f(a, b, 200 + j * 41))
    ridge += (r * r - 0.48) * amp * gain
    amp *= 0.5
    const next = a * 1.59 + b * 1.29
    b = b * 1.59 - a * 1.29
    a = next
  }
  const detail = 1 - floodplain * 0.87 * smooth(0, 1.5, channelDepth)
  const dry = smooth(0.49, 1.73, floor)
  const tufts = f(x * 0.28 + w, z * 0.25, 511)
  const hollows = f(x * 0.074 + tufts * 0.12, z * 0.11 + tufts * 0.09, 512)
  const broken =
    hollows * 0.83 * (1 - smooth(1.6, 12, spacing)) + tufts * 0.32 * (1 - smooth(0.5, 2.8, spacing))
  const undulations =
    broken * dry * (1 - upland) +
    f(x * 0.016 + v * 0.7, z * 0.052, 135) * 0.52 * (1 - smooth(6, 30, spacing))
  const rough = f(x * 0.044 + w * 0.2, z * 0.044 + broad * 0.2, 16) * 1.55 * (1 - smooth(4, 22, spacing))
  const grains = f(x * 0.39, z * 0.39, 38) * 0.31 * (1 - smooth(0.6, 3, spacing))
  const gain = terrain.elevation!.ridgeDetail ?? 1
  const relief = ridge * (4.3 + upland * 61) * scale * gain
  const small = (rough + grains) * (1 - 0.74 * wear)
  let wall = 0,
    fractures = 0
  if (inland || (jointing && spacing < 101)) {
    const dx = readElevation(grid, x + 14, z) - readElevation(grid, x - 14, z)
    const dz = readElevation(grid, x, z + 14) - readElevation(grid, x, z - 14)
    const slope = (Math.hypot(dx, dz) * scale) / 28
    wall = smooth(0.13, 0.56, slope)
    const rock = smooth(inland ? 0.21 : 0.43, inland ? 0.92 : 1.26, slope)
    if (rock > 0 && jointing && spacing < 101)
      fractures = jointing * rock * jointRelief(x, z, y, spacing, w, broad, seed, inland, hash)
  }
  if (inland) {
    // Sand collects on the low-gradient bed regardless of the elevation
    // datum. Eroded walls carry more relief and exposed vertical fluting.
    const ribs = Math.abs(f(x * 0.011 + w * 0.43, z * 0.011 + broad * 0.38, 370))
    const reliefBand = (ribs - 0.25) * 74 * gain * (1 - smooth(24, 87, spacing))
    const crags = (relief + reliefBand) * wall + relief * 0.07
    const bed =
      floor +
      fractures +
      crags +
      (small + undulations) * (0.17 + 0.95 * wall) -
      cut * (0.17 + 0.83 * wall)
    if (!dunes || wall >= 1 || !dunes.height) return ground(bed)
    const heading = (dunes.heading * Math.PI) / 180
    const along = (Math.sin(heading) * x - Math.cos(heading) * z) / dunes.wavelength
    const across = (Math.cos(heading) * x + Math.sin(heading) * z) / dunes.wavelength
    const swell = f(along * 0.47, across * 1.28, 377)
    const shift = f(along * 0.83, across * 1.95, 385)
    const phase = 2 * Math.PI * (along + swell * 0.84 + shift * 0.27)
    // A long windward rise and a shorter, steeper lee. Limit both bands
    // at the local grid pitch to keep distant triangles from aliasing.
    const crest = (1 - Math.cos(phase - 0.51 * Math.sin(phase - 0.8))) * 0.5
    const swellGain = 1 - smooth(0.12, 0.51, spacing / dunes.wavelength)
    const rippleGain = 1 - smooth(0.025, 0.14, spacing / dunes.wavelength)
    const ripple = Math.sin(phase * 3.14 + shift * 4 + f(along * 3, across * 5, 372) * 3.4)
    const sand = (crest - 0.31) * (0.66 + swell) * swellGain + ripple * rippleGain * 0.058
    return ground(bed + sand * dunes.height * (1 - wall) * (1 - 0.19 * wear))
  }
  const land = floor + fractures + undulations + (relief + small) * detail - cut
  return ground(dunes && y < 48 ? mix(beach, land, smooth(3.5, 48, y)) : land)
}
