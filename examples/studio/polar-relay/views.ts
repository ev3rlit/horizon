import type { Camera } from '../../../packages/reference/src/scene'
export const views: Record<string, Camera> = {
  stairs: { eye: [-8.53, 3.65, -9.21], target: [-11.72, 3.08, -15.52], fovY: 42 },
  plant: { eye: [-12.48, 7.49, -10.47], target: [-14.12, 7.8, -15.14], fovY: 37 },
  snow: { eye: [-0.49, 1.51, -2.72], target: [-1.83, 0.1, -5.32], fovY: 53 },
  service: { eye: [-2.15, 1.76, -17.91], target: [-6.85, 1.95, -23.76], fovY: 52 },
  outpost: { eye: [32.81, 4.23, -44.761], target: [43, 3.74, -51.34], fovY: 44 },
  relay: { eye: [6.6, 6.51, -26.9], target: [37, 4.12, -55], fovY: 36 },
}
