// All dimensions in metres. Keep the stand positions independent of camera and display size.
export function sequence(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Blades, individual painted tufts and distant patches all stay fixed to a world lattice.
// The same samples are reused when crossing a cell boundary. Bands overlap before fading.
export const bands = [
  { id: 'blades', step: 0.025, from: 0, to: 7.86, width: 0.013, height: 0.69, vertices: 8 },
  { id: 'ears', step: 0.14, from: 0, to: 12.65, width: 0.009, height: 0.76, vertices: 22 },
  { id: 'forbs', step: 0.355, from: 0, to: 15.9, width: 0.36, height: 0.87, vertices: 300 },
  { id: 'tufts', step: 0.205, from: 0, to: 15.8, width: 0.63, height: 0.55, vertices: 6 },
  { id: 'bank', step: 0.321, from: 10, to: 42, width: 0.78, height: 0.65, vertices: 4 },
  { id: 'sward', step: 0.735, from: 30, to: 112, width: 1.39, height: 0.76, vertices: 4 },
  { id: 'prairie', step: 1.37, from: 66, to: 416, width: 2.23, height: 0.92, vertices: 4 },
] as const
export const detailedRange = 2.8
export const mulchLayer = {
  id: 'mulch',
  step: 0.026,
  from: 0,
  to: 2.6,
  width: 0.145,
  height: 0.073,
  // Each half of the leaf shares a midrib with the reverse strip.
  vertices: (8 + 1) * 4,
} as const
type CloseBlades = Omit<(typeof bands)[0], 'id' | 'to' | 'vertices'> & {
  readonly id: 'detail'
  readonly to: number
  readonly vertices: 50
}
export type Band =
  | CloseBlades
  | typeof mulchLayer
  | Exclude<(typeof bands)[number], { id: 'blades' | 'ears' }>
  | (Omit<Extract<(typeof bands)[number], { id: 'blades' | 'ears' }>, 'to'> & { readonly to: number })
export function drawBands(source: readonly Band[]): readonly Band[] {
  // Both passes describe the same roots and the same visible range. The
  // selector assigns each cell to exactly one of the two vertex budgets.
  if (source.some((b) => b.id === 'detail')) return source
  const blades = source.find((b) => b.id === 'blades')
  if (!blades || blades.id !== 'blades') return source
  const detail: CloseBlades = { ...bands[0], id: 'detail', to: blades.to, vertices: 50 }
  return [detail, ...source, mulchLayer]
}
export type Reach = 1 | 2 | 4 | 8
export function readReach(query: URLSearchParams): Reach {
  const value = query.get('reach')
  return value === '8' ? 8 : value === '4' ? 4 : value === '1' ? 1 : 2
}
// Only extend the range of individual ribbons, keeping every other plant,
// root, camera, pixel, wind sample and aggregate pass in the base level.
export function extended(reach: Reach): readonly Band[] {
  return reach === 1
    ? bands
    : bands.map((b) => (b.id === 'blades' || b.id === 'ears' ? { ...b, to: b.to * reach } : b))
}
export const meadow = { seed: 15807, wind: 1, eye: 1.63, pitch: 0.085, fov: 0.89 }
