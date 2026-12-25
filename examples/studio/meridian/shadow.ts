// Windows in the plane orthogonal to sunlight. Their centres follow the
// view, not the ground, so a detail window also works when looking straight
// up at a dish or down into the lee of a support.
export const shadowWindows = [
  [23, 6],
  [64, 37],
  [102, 91],
  [780, 0],
  [4400, 0],
] as const
export const shadowSize = 2048
export const shadowCount = shadowWindows.length

// Pack the light basis and snapped world-space bounds once per frame. CPU
// batch culling reads the exact same float32 values as the shadow shaders.
export function updateWindows(frame: Float32Array, start: number) {
  const lx = frame[16],
    ly = frame[17],
    lz = frame[18]
  const len = Math.hypot(lx, lz)
  const rx = lz / len,
    rz = -lx / len
  const ux = ly * rz,
    uy = len,
    uz = -ly * rx
  frame.set([rx, 0, rz, 0, ux, uy, uz, 0], start)
  for (let j = 0; j < shadowCount; j++) {
    const [span, ahead] = shadowWindows[j]
    const x = frame[0] + ahead * frame[12]
    const y = frame[1] + ahead * frame[13]
    const z = frame[2] + ahead * frame[14]
    const step = span / shadowSize
    const u = Math.round((rx * x + rz * z) / step) * step
    const v = Math.round((ux * x + uy * y + uz * z) / step) * step
    frame.set([u, v, span, lx * x + ly * y + lz * z], start + 8 + 4 * j)
  }
}
