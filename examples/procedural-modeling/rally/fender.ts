import { displaced, stitchPreview } from './pressings'
import {
  materializeModel,
  modelSourceSchema,
  compileModelSource,
  evaluateModel,
  workshopV4,
  type SurfaceNetwork,
  type ModelSource,
} from '../../../packages/engine/src/modeling'
import { type Result, EngineFault } from '../../../packages/engine/src/result'
import { type Car, type State, type V, mm, mix, axle, Z } from './parts'
export function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const rows = [0, 1, 2, 3]
export function hood(z: number) {
  // Carry the same belt line across the door and both quarter panels.
  if (z >= 826) return 873 - 0.088 * (z - 826) - (0.000063 - 0.034 / 768) * (z - 826) ** 2
  if (z <= -826) return 891 - 0.08 * (-z - 826) - 0.000032 * (-z - 826) ** 2
  return waistHeight(z)
}
function waistHeight(z: number) {
  const u = (z + 826) / 1652
  return mix(891, 873, u * u * (3 - 2 * u)) + 7 * Math.sin(Math.PI * u)
}
// Top rail shared by the rear corner and the sail below the quarter light.
// The final handle follows the outboard edge of the rolled deck lid.
export function rearShoulder(u: number): V {
  const h = hood(-1594)
  return section(
    [
      [656, h, -1594],
      [656, h - 120 * (0.08 + 0.000064 * 768), -1714],
      [673, 798.6 - (40 * 17) / 656, -1878.6],
      [656, 790, -1880],
    ],
    u,
  )
}

// Width controls in mm, from arch foot to crown. Two spans let the haunch
// turn into the door without flattening the crown or moving the wheel cut.
function widths(end: number, inside: boolean) {
  return end > 0
    ? inside
      ? [
          [860, 860, 862, 878, 894, 920, 920],
          [858, 864, 865, 885, 905, 920, 920],
        ]
      : [
          [884, 887, 896, 905, 914, 920, 920],
          [887, 895, 898, 906, 914, 920, 920],
        ]
    : inside
      ? [
          [879, 884, 889, 899, 909, 920, 920],
          [889, 894, 897, 903, 909, 920, 920],
        ]
      : [
          [887, 904, 906, 913, 920, 920, 920],
          [917.5, 902, 899, 904, 909, 920, 920],
        ]
}

// Split the upright arch in half without disturbing the side elevation.
function split(a: number, b: number, c: number, d: number) {
  return [
    a,
    (a + b) / 2,
    (a + 2 * b + c) / 4,
    (a + 3 * b + 3 * c + d) / 8,
    (b + 2 * c + d) / 4,
    (c + d) / 2,
    d,
  ]
}
function wingRib(end: number, i: number): V[] {
  const inside = (i - 6) * end < 0
  const dir = inside ? -end : end
  const k = 6 - Math.abs(i - 6)
  const [lip, waist] = widths(end, inside)
  const z = end * 1210 + (i - 6) * 64
  const h = hood(z)
  // Compensate for the difference between sampled points and Bezier
  // handles of the quadratic rail. Shared first derivatives are exact.
  const top = h + (i % 3 ? ((end > 0 ? 0.000063 - 0.034 / 768 : 0.000032) * 192 ** 2) / 9 : 0)
  const y = split(326, 538.077, 710, 710)[k]
  const crown = 1 - ((6 - k) ** 2 - (k % 3 ? 1 : 0)) / 36
  const shoulder = inside ? (end > 0 ? 823 : 847) : 860
  // A tighter trailing return gives the rear wheel opening a rolled shoulder.
  const inset = !inside && end < 0 ? [0, 0, 7.7, 4.8, 1.9, 0, 0][k] : 0
  return [
    [lip[k], y - 0.4 * inset, end * 1210 + dir * (split(384, 384, 212.077, 0)[k] - inset)],
    [waist[k], mix(y, top, 0.44) + 5 * crown, z + dir * split(14, 0, 0, 0)[k]],
    [mix(shoulder, 919, crown), top + mix(8, 18, crown), z],
    [656, top, z],
  ]
}

export function wingSource(end: number, flare: number): ModelSource {
  const net: SurfaceNetwork = {
    id: 'wing',
    points: {},
    patches: [],
    seams: [],
  }
  const weights: Record<string, number> = {}
  const names = ['aftFoot', 'aft', 'fore', 'foreFoot']
  const ribs = Array.from({ length: 13 }, (_, i) => wingRib(end, i))
  const influence = [0, 0, 0.22, 0.5, 0.78, 1, 1]
  // Two extra handles on the rear rolled edge round out its lower and upper
  // returns independently. Split the other rails exactly, retaining 64 cuts.
  const trailing = [887, 895.5, 901, 904, 907, 910.8, 914, 917.2, 918.2, 919.1, 920, 920, 920]
  let column = 0
  for (const [index, name] of names.entries()) {
    const refine = end < 0 && index < 2
    const pieces = refine ? 2 : 1
    const start = index * 3
    const line = (i: number, j: number, axis: number) => {
      const coord = (k: number) => ribs[start + k][j][axis]
      if (!refine) return coord(i)
      if (j === 0 && axis === 0) return trailing[start * 2 + i]
      return split(coord(0), coord(1), coord(2), coord(3))[i]
    }
    for (let i = 0; i <= 3 * pieces; i++)
      for (const j of rows) {
        const key = 'p' + j + 'x' + (column + i)
        net.points[key] = [...mm([-line(i, j, 0), line(i, j, 1), line(i, j, 2)])]
        if (j === 0) {
          const w = (k: number) => influence[6 - Math.abs(start + k - 6)]
          weights[key] = refine ? split(w(0), w(1), w(2), w(3))[i] : w(i)
        }
      }
    for (let piece = 0; piece < pieces; piece++) {
      const id = refine ? name + piece : name
      const previous = net.patches.at(-1)
      const u0 = (index + piece / pieces) / 4
      net.patches.push({
        id,
        segments: [16 / pieces, 16],
        material: 'body',
        uv: [u0, 0, u0 + 0.25 / pieces, 1],
        net: rows.map((j) => rows.map((i) => 'p' + j + 'x' + (i + column))),
      })
      if (previous)
        net.seams.push({
          id: 'rail' + column,
          a: [previous.id, 'u1'],
          b: [id, 'u0'],
          reverse: false,
          continuity: 'G1',
        })
      column += 3
    }
  }
  return modelSourceSchema.parse({
    kind: 'modeling.source',
    version: 1,
    id: end > 0 ? 'frontWing' : 'rearWing',
    library: 'workshop@4',
    unit: 'm',
    angle: 'rad',
    seed: 42,
    program: {
      version: 1,
      compose: [
        { use: 'surface.network@1', options: net },
        {
          use: 'surface.offset@1',
          options: { id: 'flare', input: 'wing', weights, delta: [-flare / 1000, 0, 0] },
        },
        { use: 'part.place@1', options: { id: 'left', input: 'flare', position: [0, 0, 0] } },
        {
          use: 'part.place@1',
          options: { id: 'right', input: 'wing', position: [0, 0, 0], scale: [-1, 1, 1] },
        },
      ],
    },
    outputs: ['left', 'right'],
  })
}
export function sheet(source: ModelSource, preview = false) {
  const model = value(
    evaluateModel(value(compileModelSource(source, workshopV4)), undefined, { preview }),
  )
  return value(materializeModel(model.parts, model.plan.revision))
}
export function fenders(car: Car, s: State, mode?: 'preview' | 'final') {
  for (const end of mode ? [1] : [-1, 1]) {
    const source = car.kit
      ? end > 0
        ? displaced(car.kit.front, s.flare)
        : car.kit.rear
      : wingSource(end, end > 0 ? s.flare : 0)
    const preview = mode === 'preview'
    const a = sheet(mode ? { ...source, outputs: ['left'] } : source, preview)
    for (const side of mode ? [-1] : [-1, 1]) {
      const { add, tube, surface, box } = car.group(axle(side, end))
      const { mesh: draft } = a.instances.find((i) => i.part === (side < 0 ? 'left' : 'right'))!
      const mesh =
        preview && car.kit
          ? stitchPreview(draft, sheet({ ...source, outputs: ['left'] }).instances[0].mesh)
          : draft
      add('Fender', 'body', () => mesh, Z, Z, axle(side, end) + 'Wing', [-side, 1, 1])
      // Get the lip from the evaluated boundary, including the local edit, not from a second circle.
      const boundary: V[] = []
      for (let i = 0; i < mesh.positions.length; i += 3) {
        if (mesh.uvs![(i / 3) * 2 + 1] !== 0) continue
        const p: V = [
          -side * mesh.positions[i] * 1000,
          mesh.positions[i + 1] * 1000,
          mesh.positions[i + 2] * 1000,
        ]
        if (!boundary.some((q) => q[2] === p[2] && q[1] === p[1])) boundary.push(p)
      }
      boundary.sort((a, b) => a[2] - b[2])
      if (boundary.length !== (preview ? 33 : 65))
        throw Error('Broken arch boundary: ' + boundary.length)
      if (car.kit) {
        surface(
          'Lip',
          'body',
          (u, v) => {
            const [x, y, z] =
              boundary[Math.max(0, Math.min(boundary.length - 1, Math.round(u * (boundary.length - 1))))]
            const angle = Math.atan2(y - 326, z - end * 1210)
            const t = (Math.min(1, (8 * v) / 7) * Math.PI) / 2
            const depth = 1.5 * (1 - Math.cos(t)) + 8 * Math.max(0, v * 8 - 7)
            const radial = 1.5 * Math.sin(t)
            return [x - side * depth, y + radial * Math.sin(angle), z + radial * Math.cos(angle)]
          },
          boundary.length - 1,
          8,
          side > 0,
        )
      } else
        tube(
          'Lip',
          'body',
          boundary.map(([x, y, z]) => {
            // Roll the lip away from the tyre around the actual arch, including its feet.
            const angle = Math.atan2(y - 326, z - end * 1210)
            return [x - side * 4, y + 4 * Math.sin(angle), z + 3.8 * Math.cos(angle)]
          }),
          4,
          10,
        )
      const point = (u: number, v: number): V => {
        const t = u * (boundary.length - 1),
          i = Math.max(0, Math.min(boundary.length - 2, Math.floor(t)))
        const [x, y, z] = boundary[i].map((a, k) => mix(a, boundary[i + 1][k], t - i))
        return [mix(x, side * 507, v), y + 3 * Math.sin(v * Math.PI), z]
      }
      surface('Return', 'liner', point, boundary.length - 1, 6, side > 0)
      if (mode) continue
      box('WheelHouse', 'liner', [side * 500, 464, end * 1210], [14, 581, 780], 6)
    }
  }
}
function section(r: V[], t: number): V {
  const c = 1 - t
  const at = (i: number) => c ** 3 * r[0][i] + 3 * t * c * (c * r[1][i] + t * r[2][i]) + t ** 3 * r[3][i]
  return [at(0), at(1), at(2)] as V
}

// Transport the tangent plane of the bicubic wing through an adjacent sheet.
// The arch is vertical at its foot, so a constant-Z cut would be singular there.
export function edgeFrame(end: number, inside: boolean, t: number) {
  const direction = inside ? -end : end
  const index = direction > 0 ? 12 : 0
  const r = wingRib(end, index)
  const origin = section(r, t)
  const next = section(wingRib(end, index - direction), t)
  const prior = section(r, t - 0.0001)
  const tangent = section(r, t + 0.0001).map((x, i) => x - prior[i])
  const [dx, dy, dz] = next.map((x, i) => x - origin[i])
  const nx = dy * tangent[2] - dz * tangent[1]
  const ny = dz * tangent[0] - dx * tangent[2]
  const nz = dx * tangent[1] - dy * tangent[0]
  const follow = (x: number, y: number, z: number): V => {
    const k = (nx * x + ny * y + nz * z) / (nx * nx + ny * ny)
    return [x - nx * k, y - ny * k, z]
  }
  const magnitude = Math.hypot(nx, ny, nz) * direction
  const normal: V = [nx / magnitude, ny / magnitude, nz / magnitude]
  return { origin, follow, normal }
}
export function outerRib(t: number, z: number): V {
  const h = waistHeight(z)
  const x = section(
    [
      [851, 0, 0],
      [867, 0, 0],
      [816, 0, 0],
      [656, 0, 0],
    ],
    t,
  )[0]
  const y = section(
    [
      [0, 326, 0],
      [0, mix(326, h, 0.44), 0],
      [0, h + 8, 0],
      [0, h, 0],
    ],
    t,
  )[1]
  const end = z < 0 ? -1 : 1
  const span = end > 0 ? 136 : 338
  const d = 826 - Math.abs(z)
  if (d >= span) return [x, y, z]
  const {
    origin: [a, , c],
    follow,
  } = edgeFrame(end, true, t)
  const u = d / span
  const k = 1 - u * u * (3 - 2 * u)
  const factor = u * (1 - u) ** 2
  const rise = span * (1 - (1 - t) ** 3 - 1.68 * t * (1 - t) ** 2)
  const slope = (end > 0 ? 0.088 : 0.08) * rise
  const [dx, dy] = follow(0, slope, -end * span)
  return [
    mix(x, a, k) + factor * dx,
    y + factor * (dy - (rise * 7 * Math.PI) / 1652),
    z + (c - end * 826) * k,
  ]
}
