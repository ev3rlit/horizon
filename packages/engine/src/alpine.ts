import { trailAt } from './trail.js'
import { moraineHeight } from './moraine.js'
import type { World } from './world.js'
import { mix, rad, smooth } from './time.js'

type Site = NonNullable<World['terrain']['elevation']>
type Shelf = NonNullable<NonNullable<Site['alpine']>['bench']>
type Noise = (x: number, z: number, seed: number) => number

// Form a low alluvial terrace in coordinates along and across the river.
// Depth, inclination of the bank and the thread of the current are distinct.
// Dropping one of the meanders creates an unconvincingly straight shoreline.
function alluvium(site: Site, shelf: Shelf, x: number, z: number, f: Noise) {
  const course = shelf.course!
  const a = rad(course.heading)
  const width = course.width
  const u = (Math.sin(a) * x - Math.cos(a) * z) / width
  const v = (Math.cos(a) * x + Math.sin(a) * z - site.channelOffset) / width
  const bend =
    0.68 * Math.sin(u * 0.64) +
    0.185 * Math.sin(1.47 * u) +
    0.52 * f(u * 0.51, 3.4, 681) +
    0.125 * f(u * 1.85, v * 0.7, 682)
  const bar = f(u * 1.7 + 0.16 * v, v * 5, 683)
  const thread = Math.abs(v - bend + 0.088 * bar + 0.053 * f(u * 8, v * 11, 688))
  const side = 0.48 + 0.41 * f(u * 0.69, v * 0.36, 684) + 0.13 * bar
  const bank = thread - side
  const pool = (1 - smooth(-0.42, 0.095, bank)) * (1.12 + 0.73 * f(u, v * 1.7, 685))
  const shingle = 0.52 * smooth(-0.14, 0.36, bank) + 0.38 * bar
  const rise = smooth(0.01, 1.75, bank) * (1.4 + 1.15 * f(u * 0.23, v * 0.54, 686))
  const till = smooth(0.15, 4.5, bank) * (3.5 + 6.8 * f(u * 0.28 + 0.21 * v, v * 0.46, 687))
  return shingle + rise + till - site.channelDepth * pool
}

// Keep the surveyed skyline. Cut an irregular system of two intersecting
// joints into higher ground, scaled to the supported spatial frequencies.
// A bench is an optional local intervention, never moved with the camera.
function alpineBed(
  world: World,
  x: number,
  z: number,
  spacing: number,
  base: number,
  cut: number,
  gullies: number,
  noise: Noise,
) {
  const { seed, terrain } = world
  const site = terrain.elevation!
  const { fracture, bench, moraines } = site.alpine!
  const f = (u: number, v: number, k: number) => noise(u, v, seed + k) - 0.5
  const warp = f(x / 183, z / 201, 696)
  const reach = Math.max(20, terrain.frequency)
  const seam = base / 47 + 0.005 * x - 0.0027 * z + 0.85 * warp + 0.13 * f(x / 39, z / 87, 773)
  const ledge = Math.sin(seam * Math.PI * 2) + 0.34 * Math.sin(seam * Math.PI * 4 + 0.67)
  const edge = 1 - smooth(15600, 16000, Math.max(Math.abs(x), Math.abs(z)))
  const mountain = smooth(16, 110, base)
  let crags = 0,
    wavelength = reach * 0.29
  let a = (x * 0.91 + z * 0.41) / wavelength + warp * 0.29
  let b = (z * 0.91 - x * 0.41) / wavelength - warp * 0.27
  let weight = 1
  for (let j = 0; j < 7; j++) {
    const keep = 1 - smooth(0.23, 0.91, spacing / wavelength)
    if (!keep) break
    const joint = Math.abs(f(a * 1.31, b * 0.69, 694 + j * 41)) * 2
    const ridge = 0.48 - joint
    crags += ridge * wavelength * weight * keep
    weight = 0.53 + 0.62 * (1 - joint)
    const next = 1.68 * a - 1.34 * b
    b = a * 1.34 + 1.68 * b
    a = next
    wavelength /= 2.149
  }
  const cant = (site.ridgeDetail ?? 1) * (0.056 + 0.39 * mountain)
  const shelves = ledge * (1 - smooth(3, 41, spacing)) * 3.6 * fracture
  const bed = base + edge * (crags * cant + shelves * mountain - gullies - cut)
  const rock = moraines ? mix(bed, moraineHeight(moraines, x, z, spacing, bed, f), edge) : bed
  if (!bench) return rock
  const dx = x - site.focus![0],
    dz = z - site.focus![1]
  const d = Math.hypot(dx, dz) / bench.radius
  if (d >= 1) return rock
  const short = (l: number) => 1 - smooth(l * 0.3, l * 1.2, spacing)
  const broad = f(dx / 29 + warp * 0.28, dz / 24, 700)
  const mound = f(dx / 7.9 + 0.19 * broad, dz / 6.7, 701)
  const micro =
    (0.21 * f(dx / 2.91, dz / 2.45, 705) + 0.15 * f(dx / 1.42, dz / 1.23, 706)) * short(2) +
    0.074 * f(dx / 0.56, dz / 0.73, 707) * short(0.86)
  const hummocks = mound * 0.59 * short(7) + micro
  const slope = dx * bench.slope[0] + dz * bench.slope[1]
  const floor = bench.course
    ? alluvium(site, bench, dx, dz, f)
    : (1.64 * broad + (f(dx / 74, dz / 69, 703) + warp) * 2.1) * short(26)
  let local = bench.level + slope + floor + hummocks + (bench.course ? 0.24 * broad : 0)
  if (bench.course) {
    // Shallow, irregular bars cut across the otherwise continuous bank.
    // Anchor these to the terrace, not the editable water level. The
    // walking surface, rock placement and water grid share these vertices.
    const apron = 1 - smooth(0.16, 0.63, Math.abs(floor + hummocks))
    const lobes = f(dx / 2.7 + mound, dz / 3.3, 708) * short(2.7)
    const gravel = f(dx / 1.13, dz / 0.89, 709) * short(1)
    local += apron * (0.49 * lobes + 0.24 * gravel)
  }
  return mix(local, rock, smooth(0.28, 1, d))
}

export function alpineHeight(
  world: World,
  x: number,
  z: number,
  spacing: number,
  base: number,
  cut: number,
  gullies: number,
  noise: Noise,
) {
  const bed = alpineBed(world, x, z, spacing, base, cut, gullies, noise)
  const trail = world.terrain.elevation!.alpine!.trail
  if (!trail) return bed
  const sample = trailAt(trail, x, z)
  if (!sample) return bed
  const ruts = (noise(x * 1.86, z * 1.86, world.seed + 376) - 0.5) * 0.097
  const tread = sample.level + ruts - 0.091 * sample.wear
  const boundary = 1 - smooth(15600, 16000, Math.max(Math.abs(x), Math.abs(z)))
  return mix(
    bed,
    tread,
    sample.shoulder * boundary * (1 - smooth(trail.width, trail.width * 3.4, spacing)),
  )
}
