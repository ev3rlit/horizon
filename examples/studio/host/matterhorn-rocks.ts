import type { Bookmark, Vec3, World } from '../../../packages/engine/src/world'

// One point on the upper edge of coast_land_rocks_02, picked against the
// finest packed triangles after fitting the open boundary to the path.
const anchor: Vec3 = [4761.954737, 181.279174, -1564.67891]
const yaw = (24 * Math.PI) / 180
const slope = 0.36
const length = Math.hypot(1, slope)
function pose(distance: number, pitch = slope) {
  const d = distance / length
  const eye: Vec3 = [anchor[0] + d * Math.cos(yaw), anchor[1] + d * slope, anchor[2] - d * Math.sin(yaw)]
  const target: Vec3 = [anchor[0], eye[1] - pitch * d, anchor[2]]
  return { eye, target, fov: 52 }
}

export const rockViews: Bookmark[] = [
  { id: 'grain', label: '암석의 결 · 30cm', frame: 198, ...pose(0.3) },
  { id: 'ledge', label: '길가 바위 · 2m', frame: 198, ...pose(2) },
  { id: 'turn', label: '고갯길 굽이 · 10m', frame: 198, ...pose(10) },
  { id: 'ridge', label: '바위 능선 · 50m', frame: 198, ...pose(50) },
  { id: 'aerial', label: '호수와 산길 · 200m', frame: 198, ...pose(200) },
  {
    id: 'wall',
    label: '돌무더기 아래에서',
    eye: [4764.5, 181.53, -1566.9],
    target: [4761.9, 181.2, -1564.7],
    fov: 54,
    frame: 198,
  },
]

// The same two CC0 sources used in the Romsdalen study. The wall is scaled
// down to a road cut. The lower blocks sit between its toe and the tread.
export type ScanMode = 'virtual' | 'full' | 'indexed'
export function matterhornScans(
  mode: ScanMode = 'virtual',
  multiscale: boolean | 'auto' | 'predictive' = false,
): NonNullable<NonNullable<World['render']['virtualGeometry']>['scans']> {
  return {
    pages: mode === 'full' ? 4096 : 1856,
    pixelError: mode === 'virtual' ? 0.6 : 0,
    culling: mode === 'virtual',
    indexed: mode === 'indexed',
    ...(multiscale ? { multiscale } : {}),
    fallbackLevel: 14,
    coast_land_rocks_02: {
      position: [4763.666, 180.56, -1565.35],
      yaw: 98.36,
      pitch: -10.762,
      roll: -6.153,
      scale: 0.86,
      embed: 0.055,
    },
    coastal_cliff_04: {
      position: [4768.428, 181.27, -1564.592],
      yaw: 210.162,
      pitch: 1.101,
      roll: -1.788,
      scale: 0.2,
      embed: 0.055,
    },
  }
}

// Keep the lake walk and its compact web build independent of the scans.
export function matterhornPass(
  source: string,
  mode: ScanMode = 'virtual',
  debug = false,
  multiscale: boolean | 'auto' | 'predictive' = false,
) {
  const world = JSON.parse(source)
  world.render.virtualGeometry = {
    raster: 'direct',
    scans: matterhornScans(mode, multiscale),
    debug,
    ...(multiscale === 'predictive' ? { textureBudgetMiB: 256 } : {}),
  }
  world.bookmarks.unshift(...rockViews)
  world.camera = [
    [0, 0.3, 0.36],
    [2, 0.44, 0.35],
    [4, 0.81, 0.32],
    [6, 1.6, 0.26],
    [8, 3.1, 0.18],
    [10, 5.6, 0.097],
    [12, 9, 0.088],
    [15, 17, 0.092],
    [19, 44, 0.089],
    [23, 102, 0.086],
    [27, 172, 0.083],
    [30, 200, 0.082],
  ].map(([at, distance, pitch]) => ({ at, ...pose(distance, pitch) }))
  return JSON.stringify(world)
}
