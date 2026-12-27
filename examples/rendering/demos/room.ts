import {
  boxMesh,
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  sheetMesh,
  tubeMesh,
} from '@everlight/rendering/host'
import type { Demo, Frame, Instance, Light, Mesh, Vec3 } from './spec'
import { mat, obj, rng, rot } from './kit'
import { aim, angles, motion } from './walk'

const paint = [
  mat('lime', '#f5e7ce', 0.65),
  mat('floor', '#cfc4b0', 0.2),
  mat('concrete', '#efddc3', 0.57),
  mat('carmine', '#bd241d', 0.81),
  mat('bronze', '#edb36b', 0.19, 0.92),
  mat('trim', '#c09459', 0.29, 0.78),
  mat('slate', '#333635', 0.26),
  mat('joint', '#544e48', 0.74),
  mat('bronzedSteel', '#554636', 0.37, 0.72),
  mat('mirror', '#fafaff', 0.056, 1),
  mat('plaster', '#fff9ed', 0.79),
  mat('bisque', '#fbf6ee', 0.4),
  mat('panel', '#f6d6a4', 0.52, 0, [4700, 3430, 2160]),
  mat('ash', '#ab744b', 0.47),
  mat('wood', '#71462c', 0.58),
  mat('glaze', '#729488', 0.2),
  mat('leaf', '#91a65d', 0.49),
  mat('olive', '#657c46', 0.56),
  mat('stem', '#4a3120', 0.76),
]
const probes = [
  {
    id: 'hall',
    position: [-0.22, 1.31, -1.15] as Vec3,
    minimum: [-4, 0, -4] as Vec3,
    maximum: [4, 5, 5] as Vec3,
    fade: 1,
  },
]
const actions = [
  '채광창 여닫기',
  '붉은 벽 이동',
  '직접광만',
  '반사 횟수',
  'AO 전환',
  '체적광 전환',
  '확산광 전환',
  '시점 변경',
  '벽 색 교체',
]

function arcade() {
  const half = 4 / 3
  const arc = Array.from({ length: 41 }, (_, i): [number, number] => {
    const a = Math.PI * (1 - i / 40)
    return [1.052 * Math.cos(a), 2.37 + 1.052 * Math.sin(a)]
  })
  return extrudeMesh('arch', {
    points: [[-half, 0], [-1.052, 0], ...arc, [1.052, 0], [half, 0], [half, 4.75], [-half, 4.75]],
    length: 0.42,
    bevel: 0.014,
  })
}

// Project the solid angle of a sphere onto the upward-facing hemisphere. The
// bottle bellies and stone drums use round proxies. Their overlap is approximate.
function contact(fixed: Instance[], meshes: Mesh[]) {
  const rounds = fixed.flatMap(({ mesh, position: [x, y, z], scale, id }) => {
    if (mesh === 'sphere' && typeof scale === 'number') return [[x, y, z, scale / 2]]
    if (mesh === 'bottle' && typeof scale === 'number') return [[x, y + 0.375 * scale, z, 0.372 * scale]]
    if (id === 'base') return [[x, 0.81, z, 0.81]]
    if (id === 'disc') return [[x, 0.289, z, 0.289]]
    return []
  })
  const solid = boxMesh('solid')
  const sides = { ...solid, indices: solid.indices.filter((i) => solid.normals[3 * i + 1] < 0.99) }
  const tiles = [6, 12] as const
  const tops = tiles.map((density) =>
    sheetMesh('lid', {
      columns: Math.ceil((density * 4) / 3),
      rows: density,
      at: (u, v) => [u - 0.5, 0.5, v - 0.5],
    }),
  )
  return fixed.map((item) => {
    const [x, y, z] = item.position
    const scale = item.scale
    if (
      (item.surface !== 'floor' && !item.id.startsWith('tread')) ||
      !scale ||
      typeof scale === 'number'
    )
      return item
    const level = y + scale[1] / 2
    const nearby = rounds.filter(
      ([cx, cy, cz, r]) =>
        cy > level &&
        Math.abs(cx - x) < scale[0] / 2 + 1.6 * r &&
        Math.abs(cz - z) < scale[2] / 2 + 1.6 * r,
    )
    const top = tops[nearby.length ? 1 : 0]
    const colors = new Float32Array((top.positions.length / 3) * 4).fill(1)
    for (let i = 0; i < top.positions.length / 3; i++) {
      const px = x + scale[0] * top.positions[i * 3],
        pz = z + scale[2] * top.positions[i * 3 + 2]
      const edge = Math.min(3.91 - Math.abs(px), pz + 3.07, 5 - pz)
      let visibility = 1 - 0.48 * Math.exp(-Math.max(0, edge) * 4)
      for (const [cx, cy, cz, r] of rounds) {
        const dy = cy - level
        if (dy <= 0) continue
        const distance = Math.hypot(cx - px, dy, cz - pz)
        visibility *= 1 - (dy * r * r) / distance ** 3
      }
      colors[i * 4 + 3] = Math.max(0.025, visibility)
    }
    const mesh = mergeMeshes('contact-' + item.id, [{ mesh: sides }, { mesh: { ...top, colors } }])
    meshes.push(mesh)
    return { ...item, mesh: mesh.id }
  })
}
function gallery() {
  const fixed: Instance[] = []
  const meshes = [
    arcade(),
    latheMesh('bottle', {
      points: [
        [0, 0],
        [0.2, 0],
        [0.2, 0.042],
        [0.235, 0.062],
        [0.31, 0.18],
        [0.369, 0.37],
        [0.372, 0.47],
        [0.35, 0.565],
        [0.306, 0.651],
        [0.231, 0.722],
        [0.158, 0.767],
        [0.127, 0.81],
        [0.115, 0.85],
        [0.114, 0.98],
        [0.135, 1.018],
        [0.13, 1.035],
        [0.105, 1.035],
        [0.085, 0.99],
        [0.089, 0.86],
        [0.131, 0.76],
        [0.31, 0.52],
        [0.25, 0.18],
        [0, 0.085],
      ],
      segments: 52,
    }),
    latheMesh('drum', {
      points: [
        [0, 0],
        [0.82, 0],
        [0.86, 0.045],
        [0.87, 0.065],
        [0.87, 0.39],
        [0.866, 0.405],
        [0.84, 0.43],
        [0, 0.43],
      ],
      segments: 92,
    }),
    latheMesh('socket', {
      points: [
        [0.22, 0],
        [0.51, 0],
        [0.51, 0.025],
        [0.395, 0.055],
        [0.37, 0.095],
        [0.37, 0.144],
        [0.34, 0.144],
        [0.22, 0.01],
      ],
      segments: 80,
      closed: true,
    }),
    sheetMesh('blade', {
      columns: 6,
      rows: 4,
      at(u, v) {
        const angle = 2 * Math.PI * u
        const width = Math.sin(Math.PI * v)
        return [
          0.041 * Math.cos(angle) * width,
          0.212 * v,
          0.006 * Math.sin(angle) * width + 0.024 * Math.sin(5 * v),
        ]
      },
    }),
  ]
  const box = (s: string, p: Vec3, scale: Vec3) =>
    fixed.push(obj('block' + fixed.length, 'box', s, p, scale))
  // Full perimeter behind the reveals. The aperture is shared by the three ceiling cuts and the CPU light.
  box('lime', [0, 2.5, -4.13], [8.2, 5.3, 0.26])
  box('lime', [0, 2.5, 5.1], [8.2, 5, 0.2])
  // A real entrance with backlit side panes is visible behind the viewer in the polished metal.
  box('bronzedSteel', [0, 1.86, 4.968], [4.42, 3.72, 0.05])
  for (const side of [-1, 1]) {
    box('wood', [side * 0.612, 1.56, 4.922], [1.208, 3.1, 0.052])
    box('trim', [side * 0.119, 1.39, 4.849], [0.025, 0.84, 0.056])
    box('panel', [side * 1.72, 1.88, 4.921], [0.81, 3.36, 0.035])
    for (let i = 0; i < 5; i++)
      box('bronzedSteel', [side * (1.36 + i * 0.18), 1.88, 4.88], [0.027, 3.44, 0.064])
    box('joint', [side * 4.13, 2.5, 0.5], [0.26, 5.3, 9.3])
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 4; j++)
        box('concrete', [side * 3.965, 0.625 + j * 1.25, -3.25 + 1.5 * i], [0.07, 1.244, 1.494])
    box('slate', [side * 3.91, 0.056, 0.5], [0.056, 0.112, 9])
    box('trim', [side * 3.912, 0.127, 0.5], [0.053, 0.012, 9])
    box('ash', [side * 3.83, 4.775, 0.5], [0.24, 0.18, 9])
  }
  box('joint', [0, -0.12, 0.5], [8, 0.13, 9])
  for (let row = 0; row < 9; row++)
    for (let col = 0; col < 6; col++) {
      fixed.push(
        obj(
          'tile' + row + '-' + col,
          'box',
          'floor',
          [-4 + ((col + 0.5) * 4) / 3, -0.031, -3.5 + row],
          [4 / 3 - 0.006, 0.062, 0.994],
        ),
      )
    }
  for (const x of [-3.58, 3.58]) box('trim', [x, 0.001, 0.5], [0.016, 0.002, 9])
  for (const z of [1.995, 2.035]) box('trim', [0, 0.001, z], [7.16, 0.002, 0.013])
  box('plaster', [-3.5, 5.14, 0.5], [1, 0.3, 9])
  box('plaster', [2.4, 5.14, 0.5], [3.2, 0.3, 9])
  box('plaster', [-1.1, 5.14, -3.55], [3.8, 0.3, 0.9])
  box('plaster', [-1.1, 5.14, 3.7], [3.8, 0.3, 2.6])
  for (const x of [-3, 0.8]) {
    box('wood', [x, 4.9, -0.35], [0.135, 0.245, 5.7])
    box('trim', [x, 4.76, -0.35], [0.15, 0.035, 5.7])
  }
  for (let j = 0; j <= 5; j++) {
    const z = -3.09 + 1.095 * j
    box('bronzedSteel', [-1.1, 5.02, z], [3.81, 0.145, 0.048])
    box('ash', [-1.1, 4.931, z], [3.81, 0.058, 0.082])
  }
  // Deep jambs and a timber screen mounted behind the central opening.
  for (const x of [-8 / 3, 0, 8 / 3]) {
    fixed.push(obj('arch' + x, 'arch', 'concrete', [x, 0, -3.28]))
    for (const side of [-1, 1]) {
      box('trim', [x + side * 1.12, 0.143, -3.068], [0.056, 0.286, 0.022])
      box('slate', [x + side * 1.192, 0.061, -3.27], [0.28, 0.122, 0.47])
    }
  }
  box('wood', [0, 4.832, -3.28], [8, 0.17, 0.47])
  box('trim', [0, 4.74, -3.028], [8, 0.028, 0.046])
  box('bronzedSteel', [0, 2.1, -3.94], [2.4, 4.2, 0.1])
  for (let i = 0; i < 21; i++) box('ash', [(i - 10) * 0.104, 2, -3.835], [0.075, 4, 0.108])
  for (let i = 0; i < 4; i++)
    fixed.push(
      obj(
        'tread' + i,
        'box',
        'concrete',
        [2.67, 0.093 + 0.186 * i, -2.48 - i * 0.21],
        [2.39, 0.186, 2.69 - i * 0.42],
      ),
    )
  // The polished globe sits in a turned brass seat, on a recessed dark stone plinth.
  const x = -0.22,
    z = -1.15
  fixed.push(
    obj('toe', 'cylinder', 'bronzedSteel', [x, 0.046, z], [1.57, 0.092, 1.57]),
    obj('base', 'drum', 'slate', [x, 0.092, z]),
    obj('inlay', 'cylinder', 'trim', [x, 0.524, z], [1.69, 0.014, 1.69]),
    obj('seat', 'socket', 'bronze', [x, 0.531, z]),
    obj('orb', 'sphere', 'mirror', [x, 1.31, z], 1.46),
    obj('porcelain', 'sphere', 'bisque', [-1.78, 0.48, -0.5], 0.96),
    obj('gold', 'sphere', 'bronze', [1.065, 0.42, -0.21], 0.732),
    obj('disc', 'cylinder', 'slate', [1.065, 0.032, -0.21], [0.611, 0.064, 0.611]),
    obj('collar', 'cylinder', 'trim', [1.065, 0.08, -0.21], [0.384, 0.053, 0.384]),
    obj('jug', 'bottle', 'glaze', [2.57, 0.744, -2.61], 1.12),
    obj('small-bottle', 'bottle', 'bisque', [3.13, 0.744, -2.67], 0.51),
  )
  // One sculpted bronze ribbon, varying in section and curvature along its length.
  const band = sheetMesh('ribbon', {
    columns: 18,
    rows: 112,
    at(u, v) {
      const turn = v * Math.PI * 2,
        section = u * Math.PI * 2
      const shoulder = 0.66 + 0.21 * Math.sin(turn + 0.7)
      const r = 1.24 + Math.cos(section) * (0.14 + 0.09 * Math.sin(turn * 2 + 0.1))
      return [
        r * shoulder * Math.cos(turn),
        r * Math.sin(turn),
        0.38 * Math.sin(2 * turn) + 0.161 * Math.sin(section),
      ]
    },
  })
  meshes.push(band)
  fixed.push(obj('loop', 'ribbon', 'bronze', [-0.09, 1.61, -2.35], 1, rot(0.32, 0, -0.29)))
  box('slate', [-0.09, 0.164, -2.35], [1.48, 0.328, 0.97])
  // Forked stems and leaves share the same blade mesh. Positions follow the centreline of each stem.
  const random = rng(601)
  for (let i = 0; i < 7; i++) {
    const points: Vec3[] = []
    const angle = i * 2.4
    const reach = 0.48 + random() * 0.36
    const height = 0.78 + random() * 0.77
    for (let j = 0; j <= 9; j++) {
      const t = j / 9,
        span = reach * t ** 1.35
      const p: Vec3 = [
        2.57 + Math.cos(angle) * span,
        1.81 + height * t - 0.22 * t ** 4,
        -2.61 + Math.sin(angle) * span * 0.57,
      ]
      points.push(p)
      if (j > 2)
        for (const side of [-1, 1]) {
          fixed.push(
            obj(
              'leaf' + fixed.length,
              'blade',
              random() > 0.46 ? 'olive' : 'leaf',
              p,
              0.6 + 0.6 * random(),
              rot(angle + side * random(), random() * 1.1, side * (0.38 + 0.88 * random())),
            ),
          )
        }
    }
    const branch = tubeMesh('branch' + i, { points, radius: 0.009, segments: 6 })
    meshes.push(branch)
    fixed.push(obj(branch.id, branch.id, 'stem', [0, 0, 0]))
  }
  fixed.push(
    obj('track', 'cylinder', 'bronzedSteel', [1.62, 4.82, -0.32], [0.18, 0.36, 0.18]),
    obj(
      'spot',
      'cylinder',
      'bronzedSteel',
      [1.62, 4.62, -0.32],
      [0.21, 0.241, 0.21],
      rot(0, 0.58, 0.23),
    ),
  )
  return { fixed, shaded: contact(fixed, meshes), meshes }
}

const shots: readonly { eye: Vec3; target: Vec3; fov: number }[] = [
  { eye: [1.83, 1.82, 4.54], target: [-0.43, 1.51, -1.15], fov: 0.866 },
  { eye: [-2.28, 1.04, 3.2], target: [0.16, 1.15, -1.52], fov: 0.81 },
  { eye: [0.47, 1.22, 1.42], target: [-0.38, 1.21, -1.15], fov: 0.76 },
  { eye: [2.87, 1.77, 2.79], target: [2.41, 1.48, -2.64], fov: 0.68 },
]
const lamps: Light[] = [-8 / 3, 0, 8 / 3].map((x, i) => ({
  kind: 'spot',
  id: 'recess' + i,
  position: [x, 3.21, -3.53],
  direction: [0, -1, 0.33],
  color: [1, 0.773, 0.499],
  candela: 11200,
  range: 4.7,
  inner: 0.56,
  outer: 1.03,
}))

lamps.push({
  kind: 'spot',
  id: 'ceramic',
  position: [1.62, 4.55, -0.32],
  direction: [0.25, -0.91, -0.61],
  color: [1, 0.839, 0.654],
  candela: 123000,
  range: 6.3,
  inner: 0.19,
  outer: 0.414,
})
// Circle footprints for the pieces and the dais. Stay outside the ribbon base and
// the first riser. The moving wall is checked in its own rotated coordinates.
function floorPlan(fixed: Instance[]) {
  const radius = 0.24
  const pieces = fixed.flatMap(({ id, mesh, position: [x, , z], scale }) => {
    if (id === 'base') return [{ x, z, r: 0.87 }]
    if (typeof scale !== 'number') return []
    if (mesh === 'sphere') return [{ x, z, r: scale / 2 }]
    if (mesh === 'bottle') return [{ x, z, r: 0.372 * scale }]
    return []
  })
  return (x: number, z: number, wall: Instance) => {
    if (Math.abs(x) > 3.52 || z > 4.72 || z < -2.77) return false
    if (z < -1.135 + radius && x > 1.475 - radius) return false
    if (z < -1.865 + radius && Math.abs(x + 0.09) < 0.95 + radius) return false
    if (pieces.some((p) => Math.hypot(x - p.x, z - p.z) < p.r + radius)) return false
    const dx = x - wall.position[0],
      dz = z - wall.position[2]
    const [, y, , w] = wall.rotation!
    const cos = 1 - 2 * y * y,
      sin = 2 * y * w
    return Math.abs(dx * cos - dz * sin) > 0.08 + radius || Math.abs(dx * sin + dz * cos) > 1.83 + radius
  }
}
function partition(near: boolean, red: boolean) {
  return obj(
    'partition',
    'box',
    red ? 'carmine' : 'lime',
    [near ? -2.37 : -3.52, 1.92, -1.18],
    [0.16, 3.84, 3.66],
    rot(near ? -0.5 : -0.16),
  )
}

export const room: Demo = {
  navigation: 'scene',
  id: 6,
  title: '채광창과 붉은 벽',
  subtitle: '채광창을 닫고 붉은 벽을 옮겨 흰 구에 번진 빛과 거울에 비친 전시실을 비교하세요.',
  actions,
  hint: 'WASD 이동 · 방향키 시선 · 8 시점 전환',
  create() {
    const { fixed, shaded, meshes } = gallery()
    let open = true,
      near = false,
      ambient = true,
      ao = true,
      fog = false,
      irradiance = true,
      hops = 2,
      view = 0,
      red = true
    const clear = floorPlan(fixed)
    let eye = shots[view].eye
    let facing = angles(eye, shots[view].target)
    return (input) => {
      const { action } = input
      switch (actions.indexOf(action ?? '')) {
        case 0:
          open = !open
          break
        case 1:
          if (clear(eye[0], eye[2], partition(!near, red))) near = !near
          break
        case 2:
          ambient = !ambient
          break
        case 3:
          hops = hops === 8 ? 1 : hops * 2
          ambient = true
          break
        case 4:
          ao = !ao
          break
        case 5:
          fog = !fog
          break
        case 6:
          irradiance = !irradiance
          ambient = true
          break
        case 7:
          view = (view + 1) % shots.length
          eye = shots[view].eye
          facing = angles(eye, shots[view].target)
          break
        case 8:
          red = !red
          break
      }
      const wall = partition(near, red)
      const instances = [...(ao && ambient ? shaded : fixed), wall]
      if (!open) instances.push(obj('cover', 'box', 'slate', [-1.1, 5.26, -0.35], [3.9, 0.24, 5.7]))
      const shot = shots[view]
      const control = motion(input, 1.9)
      if (input.keys.has('KeyK')) {
        eye = shot.eye
        facing = angles(eye, shot.target)
      }
      facing = control.turn(facing)
      if (control.moving) {
        const [dx, , dz] = control.move(facing)
        // Resolve the two axes separately so a diagonal step slides along a wall.
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.075))
        let [x, y, z] = eye
        for (let step = 0; step < steps; step++) {
          if (clear(x + dx / steps, z, wall)) x += dx / steps
          if (clear(x, z + dz / steps, wall)) z += dz / steps
        }
        eye = [x, y, z]
      }
      const target = aim(eye, facing)
      return {
        eye,
        target,
        fov: shot.fov,
        iso: 310,
        sun: [-0.153, -0.88, -0.38],
        lux: 109000,
        probes,
        lights: lamps,
        meshes,
        surfaces: paint,
        instances,
        mode: { ambient, ao, fog, bounces: hops, irradiance, temporal: true },
        cut: action !== undefined,
        metrics: {
          채광창: open ? '열림' : '닫힘',
          조명: ambient ? (irradiance ? '반사 + 확산' : '반사 + 하늘') : '직접광',
          프로브: ambient ? hops + '회' : '꺼짐',
          AO: ao && ambient ? '켜짐' : '꺼짐',
          체적광: fog ? '켜짐' : '꺼짐',
        },
        note: '왼쪽 도자기 구의 색과 거울 구 속 전시실을 비교하세요.',
      } satisfies Frame
    }
  },
}
