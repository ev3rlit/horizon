import { alpineHeight } from './alpine.js'
import { vertexRunoff, vertexShelter } from './shelter.js'
import { ergHeight, vertexWindShadow } from './aeolian.js'
import { adaptive, type TerrainMesh } from './adaptive.js'
import { readElevation, type ElevationGrid } from './elevation.js'
import { mix, smooth } from './time.js'
import type { World } from './world.js'

import { hash, noise } from './field-noise.js'
import { coastHeight } from './coast.js'
export { hash, noise }

export function heightAt(world: World, x: number, z: number, spacing = 1, elevation?: ElevationGrid) {
  if (world.terrain.profile === 'coast') return coastHeight(world, x, z, spacing)
  if (world.terrain.elevation) {
    if (!elevation || elevation.id !== world.terrain.elevation.id)
      throw new Error('월드와 일치하는 표고 자료가 필요합니다.')
    return highland(world, x, z, spacing, elevation)
  }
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
export function terrainMesh(world: World, cells = 384, elevation?: ElevationGrid): TerrainMesh {
  const terrain = buildMesh(world, cells, elevation)
  if ((world.terrain.snowDrift !== undefined || world.terrain.weathering !== undefined) && elevation)
    terrain.shelter = vertexShelter(elevation, terrain.positions)
  if (world.terrain.weathering !== undefined && elevation) {
    terrain.runoff = vertexRunoff(elevation, terrain.positions)
    const site = world.terrain.elevation!
    if (world.terrain.profile === 'desert' && site.dunes)
      terrain.windShadow = vertexWindShadow(
        elevation,
        terrain.positions,
        site.dunes.heading,
        world.terrain.relief,
        site.grade,
      )
  }
  return terrain
}
function buildMesh(world: World, cells: number, elevation?: ElevationGrid): TerrainMesh {
  if (world.terrain.elevation?.sampling === 'adaptive') {
    if (!elevation || elevation.id !== world.terrain.elevation.id)
      throw new Error('월드와 일치하는 표고 자료가 필요합니다.')
    return adaptive(world, cells, elevation, (x, z, d) => highland(world, x, z, d, elevation))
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
    // Spend most of the grid on beach and headlands. Only the outer
    // 12% need to stretch from the mouth to the ocean horizon.
    if (world.terrain.profile === 'coast') return 60*a+619*a**3+891*a**7+14430*a**39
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
      positions[p++] = heightAt(world, x, z, spacing, elevation)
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

// One feature per cell on a torus. Only wrap the site lookup, not its
// displacement from the query. The extra ring covers second-nearest sites
// beyond a 3×3 neighbourhood when several jittered points are far away.
export function cellularNoise(seed: number) {
  const jitter = new Float32Array(32 * 32 * 2)
  for (let z = 0; z < 32; z++)
    for (let x = 0; x < 32; x++) {
      const i = 2 * (x + z * 32)
      jitter[i] = 0.12 + 0.76 * hash(x, z, seed + 10)
      jitter[i + 1] = 0.12 + 0.76 * hash(x, z, seed + 11)
    }
  return (x: number, z: number) => {
    const u = Math.floor(x),
      v = Math.floor(z)
    let first = Infinity,
      second = Infinity
    for (let j = v - 2; j <= v + 2; j++)
      for (let i = u - 2; i <= u + 2; i++) {
        const k = 2 * ((i & 31) + (j & 31) * 32)
        const dx = i - x + jitter[k],
          dz = j - z + jitter[k + 1]
        const distance = dx * dx + dz * dz
        if (distance < first) {
          second = first
          first = distance
        } else if (distance < second) second = distance
      }
    return Math.sqrt(second) - Math.sqrt(first)
  }
}

// Periodic linear data. R stores fBm, GB independent value bands, A Worley F2 − F1.
export function noiseTile(seed: number, size = 512) {
  const cellular = cellularNoise(seed)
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
      texels[i + 3] = Math.round(255 * Math.min(1, cellular((x * 32) / size, (y * 32) / size)))
    }
  return texels
}

const diagonals = Math.SQRT1_2
const axes = [
  [1, 0],
  [diagonals, diagonals],
  [0, 1],
  [-diagonals, diagonals],
]

// A height-field approximation for sub-DEM fluting. Blend four stationary
// projections by the slope of the *surveyed* surface. Rotating the noise
// coordinates themselves with the local gradient would tear the gullies.
function gullies(
  grid: ElevationGrid,
  x: number,
  z: number,
  spacing: number,
  seed: number,
  depth: number,
) {
  if (!depth || spacing >= 14 || Math.max(Math.abs(x), Math.abs(z)) >= 15964) return 0
  const dx = (readElevation(grid, x + 36, z) - readElevation(grid, x - 36, z)) / 72
  const dz = (readElevation(grid, x, z + 36) - readElevation(grid, x, z - 36)) / 72
  const grade = Math.hypot(dx, dz)
  if (grade <= 0.135) return 0
  const slope = smooth(0.135, 0.57, grade)
  const warp = noise(x / 111, z / 97, seed + 657) * 0.86 + noise(x / 37, z / 51, seed + 658) * 0.23
  const edge = 1 - smooth(15750, 15964, Math.max(Math.abs(x), Math.abs(z)))
  const coarse = 1 - smooth(3, 14, spacing)
  const fine = 1 - smooth(0.9, 5.8, spacing)
  let value = 0,
    total = 0
  for (const [ax, az] of axes) {
    const w = (dx * ax + dz * az) / grade
    const w2 = w * w,
      w4 = w2 * w2,
      weight = w4 * w4
    if (weight < 0.0001) continue
    const across = (x * az - z * ax) / 24 + warp
    const along = (x * ax + z * az) / 137
    const g = 2 * Math.abs(noise(across, along, seed + 501) - 0.5)
    const rill = 1 - smooth(0.005, 0.41, g)
    const secondary = fine
      ? 1 - smooth(0.004, 0.49, Math.abs(noise(across * 2.73, along * 2.23, seed + 589) - 0.5) * 2)
      : 0
    value += weight * (0.76 * rill + 0.24 * secondary * fine)
    total += weight
  }
  return (depth * coarse * slope * edge * value) / total
}

// Combine a surveyed valley with shorter wavelengths and a shallow braid
// of channels. The grade in metres/km removes the mean fall of the bed
// for a horizontal water plane. This is a landform model, not a flow solver.
function highland(world: World, x: number, z: number, spacing: number, grid: ElevationGrid) {
  const { terrain, seed } = world
  const { datum, grade, channelDepth, channelOffset, incision = 0, dunes } = terrain.elevation!
  const scale = terrain.relief / 1600
  const sourceHeight = readElevation(grid, x, z)
  const y = (sourceHeight - datum - (x * grade[0] + z * grade[1]) * 0.001) * scale
  const upland = smooth(4, 76, y)
  // Geometric cuts are bounded in metres, band limited and taper to zero
  // before reaching flat shorelines or distant, under-resolved triangles.
  let cut = 0
  if (incision && upland && spacing < 100) {
    if (!grid.channels) throw new Error('절개에 필요한 배수망 자료가 없습니다.')
    cut = readElevation(grid, x, z, grid.channels) * incision * upland * (1 - smooth(36, 100, spacing))
  }
  if (terrain.profile === 'desert')
    return ergHeight(world, grid, x, z, spacing, y - cut, sourceHeight, noise)
  if (terrain.elevation!.alpine) {
    const fluting = gullies(grid, x, z, spacing, seed, terrain.elevation!.gullyDepth ?? 0) * upland
    return alpineHeight(world,x,z,spacing,y,cut,fluting,noise)
  }
  const wavelength = Math.max(10, terrain.frequency)
  const u = x / wavelength,
    v = z / wavelength
  const f = (x: number, z: number, k: number) => noise(x, z, seed + k) - 0.5
  const w = f(u * 0.92, v * 0.92, 3)
  const broad = f(u * 1.8 + w * 1.3, v * 1.9, 43)
  let beach = 0
  if (dunes && y < 48) {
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
    if (y <= 3.5) return beach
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
  const fluting = gullies(grid, x, z, spacing, seed, terrain.elevation!.gullyDepth ?? 0) * upland
  const land =
    floor +
    undulations +
    (ridge * (4.3 + upland * 61) * scale * gain + rough + grains) * detail -
    cut -
    fluting
  return dunes && y < 48 ? mix(beach, land, smooth(3.5, 48, y)) : land
}
