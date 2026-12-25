import type { World, Bookmark } from '../../../packages/engine/src/world'

// Art-directed placements in the Romsdalen example. The two contributing
// scans are independent coastal subjects, not surveys of the Rauma river.
export function romsdalenScans(): NonNullable<NonNullable<World['render']['virtualGeometry']>['scans']> {
  return {
    pages: 1024,
    coast_land_rocks_02: {
      position: [3339.815, -0.389, 2183.651],
      yaw: 38,
      pitch: 2,
      roll: -9,
      scale: 1.12,
      embed: 0.035,
    },
    coastal_cliff_04: {
      position: [3307.344, -5.61, 2171.583],
      yaw: 110,
      pitch: -23,
      scale: 0.92,
      embed: 0.18,
    },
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
  {
    id: 'lip',
    label: '수면의 바위',
    eye: [3344.3528, 0.45, 2182.9615],
    target: [3337.9143, 0.7, 2180.568],
    fov: 46,
    frame: 198,
  },
  {
    id: 'run',
    label: '자갈 여울',
    eye: [3345.2209, 0.81, 2186.9151],
    target: [3338.5841, 0.95, 2180.0447],
    fov: 48,
    frame: 198,
  },
  {
    id: 'cross',
    label: '두 바위 사이',
    eye: [3346.686, 0.51, 2179.0447],
    target: [3335.9072, 1.24, 2175.1565],
    fov: 47,
    frame: 198,
  },
  {
    id: 'peaks',
    label: '협곡의 빛',
    eye: [3346.7085, 1.69, 2195.3974],
    target: [3339.0904, 4.63, 2180.1567],
    fov: 59,
    frame: 198,
  },
]
