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
  { id: 'blades', step: 0.034, side: 384, from: 0, to: 6.35, width: 0.009, height: 0.5, vertices: 8 },
  { id: 'tufts', step: 0.205, side: 156, from: 0, to: 15.8, width: 0.76, height: 0.68, vertices: 6 },
  { id: 'bank', step: 0.46, side: 184, from: 10, to: 42, width: 1.32, height: 0.78, vertices: 4 },
  { id: 'sward', step: 1.18, side: 192, from: 30, to: 112, width: 3.2, height: 0.88, vertices: 4 },
] as const
export type Band = (typeof bands)[number]
export const meadow = { seed: 15807, wind: 1, eye: 1.52, pitch: 0.047, fov: 0.89 }
