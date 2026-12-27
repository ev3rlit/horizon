// Fixed B03 inputs and expected values. No renderer inputs are read back here.
const marks = [
  // id, u, v, local XZ, moved YZ, moved wear, local scratch
  ['A', 0.2, 0.25, -3, 1.5, 3, 3, 0.75, 1],
  ['B', 0.7, 0.125, 2, 2.25, 3.45, 3.6, 0.8625, 0],
  ['C', 0.8, 0.75, 3, -1.5, 1.2, 0.6, 0.3, 0],
  ['D', 0.3, 0.875, -2, -2.25, 0.75, 0, 0.1875, 0],
] as const

export function* reference() {
  for (const api of ['webgl2', 'webgpu'] as const)
    for (const seed of [42, 43])
      for (const pose of [0, 1])
        for (let i = 0; i < 8; i++)
          for (const [row, [id, u, v, x, z, movedY, movedZ, movedWear, scratch]] of marks.entries()) {
            const X = 10 * i + 5 + x,
              Y = pose ? movedY : 2,
              Z = pose ? movedZ : 3 + z
            const px = Math.floor(640 + (720 * (X - 40)) / (52 - Y))
            const py = Math.floor(360 + (720 * (Z - 3)) / (52 - Y))
            // At pixel centre the sloped plane has Y - 0.75 Z = 0.75.
            const slope = (py + 0.5 - 360) / 720
            yield {
              api,
              seed,
              pose,
              part: 'm' + i,
              face: ['plate', 'face', '+Y'],
              id,
              local: [x, 2, z],
              world: [X, Y, Z],
              corners: u > v ? [0, 1, 2] : [0, 2, 3],
              weights: u > v ? [1 - u, u - v, v] : [1 - v, u, v - u],
              texel: [i, row],
              rgba: [pose ? movedWear : 0.5, scratch, u, v],
              pixel: [px, py],
              centreDepth: pose ? (0.1 * (1 + 0.75 * slope)) / 49 : 0.1 / 50,
            }
          }
}
if (import.meta.main) for (const row of reference()) console.log(JSON.stringify(row))
