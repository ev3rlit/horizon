import type { V } from './world'

type Plate = (
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  m: number,
) => void
type Tube = (a: V, b: V, r: number, m: number) => void

// The lower saddle can be inspected from the service gallery at 82 m.
// Pairs of oil lines serve the jacks. All their anchor plates are fastened
// to the cast plinth, on the same face as the stairwell's maintenance hatch.
export function bearingHouse(
  x: number,
  z: number,
  side: number,
  handedness: number,
  box: Plate,
  rod: Tube,
  cap: Tube,
) {
  const face = (u: number, y: number, depth: number): V => [x + u * handedness, y, z + side * depth]
  const panel = (
    u: number,
    y: number,
    d: number,
    width: number,
    height: number,
    thick: number,
    m: number,
  ) => box(...face(u, y, d), width, height, thick, m)
  const tube = (u: number, h: number, d: number, y: number, r: number, m: number) =>
    rod(face(u, h, d), face(u, y, d), r, m)
  for (let unit = 0; unit < 6; unit++) {
    const u = unit * 10 - 25
    panel(u, 9.58, 57.12, 3.63, 2.91, 1.24, 2)
    panel(u, 9.01, 57.96, 3.9, 0.43, 1.87, 19)
    panel(u, 18.45, 57.39, 3.55, 0.63, 1.13, 19)
    for (const a of [-1, 1]) {
      panel(u + a * 1.37, 13.72, 57.57, 0.45, 9.34, 0.74, 19)
      panel(u + a * 0.987, 13.89, 57.69, 0.158, 8.05, 0.32, 16)
      for (const y of [10, 17.6])
        cap(face(u + a * 1.38, y, 57.86), face(u + a * 1.38, y, 58.07), 0.148, 3)
    }
    panel(u, 13.82, 57.55, 1.61, 7.79, 0.43, 2)
    cap(face(u, 9.2, 58.14), face(u, 14.4, 58.14), 0.584, 19)
    cap(face(u, 14.47, 58.14), face(u, 17.44, 58.14), 0.356, 3)
    for (const y of [9.39, 10.03, 13.81, 14.42]) tube(u, y - 0.107, 58.14, y + 0.107, 0.682, 2)
    panel(u, 17.63, 58.08, 1.62, 1.01, 1.02, 16)
    cap(face(u, 17.6, 58.53), face(u, 17.6, 58.81), 0.329, 19)
    for (let j = 0; j < 6; j++) {
      const y = 21.5 + 11.85 * j
      panel(u, y, 56.48, 1.79, 0.363, 0.436, 19)
      panel(u, y + 0.246, 56.42, 1.68, 0.098, 0.448, 3)
    }
  }
  // Low access door with a corrugated steel shutter, interlock and drip cap.
  const entry = -9
  panel(entry, 2.92, 57.68, 5.54, 5.84, 0.41, 2)
  panel(entry, 2.78, 57.929, 4.86, 5.34, 0.092, 19)
  for (let i = 0; i < 28; i++) panel(entry, 0.28 + i * 0.183, 57.99, 4.82, 0.043, 0.087, 3)
  for (const sign of [-1, 1]) {
    panel(entry + 2.63 * sign, 2.83, 58.17, 0.323, 5.72, 0.672, 16)
    panel(entry + 3.018 * sign, 1.17, 57.72, 0.114, 2.32, 0.47, 2)
    cap(face(entry + 3.24 * sign, 0, 58.51), face(entry + 3.24 * sign, 1.09, 58.51), 0.083, 1)
    tube(entry + 3.24 * sign, 0.83, 58.51, 0.922, 0.087, 4)
  }
  panel(entry, 5.89, 58.02, 5.83, 0.19, 1.27, 3)
  panel(entry, 5.54, 58.076, 2.21, 0.128, 0.093, 4)
  panel(entry + 3.64, 1.41, 57.67, 0.508, 0.875, 0.347, 19)
  panel(entry + 3.64, 1.54, 57.85, 0.368, 0.264, 0.04, 2)
  panel(entry + 3.64, 1.326, 57.88, 0.128, 0.046, 0.055, 6)
  // One service riser is strapped to the gallery. The shorter line
  // branches off to a distribution manifold four storeys above grade.
  for (let a = 0; a < 3; a++) {
    const u = 8.18 + 0.71 * a
    const stop = a === 1 ? 32 : 81
    tube(u, 7.9, 55.68, stop, 0.241, a === 1 ? 16 : 19)
    for (let j = 0; j < 11; j++) {
      const y = 9.9 + 6.87 * j
      if (y > stop) break
      tube(u, y - 0.123, 55.68, y + 0.123, 0.304, 3)
      panel(u, y + 0.12, 55.25, 0.647, 0.233, 0.56, 2)
    }
    panel(u, 8.26, 55.66, 0.741, 0.347, 0.83, 2)
  }
  panel(8.9, 32.2, 55.636, 3.79, 3.1, 1.38, 19)
  panel(8.9, 32.3, 56.391, 3.43, 2.53, 0.198, 16)
  for (let j = 0; j < 6; j++) panel(8.9, 31.61 + 0.24 * j, 56.58, 2.77, 0.121, 0.22, 2)
  const landing = 29.92
  panel(8.9, landing, 56.36, 5.49, 0.281, 2.85, 10)
  for (const u of [6.33, 8.06, 9.87, 11.43]) {
    rod(face(u, 27.3, 54.93), face(u, landing - 0.08, 57.59), 0.111, 19)
    tube(u, landing, 57.7, landing + 1.12, 0.048, 3)
  }
  for (const y of [landing + 0.61, landing + 1.14])
    rod(face(6.25, y, 57.7), face(11.48, y, 57.7), 0.053, 3)
  // This ladder serves the plinth and the intermediate inspection stage.
  for (const u of [11.76, 12.52]) {
    tube(u, 8, 55.6, landing + 1.43, 0.066, 19)
    for (let j = 0; j < 9; j++)
      rod(face(u, 8.89 + 2.51 * j, 54.97), face(u, 8.89 + 2.51 * j, 55.73), 0.064, 2)
  }
  for (let j = 0; j < 74; j++)
    rod(face(11.75, 8.22 + 0.296 * j, 55.61), face(12.54, 8.22 + 0.296 * j, 55.61), 0.041, 3)
  panel(12.09, landing, 55.95, 1.361, 0.274, 2.043, 10)
}
