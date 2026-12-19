// Freeze these before measuring either renderer. Regions are [x, y, width, height],
// top-left origin; only interiors, never a silhouette or an emitter.
export const regions = {
  floor: [140, 135, 50, 28],
  wall: [22, 58, 35, 30],
  indirect: [42, 127, 24, 12],
} as const
export const levels = [16, 64, 256, 1024]
export const seeds = [7, 19, 37, 53, 71, 89, 103, 127]
export const size = { width: 320, height: 180 }
export const validation = 'artifacts/reference/validation'
