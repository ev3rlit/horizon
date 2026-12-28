/** The source is addressable. Neither traversal nor edits materialise 100M object records. */
export const valleyPolicy = {
  cell: 128,
  side: 500,
  perCell: 400,
  seed: 4083,
  sight: 32000,
  sizes: [
    [1920, 1080],
    [3840, 2160],
  ],
  hz: 60,
} as const
export type Route = 'A' | 'B' | 'C' | 'D'
export const population = valleyPolicy.side ** 2 * valleyPolicy.perCell
export function random(id: number) {
  let n = Math.imul(id ^ valleyPolicy.seed, 0x7feb352d)
  n = Math.imul(n ^ (n >>> 16), 0x846ca68b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
export function height(x: number, z: number) {
  return (
    (1 - Math.exp(-Math.abs(x) / 800)) *
    (Math.sin(z / 530) * 53 + Math.sin(x / 581) * 92 + Math.sin((z + x) / 87) * 4)
  )
}
export function placement(id: number) {
  if (!Number.isInteger(id) || id < 0 || id >= population) throw RangeError('placement outside valley')
  const cell = Math.floor(id / 400)
  const x = ((cell % 500) - 250 + ((id % 20) + random(id * 3)) / 20) * 128
  const z =
    (Math.floor(cell / 500) - 250 + (Math.floor((id % 400) / 20) + random(id * 3 + 1)) / 20) * 128
  const k = random(id * 3 + 2)
  const species = k < 0.68 ? 'pine' : k < 0.98 ? 'rock' : 'roof'
  return {
    id,
    x,
    y: height(x, z),
    z,
    species: species as 'pine' | 'rock' | 'roof',
    radius: species === 'pine' ? 2 + k : species === 'rock' ? k : 3,
  }
}
const ramp = (i: number, start: number, end: number) =>
  Math.max(0, Math.min(1, (i - start) / (end - start)))
export function routeAt(route: Route, i: number, shift = 0) {
  if (!Number.isInteger(i) || i < 0 || i > 600) throw RangeError('route interval')
  const t = i / 60
  const run = (166 / 3.6) * Math.min(4, Math.max(0, Math.min(t, 9 - t)))
  const [x, y, z, yaw, pitch, fov] =
    route === 'A'
      ? [24 * ramp(i, 120, 300), 570, 3000, 0, -6, 60 - 45 * ramp(i, 300, 480)]
      : route === 'B'
        ? [0, 12, 64 - 48 * ramp(i, 120, 480), 0, -7 - 48 * ramp(i, 480, 600), 60]
        : route === 'C'
          ? [0, 6, 95 - run + shift, 180 * ramp(i, 240, 300), -3, 60]
          : [0, 7, 60, 30 * ramp(i, 120, 240), -6, 60]
  return {
    t,
    x,
    y,
    z,
    yaw,
    pitch,
    fov,
    sun: 24 + (route === 'D' ? 10 * ramp(i, 240, 360) : 0),
    cloud: route === 'D' ? ramp(i, 360, 600) : 0,
    auxiliary: route === 'D' && i >= 180 && i < 480,
    removed: route === 'C' && i >= 120 && i < 480 ? 50100000 : null,
  }
}
/** Independent supersampled reference for opaque sphere silhouettes, not a shader replay. */
export function referenceDisk(cx: number, cy: number, radius: number, x: number, y: number, n = 32) {
  if (!Number.isInteger(n) || n < 1 || radius < 0) throw RangeError('invalid reference')
  let hits = 0
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      if ((x + (i + 0.5) / n - cx) ** 2 + (y + (j + 0.5) / n - cy) ** 2 <= radius ** 2) hits++
  return hits / (n * n)
}
