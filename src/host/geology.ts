import type { World, Bookmark } from '../engine/world'

// Art-directed placements in the Romsdalen example. The two contributing
// scans are independent coastal subjects, not surveys of the Rauma river.
export function romsdalenScans(): NonNullable<NonNullable<World['render']['virtualGeometry']>['scans']> {
  return {
    pages: 1024,
    coast_land_rocks_02: { position: [3340.012, -0.19, 2183.497], yaw: 38, scale: 1.12 },
    coastal_cliff_04: { position: [3304.98, -2.55, 2173.43], yaw: 110, scale: 0.92 },
  }
}
export const surveyViews: Bookmark[] = [
  {
    id: 'outcrop',
    label: '물가의 노두',
    frame: 198,
    eye: [3340.67, 1.36, 2187.425],
    target: [3339.46, 0.72, 2182.77],
    fov: 47,
  },
  {
    id: 'strata',
    label: '절벽의 층리',
    frame: 198,
    eye: [3329.834, 2.6, 2165.434],
    target: [3303.5, 2.1, 2174.24],
    fov: 43,
  },
  {
    id: 'valley',
    label: '하곡 전경',
    frame: 198,
    eye: [3350.915, 12.4, 2220.029],
    target: [3327, 3, 2159.475],
    fov: 43,
  },
]
