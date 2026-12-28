import {
  boxMesh,
  sheetMesh,
  tubeMesh,
  cylinderMesh,
  lookAt,
  axisRotation,
  type Camera,
  type Instance,
  type Mesh,
  type RenderWorld,
  type Surface,
  type TextureData,
  type Vec3,
} from '@everlight/rendering/host'

export const views = [
  { name: 'Flow', target: [-0.003, -0.025, 0.12], yaw: -0.56, pitch: 0.43, distance: 1.49, fov: 0.62 },
  { name: 'Array', target: [0.77, -0.785, 0.09], yaw: 0.68, pitch: 0.44, distance: 4.56, fov: 0.52 },
  { name: 'Contour', target: [0.91, 0.17, 0.1], yaw: -0.69, pitch: 0.26, distance: 2.18, fov: 0.715 },
] as const

export function camera(index: number, aspect: number, dx = 0, dy = 0, zoom = 1): Camera {
  const { target, yaw, pitch, distance, fov } = views[index]
  const a = yaw + dx,
    b = pitch + dy,
    r = distance / zoom
  const eye: Vec3 = [
    target[0] + Math.sin(a) * Math.cos(b) * r,
    target[1] + Math.sin(b) * r,
    target[2] + Math.cos(a) * Math.cos(b) * r,
  ]
  return {
    position: eye,
    rotation: lookAt(eye, target),
    near: 0.018,
    fov: fov * Math.max(0.91, Math.min(1.28, 0.77 / aspect)),
  }
}

const { sin, cos, exp, abs, pow, min, max } = Math
const smooth = (x: number) => {
  const a = max(0, min(1, x))
  return a * a * (3 - 2 * a)
}
function skin(id: string, cell: boolean, k: number): Mesh {
  return sheetMesh(id, {
    columns: 176,
    rows: 184,
    at(u, v) {
      const x = (u - 0.5) * 2,
        y = 1 - 2 * v
      const t = min(1 - abs(x), 1 - abs(y))
      const seal = smooth((t - 0.033) * 11)
      const crease =
        sin(8 * x + 2 * sin(6 * y + k)) * 0.014 + sin(10 * y + 3 * x + sin(7 * x + k)) * 0.009
      const hem = 0.002 * sin(118 * t) + 0.002 * sin(320 * t)
      const lines = sin(33 * x + 9 * y + sin(13 * y + k) * 2) * sin(19 * y + 12 * x + k)
      const folds = 0.012 * lines + 0.007 * sin(67 * x + 13 * sin(3 * y) + 2 * sin(29 * x + 27 * y))
      const corner =
        exp(-t * 6) * (cell ? 1 : 0.48) * (folds + 0.024 * sin(22 * (x + y + k) + 5 * sin(4 * x)))
      const ridge = sin(x * 4.2 + 2 * sin(y * 3 + k)) * 0.035 + cos(y * 5 - 2 * x + k) * 0.026
      const dist = pow(abs(x + 0.03 * sin(6 * y)), 4) + pow(abs(y + 0.06 * cos(5 * x) + 0.23), 4)
      let z = 0.014 + hem * (1 - seal) + corner
      z +=
        seal * (0.044 + 0.068 * (1 - pow(x, 4)) * (1 - pow(y, 4)) + ridge + crease * (cell ? 1 : 0.52))
      if (cell) {
        const q = smooth((dist - 0.085) * 11)
        z +=
          0.06 * (1 - q) + 0.0016 * q * (sin(103 * x + 3 * sin(24 * y)) + cos(103 * y + 3 * cos(25 * x)))
        z += 0.006 * sin(26 * x + 7 * y) * cos(17 * y + 6 * x) * seal
      }
      return [
        x * (0.54 + 0.005 * sin(y * 13 + k)) * (1 - 0.035 * pow(abs(y), 12)),
        y * (0.56 + 0.004 * cos(x * 17)) * (1 - 0.034 * pow(abs(x), 12)),
        z,
      ]
    },
  })
}

export function rack(textures: TextureData[]): RenderWorld {
  const meshes: Mesh[] = [
    boxMesh('box'),
    cylinderMesh('pin'),
    skin('cell', true, 1),
    skin('foil', false, 0.3),
    skin('grey', false, 2),
    sheetMesh('sign', { columns: 1, rows: 1, at: (u, v) => [u - 0.5, 0.5 - v, 0] }),
  ]
  const surfaces: Surface[] = []
  const instances: Instance[] = []
  const finish = (id: string, kind: number, rgb: Vec3, texture?: string) =>
    surfaces.push({
      id,
      program: 'film',
      baseColor: [...rgb, 1],
      extra: [kind],
      ...(texture && { textures: { baseColor: texture } }),
    })
  finish('silver', 1, [1, 1, 1], 'ink')
  finish('pouch', 2, [1, 1, 1], 'ink')
  finish('carbon', 3, [0.22, 0.29, 0.31], 'ink')
  finish('hose', 4, [0.018, 0.19, 0.56])
  finish('clip', 4, [0.27, 0.3, 0.29])
  finish('rubber', 4, [0.033, 0.055, 0.061])
  finish('label', 5, [1, 1, 1], 'plate')
  finish('tag', 5, [1, 1, 1], 'tag')
  finish('projection', 6, [1, 1, 1], 'type')
  finish('back', 7, [0, 0, 0])
  const put = (
    id: string,
    mesh: string,
    surface: string,
    position: Vec3,
    scale: Vec3 | number = 1,
    rotation?: Instance['rotation'],
  ) => instances.push({ id, mesh, surface, position, scale, ...(rotation && { rotation }) })
  put('back', 'sign', 'back', [0.4, 0, -1.5], [12, 7, 1])
  const pipe = (id: string, points: Vec3[], radius: number) =>
    meshes.push(tubeMesh(id, { points, radius, segments: 14 }))
  const arc = Array.from({ length: 11 }, (_, i): Vec3 => [
    0,
    -0.054 + 0.041 * (1 - cos(i * 0.15708)),
    0.255 + 0.041 * sin(i * 0.15708),
  ])
  pipe('hook', [[0, -0.054, -0.03], ...arc, [0, 0.066, 0.296]], 0.012)
  pipe(
    'rail',
    [
      [-0.56, 0, 0],
      [0.56, 0, 0],
    ],
    0.011,
  )
  for (let j = 0; j < 3; j++)
    for (let i = -1; i <= 3; i++) {
      const x = i * 1.11,
        y = -1.16 * j,
        id = 'r' + j + 'c' + (i + 1)
      const variant = i === 0 ? 'cell' : i === 1 && j === 0 ? 'foil' : 'grey'
      put(id, variant, variant === 'cell' ? 'pouch' : variant === 'foil' ? 'silver' : 'carbon', [
        x,
        y,
        0,
      ])
      put(id + 'back', 'box', 'rubber', [x, y, -0.054], [1.074, 1.108, 0.086])
      put(id + 'rail', 'rail', 'hose', [x, y + 0.564, 0.069])
      put(id + 'bar', 'box', 'rubber', [x - 0.553, y, -0.02], [0.029, 1.15, 0.045])
      const ax = x - (i === 1 && j === 0 ? 0.432 : 0.287),
        ay = y + 0.548
      for (const side of [-1, 1]) {
        const px = ax + 0.064 * side
        put(id + 'hook' + side, 'hook', 'hose', [px, ay, 0])
        put(id + 'lock' + side, 'pin', 'rubber', [px, ay + 0.028, 0.296], [0.033, 0.034, 0.033])
        put(id + 'ring' + side, 'pin', 'clip', [px, ay + 0.048, 0.296], [0.034, 0.009, 0.034])
      }
      put(id + 'board', 'box', 'rubber', [ax, ay + 0.118, 0.294], [0.286, 0.13, 0.011])
      put(id + 'label', 'sign', 'label', [ax, ay + 0.118, 0.3], [0.284, 0.128, 1])
      if (i !== 0 || j !== 0)
        put(
          id + 'tag',
          'sign',
          'tag',
          [ax + 0.04, ay - 0.125, 0.222],
          [0.087, 0.121, 1],
          axisRotation([0, 0, 1], -0.16),
        )
    }
  // Extra rail in front of the sealed seams.
  for (let j = 0; j < 3; j++) {
    const y = 0.552 - 1.16 * j
    put('bus' + j, 'rail', 'hose', [0.8, y, 0.222], [4.4, 0.82, 0.82])
    for (let i = -1; i <= 2; i++)
      put(
        'join' + j + 'a' + (i + 1),
        'pin',
        'rubber',
        [i * 1.11 + 0.537, y, 0.222],
        [0.038, 0.071, 0.038],
        axisRotation([0, 0, 1], Math.PI / 2),
      )
  }
  put('nearPlate', 'sign', 'label', [-0.265, 0.265, 0.307], [0.232, 0.107, 1])
  put('nearBody', 'box', 'rubber', [-0.265, 0.265, 0.299], [0.234, 0.109, 0.014])
  for (const side of [-1, 1])
    put('latch' + side, 'hook', 'hose', [-0.265 + side * 0.047, 0.164, 0], 0.98)
  put('nearTag', 'sign', 'tag', [-0.21, 0.076, 0.24], [0.074, 0.099, 1], axisRotation([0, 0, 1], 0.25))
  put('data', 'sign', 'projection', [0.021, 0.042, 0.265], [0.86, 0.68, 1])
  return {
    id: 'spatial',
    revision: 1,
    meshes,
    surfaces,
    instances,
    textures,
    lights: [],
    environment: {},
  }
}
