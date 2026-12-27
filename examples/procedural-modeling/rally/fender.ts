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
import { type Car, type State, type V, mm, mix, axle, transform, Z } from './parts'
export function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
const rows = [0, 1, 2, 3]
export function hood(z: number) {
  // Carry the same belt line across the door and both quarter panels.
  if (z >= 826) return 873 - 0.054 * (z - 826) - 0.000063 * (z - 826) ** 2
  if (z <= -826) return 891 - 0.08 * (-z - 826) - 0.000032 * (-z - 826) ** 2
  const u = (z + 826) / 1652
  return mix(891, 873, u * u * (3 - 2 * u)) + 7 * Math.sin(Math.PI * u)
}
export function wingSource(end: number, flare: number): ModelSource {
  const net: SurfaceNetwork = {
    id: 'wing',
    points: {},
    patches: [],
    seams: [{ id: 'crown', a: ['aft', 'u1'], b: ['fore', 'u0'], reverse: false, continuity: 'G1' }],
  }
  const weights: Record<string, number> = {}
  const arc = [-384, -384, -212.077, 0, 212.077, 384, 384]
  const height = [326, 538.077, 710, 710, 710, 538.077, 326]
  for (let i = 0; i <= 6; i++) {
    const z = end * 1210 + (i - 3) * 128
    // Use derivative handles at 1/3 and 2/3 of each span. Sampling a quadratic
    // directly at the handles lowers the crown relative to the bonnet.
    const anchor = z + (i % 3 === 1 ? -128 : i % 3 === 2 ? 128 : 0)
    const slope = end > 0 ? -0.054 - 0.000126 * (anchor - 826) : 0.08 + 0.000064 * (-anchor - 826)
    const top = hood(anchor) + slope * (z - anchor)
    const outside = i === 0 || i === 6
    // Keep the door-facing haunch narrower than the outer bumper returns.
    const inboard = (i - 3) * end < 0
    const x = inboard ? [920, 920, 868, 861][Math.abs(i - 3)] : [920, 920, 897, 882][Math.abs(i - 3)]
    const line: V[] = [
      [-x, height[i], end * 1210 + arc[i]],
      [
        -(outside ? (inboard ? 882 : 913) : Math.min(920, x + 11)),
        mix(height[i], top, 0.44),
        end * 1210 + mix(arc[i], (i - 3) * 128, 0.4) + (i === 0 ? -14 : i === 6 ? 14 : 0),
      ],
      [-(outside ? 838 : 886), top + (outside ? 8 : 42), z],
      [-656, top, z],
    ]
    for (const j of rows) {
      const key = 'p' + j + 'x' + i
      net.points[key] = [...mm(line[j])]
      if (j === 0 && i >= 1 && i <= 5) weights[key] = i === 1 || i === 5 ? 0.45 : 1
    }
  }
  for (const start of [0, 3]) {
    net.patches.push({
      id: start ? 'fore' : 'aft',
      segments: [32, 16],
      material: 'body',
      uv: [start / 6, 0, (start + 3) / 6, 1],
      net: rows.map((j) => rows.map((i) => 'p' + j + 'x' + (i + start))),
    })
  }
  // Enforce coincident first derivatives at the crown, including the sloping bonnet.
  for (const j of [1, 2, 3]) {
    const p = net.points['p' + j + 'x3']
    p[1] = (net.points['p' + j + 'x2'][1] + net.points['p' + j + 'x4'][1]) / 2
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
    const source = wingSource(end, end > 0 ? s.flare : 0)
    const preview = mode === 'preview'
    const a = sheet(mode ? { ...source, outputs: ['left'] } : source, preview)
    for (const side of mode ? [-1] : [-1, 1]) {
      const { add, tube, surface, box } = car.group(axle(side, end))
      const { mesh } = a.instances.find((i) => i.part === (side < 0 ? 'left' : 'right'))!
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
      tube(
        'Lip',
        'body',
        boundary.map(([x, y, z]) => [x - side * 5, y + 3, z]),
        5,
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
export function outerRib(t: number, z: number): V {
  const h = hood(z)
  const c = 1 - t
  return [
    847 * c ** 3 +
      3 * 862 * c * c * t +
      3 * 805 * c * t * t +
      656 * t ** 3 +
      Math.min(1, Math.max(0, (Math.abs(z) - 670) / 156)) ** 2 *
        ((Math.abs(z) < 1000 ? 14 : 35) * c ** 3 +
          (Math.abs(z) < 1000 ? 60 : 153) * c * c * t +
          99 * t * t * c),
    326 * c ** 3 + 3 * mix(326, h, 0.44) * c * c * t + 3 * (h + 8) * c * t * t + h * t ** 3,
    z,
  ]
}
export function flank(car: Car) {
  for (const side of [-1, 1]) {
    const a = car.group(side < 0 ? 'Left' : 'Right', 'body', transform(Z, Z, [side, 1, 1]))
    for (const end of [-1, 1]) {
      const z0 = end * 1594
      const name = end === 1 ? 'Nose' : 'Tail'
      a.surface(
        name,
        'body',
        (u, v) => {
          const [x, y] = outerRib(v, z0)
          const t = u * 1.42
          let px = x - (182 - 181 * v ** 3) * (1 - Math.cos(t))
          const py = y + u * (end > 0 ? -41 - 21 * u * v : -19)
          // The return wraps around the lamp bucket. Leave clearance for the
          // seal, including the chords between sampled elevations.
          if (end > 0) {
            const d = Math.hypot(px - 618, py - 591)
            const tuck = d - 152
            px += 0.5 * (Math.hypot(tuck, 6) - tuck)
          }
          const bend = 42 * v * (1 - v) ** 2 * (1 - u) ** 3
          return [px, py, z0 + end * ((end > 0 ? 301 - 43 * v : 301) * Math.sin(t) + bend)]
        },
        32,
        24,
        end < 0,
      )
      a.surface(
        name + 'Sill',
        'body',
        (u, v) => {
          const t = u * 1.42
          return [
            882 - 182 * (1 - Math.cos(t)) - (47 + 34 * u) * v ** 2,
            mix(326 - u * (end > 0 ? 41 : 19), 212 + 64 * u ** 1.65, v),
            z0 + end * 301 * Math.sin(t),
          ]
        },
        32,
        8,
        end > 0,
      )
    }
  }
}
