import { smooth } from './time.js'

// Return a normalised width inside the nearest Voronoi block. F2-F1
// vanishes along shared boundaries. A jittered room of 3x3 cells suffices
// because each centre stays within 0.24 cell of the centre of its lattice.
function block(u: number, v: number, salt: number, random: Random) {
  const iu = Math.floor(u),
    iv = Math.floor(v)
  let first = Infinity,
    second = Infinity
  for (let j = iv - 1; j <= iv + 1; j++) {
    for (let i = iu - 1; i <= iu + 1; i++) {
      const x = i + 0.26 + random(i, j, salt) * 0.48 - u
      const z = j + 0.26 + random(i, j, salt + 1) * 0.48 - v
      const f = x * x + z * z
      if (f < first) {
        second = first
        first = f
      } else if (f < second) second = f
    }
  }
  return Math.sqrt(second) - Math.sqrt(first)
}
type Random = (i: number, j: number, seed: number) => number

// Cliff breakdown in horizontal metres. Rotate the joints across scales.
// The artist sets the strength, the sampled slope controls how much of
// the rock is exposed, and the local mesh pitch limits the frequency.
export function jointRelief(
  x: number,
  z: number,
  y: number,
  spacing: number,
  phase: number,
  warp: number,
  seed: number,
  desert: boolean,
  random: Random,
) {
  let u = x + 17 * phase + warp * 5 + y * 0.053
  let v = z - 22 * phase + warp * 13 - y * 0.078
  let width = desert ? 176 : 125
  let cut = 0
  for (let i = 0; i < 4; i++) {
    const envelope = 1 - smooth(0.12, 0.57, spacing / width)
    if (!envelope) break
    const d = block(u / width, v / width, seed + 3017 + 53 * i, random)
    const ledge = smooth(0, 0.52, d)
    const crack = 1 - smooth(0.014, 0.208, d)
    cut += width * (ledge * 0.135 - crack * 0.172 - 0.004) * envelope
    width *= 0.438
    const next = u * 0.8 + v * 0.6
    v = v * 0.8 - u * 0.6
    u = next
  }
  return cut
}
