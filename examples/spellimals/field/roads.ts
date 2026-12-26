import * as T from 'three'
import type { HabitatId } from '../habitats'
import { bounds, centers, regions } from './world'

// Painted into a mask once per field, then sampled by both soil and grass.
// Points are in world metres and include the two ways around the farm fence.
type Route = [number, number][]
export const roads: Record<HabitatId, { hue: number; paths: Route[] }> = {
  farm: {
    hue: 0xd7ae72,
    paths: [
      [
        [-11, 1],
        [-8.3, 0.1],
        [-5, -1],
        [-3, 0],
        [-2, -3],
        [0.3, -3.6],
        [3, -3],
        [6, 0],
        [7.45, 0],
      ],
      [
        [-3, 0],
        [-2, 3],
        [3.8, 3.45],
        [6, 0],
      ],
      [
        [-9, -3],
        [-8.15, 1.1],
        [-6, 4],
        [-2, 3],
        [-2, 5.6],
      ],
      [
        [-3, 0],
        [-2.95, -3.4],
        [-3.35, -4.32],
        [-5, -4],
      ],
    ],
  },
  grassland: {
    hue: 0xcda765,
    paths: [
      [
        [-11, 0.1],
        [-8, 1],
        [-4, 1],
        [-1, 2.6],
        [2, 2],
        [6, 0],
        [8, -1],
        [11, 0],
      ],
      [
        [-8, 1],
        [-4, -2],
        [1, 2],
      ],
    ],
  },
  riverside: {
    hue: 0xd7bc91,
    paths: [
      [
        [-11, 1],
        [-8, 1],
        [-3.57, 0.22],
        [-3.1, -2.02],
        [-1.5, 0.78],
        [1.25, 1.3],
        [4.9, 2.55],
        [5.9, 1.5],
        [7, -1],
        [11, 0],
      ],
      [
        [-5, 0],
        [-5, 3],
        [-1, 3],
        [2, 4],
        [4, 2],
      ],
    ],
  },
  woodland: {
    hue: 0xad6438,
    paths: [
      [
        [-11, 0],
        [-8, 1],
        [-5, 1],
        [-2, 1],
        [1, 2],
        [3.45, 3.5],
        [6, 1],
        [8, 1],
        [11, 0],
      ],
      [
        [-5, 1],
        [0, -2],
        [6, 1],
      ],
    ],
  },
  desert: {
    hue: 0xaf7244,
    paths: [
      [
        [-11, 0],
        [-8, 1],
        [-5, 0],
        [-2, -2],
        [1, 2],
        [4, -1],
        [7, 0],
        [11, 0],
      ],
      [
        [-5, 0],
        [-3, 4],
        [1, 2],
      ],
    ],
  },
  snowfield: {
    hue: 0x7da5bc,
    paths: [
      [
        [-11, -1],
        [-6, 0],
        [-3, 2],
        [-1, -1],
        [1, -0.7],
        [0.88, 2.4],
        [4.88, 2.35],
        [6, 0],
        [8, 0],
      ],
    ],
  },
}
// The endpoints meet the local trails. Approach the mill on the south
// side, and cross the river on the strip of dry land between the ponds.
const crossings: Route[] = [
  [
    [-20, -10],
    [-19, -8.35],
    [-16, -8.3],
    [-13, -9.6],
    [-11, -9.9],
  ],
  [
    [11, -10],
    [13, -10.1],
    [15, -11],
  ],
  [
    [-15, 10],
    [-13, 10.45],
    [-11, 10],
  ],
  [
    [11, 10],
    [13, 9.55],
    [15, 10],
  ],
  [
    [-28, -4.4],
    [-27.45, -1.5],
    [-28.5, 2],
    [-27.6, 6.9],
    [-27.5, 10.8],
  ],
  [
    [-1, -7.4],
    [0.7, -4.5],
    [0.2, -1],
    [-1.7, 2.9],
    [0, 8],
  ],
  [
    [23, -8],
    [22.25, -4],
    [23.85, 0.25],
    [22.95, 5],
    [22.57, 9.12],
  ],
]
const shortcutPath: Route = [
  [-3, 0],
  [6, 0],
]
export function pathsAcross(shortcut: boolean): Route[] {
  const routes = [...crossings]
  for (const region of regions) {
    const center = centers[region]
    const { paths } = roads[region]
    const local = region === 'farm' && shortcut ? [...paths, shortcutPath] : paths
    for (const route of local) routes.push(route.map(([x, z]) => [x + center.x, z + center.z]))
  }
  return routes
}

// Both the illustrated map and the terrain mask consume this exact SVG path.
export function pathData(paths: Route[]) {
  let d = ''
  for (const line of paths) {
    if (!line.length) continue
    d += 'M' + line[0].join(',')
    for (let i = 1; i < line.length; i++) {
      const [x, z] = line[i]
      const [nx, nz] = line[i + 1] ?? line[i]
      d += `Q${x},${z} ${(x + nx) / 2},${(z + nz) / 2}`
    }
  }
  return d
}

function mask(width: number, depth: number) {
  const sheet = document.createElement('canvas')
  sheet.width = width * 20
  sheet.height = depth * 20
  const ctx = sheet.getContext('2d')!
  const texture = new T.CanvasTexture(sheet)
  texture.flipY = false
  ctx.translate(sheet.width / 2, sheet.height / 2)
  ctx.scale(20, 20)
  ctx.lineCap = ctx.lineJoin = 'round'
  function paint(paths: Route[]) {
    ctx.fillStyle = 'black'
    ctx.fillRect(-width / 2, -depth / 2, width, depth)
    const track = new Path2D(pathData(paths))
    for (let i = 1; i <= 12; i++) {
      ctx.lineWidth = 2.25 - i * 0.14
      const v = i * 21
      ctx.strokeStyle = 'rgb(' + v + ',' + v + ',' + v + ')'
      ctx.stroke(track)
    }
    texture.needsUpdate = true
  }
  return { texture, width, depth, paint }
}
export function footpaths() {
  let local: ReturnType<typeof mask> | undefined, across: ReturnType<typeof mask> | undefined
  let last = '',
    open: boolean | undefined
  function paint(region: HabitatId, shortcut: boolean, openWorld = false) {
    const { hue, paths } = roads[region]
    if (openWorld) {
      across ??= mask(2 * bounds.x + 4, 2 * bounds.z + 4)
      if (open !== shortcut) {
        across.paint(pathsAcross(shortcut))
        open = shortcut
      }
      return { texture: across.texture, hue, width: across.width, depth: across.depth }
    }
    local ??= mask(26, 14)
    const key = region + shortcut
    if (key !== last) {
      local.paint(region === 'farm' && shortcut ? [...paths, shortcutPath] : paths)
      last = key
    }
    return { texture: local.texture, hue, width: local.width, depth: local.depth }
  }
  return {
    paint,
    dispose: () => {
      local?.texture.dispose()
      across?.texture.dispose()
    },
  }
}
