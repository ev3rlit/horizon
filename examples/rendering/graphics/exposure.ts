/** Stratify the fixed reveal mask by independent rays at the filter's sample positions.
 * This only diagnoses the independent frozen mask. Never change the selected pixels. */
import { trace } from './masks'
import { eyeZ, settings, type Height, type Mode } from './route'

function phase(frame: number, radix: number) {
  let step = 1 / radix,
    value = -0.5
  while (frame > 0) {
    value += (frame % radix) * step
    frame = Math.floor(frame / radix)
    step /= radix
  }
  return value
}

export function neighbourhood(h: Height, mode: Mode, seq: number, pixel: number) {
  const {
    width,
    inner: [x, y],
    temporal,
  } = settings(h, mode)
  const u = ((pixel % width) + 0.5) / width,
    v = (Math.floor(pixel / width) + 0.5) / h
  const z = eyeZ(seq)
  const hit = trace(u, v, z)
  if (!hit || hit.id !== 'bed') throw Error('Invalid background probe')
  function source(a: number, b: number, frame: number) {
    const n = (frame % Math.max(8, Math.floor(8 * (h / y) ** 2))) + 1
    const jx = temporal ? phase(n, 2) : 0,
      jy = temporal ? phase(n, 3) : 0
    const col = Math.floor(a * x + jx),
      row = Math.floor(b * y + jy)
    return (i: number, k: number) =>
      trace((col + 0.5 + i - jx) / x, (row + 0.5 + k - jy) / y, eyeZ(frame))?.id
  }
  const now = source(u, v, seq)
  const center = now(0, 0)
  if (!center) return 'unknown'
  if (center !== 'bed') return 'foreground'
  let complete = true
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const at = now(i, j)
      if (!at) complete = false
      else if (at !== 'bed') return 'edge'
    }
  if (!complete) return 'unknown'
  const factor = hit.distance / (hit.distance + eyeZ(seq - 1) - z)
  const prior = source(0.5 + (u - 0.5) * factor, 0.5 + (v - 0.5) * factor, seq - 1)
  const before = prior(0, 0)
  if (!before) return 'unknown'
  return before === 'bed' ? 'background' : 'covered'
}
