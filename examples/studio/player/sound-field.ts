import { noise } from '../../../packages/engine/src/terrain'
import type { TerrainView } from '../../../packages/engine/src/runtime'
import type { Pose, World } from '../../../packages/engine/src/world'
import { clamp, mix, smooth } from '../../../packages/engine/src/time'

// Red channel of the level-zero 512² repeat texture in noiseTile. Sample
// four texels locally rather than reading back the GPU or building a copy.
export function windField(u: number, v: number, seed: number) {
  const texel = (i: number, j: number) => {
    let level = 0,
      weight = 0.46
    for (let k = 0; k < 6; k++) {
      const n = 8 << k
      level += weight * noise(((i & 511) * n) / 512, ((j & 511) * n) / 512, seed + k, n - 1)
      weight *= 0.55
    }
    return Math.round(255 * level) / 255
  }
  const x = u * 512 - 0.5,
    z = v * 512 - 0.5,
    i = Math.floor(x),
    j = Math.floor(z)
  return mix(
    mix(texel(i, j), texel(i + 1, j), x - i),
    mix(texel(i, j + 1), texel(i + 1, j + 1), x - i),
    z - j,
  )
}

// Mirrors grass-material.gust. The recorded wind has its own finer movement.
function breeze(x: number, z: number, speed: number, time: number, seed: number) {
  const drift = speed * time
  const band = (rate: number, scale: number) =>
    windField((x + rate * drift) * scale, (z + 0.3 * rate * drift) * scale, seed) - 0.5
  return (0.76 * band(0.54, 0.0085) + 0.34 * band(0.29, 0.043)) * clamp(Math.abs(speed) / 12)
}

type Ground = Pick<TerrainView, 'bed' | 'probe'>
const radius = [0, 1.5, 3.5, 7, 13, 22, 36, 57]
const arcs = radius.flatMap((r, j) => {
  const count = r ? 16 : 1
  return Array.from({ length: count }, (_, i) => {
    const a = ((i + 0.5 * (j % 2)) * 2 * Math.PI) / count
    const weight = 1 / (1 + r * 0.095) / count
    return { dx: r * Math.cos(a), dz: r * Math.sin(a), r, weight }
  })
})
const inside = (x: number, z: number) => Math.max(Math.abs(x), Math.abs(z)) <= 16000

// Estimate the visible wet part of a neighbourhood from the same triangles
// as walking. No scripted river centreline or assumption that water is ahead.
export function soundField(world: World, terrain: Ground, pose: Pose, time: number) {
  const [x, y, z] = pose.eye
  const locate = inside(x, z)
  const probe = locate ? terrain.probe(x, z) : undefined
  const shelter = (probe?.shelter ?? 0) * (1 - smooth(2, 32, y - (probe?.bed ?? y)))
  const speed = world.environment.wind
  const gust = breeze(x, z, speed, time, world.seed)
  const air = clamp(Math.sqrt(Math.abs(speed) / 7)) * (0.9 - 0.48 * shelter)
  const wind = clamp(air * clamp(1 + 1.9 * gust, 0.53, 1.28))
  const high = 2400 + 8900 * clamp(0.75 - 0.57 * shelter + gust)
  const quiet = { wind, high, water: 0, pan: 0, cutoff: 600 }
  if (!world.water || !locate) return quiet
  const { level, current } = world.water
  const h = Math.abs(y - level)
  if (h >= 76) return quiet
  const fx = pose.target[0] - x,
    fz = pose.target[2] - z
  const heading = Math.max(1e-7, Math.hypot(fx, fz))
  let energy = 0,
    moment = 0,
    distance = 0
  for (const { dx, dz, r, weight } of arcs) {
    if (!inside(x + dx, z + dz)) continue
    const wet = smooth(0.006, 0.135, level - terrain.bed(x + dx, z + dz))
    if (!wet) continue
    const e = wet * weight
    energy += e
    distance += e * Math.hypot(r, h)
    if (r) moment += (e * (-fz * dx + fx * dz)) / (heading * r)
  }
  if (!energy) return quiet
  const near = 1 - smooth(4, 42, distance / energy)
  const currentGain = clamp(0.28 + 0.68 * (current?.speed ?? 1.24))
  const water = 0.74 * currentGain * clamp(Math.sqrt(energy * 0.57)) * (1 - smooth(2, 76, h))
  return { wind, high, water, pan: clamp(moment / energy, -0.8, 0.8), cutoff: 650 + 8500 * near * near }
}

export type SoundField = ReturnType<typeof soundField>

// Blend the tail into the head after decoding. Both channels use the same
// equal-power window. The wrap is between two consecutive original samples.
export function wrapSamples(input: Float32Array, output: Float32Array) {
  const overlap = input.length - output.length
  if (overlap < 2 || overlap >= output.length) throw Error('환경음의 겹침 구간을 확인하세요.')
  const seam = output.length - overlap
  output.set(input.subarray(overlap, output.length))
  for (let i = 0; i < overlap; i++) {
    const a = (i / (overlap - 1)) * Math.PI * 0.5
    output[seam + i] = input[output.length + i] * Math.cos(a) + input[i] * Math.sin(a)
  }
}
