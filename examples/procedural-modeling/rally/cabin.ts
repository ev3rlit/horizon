import { Vector3 } from 'three'
import { tubeMesh } from '../../../packages/rendering/src/host'
import { type Car, type V, mm, mix, pi, path } from './parts'
import { outerRib, hood, rearShoulder } from './fender'
import { deck } from './nose'
type Panel = (u: number, v: number) => V
// Reuse the engine sweep and its transported end frames. Replace the two
// flat disks with shallow elliptical returns, joined exactly on the rim.
// A separate disk chart keeps the pole and every UV triangle nondegenerate.
function finishedTube(
  group: ReturnType<Car['group']>,
  tag: string,
  role: string,
  path: V[],
  radius: number,
  segments = 12,
) {
  group.add(tag, role, () => {
    const points = path.map(mm)
    const tube = tubeMesh(tag, { points, radius: radius / 1000, segments })
    const side = points.length * (segments + 1)
    const faces = (points.length - 1) * segments * 6
    if (
      tube.positions.length !== 3 * (side + 2 * segments) ||
      tube.indices.length !== faces + 6 * (segments - 2)
    )
      throw Error('Unexpected sweep layout: ' + tag)
    const p = Array.from(tube.positions.subarray(0, side * 3))
    const n = Array.from(tube.normals.subarray(0, side * 3))
    const uv = Array.from(tube.uvs!.subarray(0, side * 2))
    const indices = Array.from(tube.indices.subarray(0, faces))
    const depth = role === 'body' ? 0.52 : 0.4
    for (const end of [0, 1]) {
      const origin = new Vector3(...points[end * (points.length - 1)])
      const base = side + end * segments
      const axis = new Vector3().fromArray(tube.normals, 3 * base)
      const triangle = (a: number, b: number, c: number) =>
        end ? indices.push(a, b, c) : indices.push(a, c, b)
      const steps = 6
      for (let j = 0; j < steps; j++) {
        const angle = (pi * j) / (2 * steps)
        const h = Math.sin(angle),
          r = Math.cos(angle)
        const row = p.length / 3
        for (let i = 0; i < segments; i++) {
          const k = base + i
          const radial = new Vector3().fromArray(tube.positions, 3 * k).sub(origin)
          const position = origin
            .clone()
            .addScaledVector(radial, r)
            .addScaledVector(axis, (h * depth * radius) / 1000)
          const normal = radial
            .normalize()
            .multiplyScalar(r * depth)
            .addScaledVector(axis, h)
            .normalize()
          p.push(...position.toArray())
          n.push(...normal.toArray())
          uv.push(mix(0.5, tube.uvs![2 * k], r), mix(0.5, tube.uvs![2 * k + 1], r))
          const a = row + i,
            b = row + ((i + 1) % segments)
          if (j) {
            triangle(a - segments, b - segments, b)
            triangle(a - segments, b, a)
          }
          if (j === steps - 1) triangle(a, b, row + segments)
        }
      }
      p.push(...origin.addScaledVector(axis, (depth * radius) / 1000).toArray())
      n.push(...axis.toArray())
      uv.push(0.5, 0.5)
    }
    return {
      id: tag,
      positions: new Float32Array(p),
      normals: new Float32Array(n),
      uvs: new Float32Array(uv),
      indices: new Uint32Array(indices),
    }
  })
}
export function cabin(car: Car) {
  const roof = car.group('Top')
  // A compound crown. The longest section sits above the occupants; the drip
  // rails have less camber than the middle of the roof at both windshields.
  const shell: Panel = (u, v) => {
    const a = u * 2 - 1,
      b = v * 2 - 1
    const z = mix(-1120 + 35 * a * a, 325 - 13 * a * a, v)
    const fore = z > -180
    const t = (z + 180) / (fore ? 505 : 940)
    const center =
      1390 - (fore ? 32 * t ** 2 + 10 * t ** 4 + 21 * t ** 8 : 62 * t ** 2 + 6 * t ** 4 + 26 * t ** 8)
    const edge = 1311 - (fore ? 10 : 36) * t ** 4
    const drop = (0.225 * a ** 2 + 0.35 * a ** 4 + 0.425 * a ** 16) * (center - edge)
    return [a * (640 - 17 * b * b - 12 * v ** 8), center - drop, z]
  }
  const windshield =
    (end: number): Panel =>
    (u, v) => {
      const a = 2 * u - 1
      const front = end > 0
      const [x, y, z] = shell(u, front ? 1 : 0)
      const bow = 4 * v * (1 - v)
      return [
        mix(769 * a, x, v) + a * bow * (front ? 7 * v : 15 * v - 7),
        mix(front ? 902 - 19 * a * a : 899 - 21 * a * a, y, v) +
          (front ? 50 * (v - 0.405) : 4 + 30 * v) * bow,
        mix(front ? 810 - 21 * a * a : -1750 + 20 * a * a, z, v) + end * 9 * bow * (1 - a * a),
      ]
    }
  const quarterLight =
    (side: number): Panel =>
    (u, v) => [
      side * mix(770, 643, v),
      mix(851 + 14 * u, 1295 - 38 * (1 - u) ** 3, v),
      mix(mix(-1306, -1000, v), -534, u),
    ]
  const backlight: Panel = (u, v) => {
    const [x, y, z] = windshield(-1)(u, 0)
    const q = u * 2 - 1
    const [dx, dy, dz] = deck(q, 0)
    const p: V = [mix(x, dx, v), mix(y, dy, v) + 12 * v * (1 - v), mix(z, dz, v)]
    // Evaluate the deck across both adjacent sample rows for a shared tangent.
    if (v <= 0.62) return p
    const t = Math.min(1, (v - 0.62) / 0.33)
    const blend = t * t * (3 - 2 * t)
    const [rx, ry, rz] = deck(q, v - 1)
    return [mix(p[0], rx, blend), mix(p[1], ry, blend), mix(p[2], rz, blend)]
  }
  roof.surface('Roof', 'ivory', shell, 48, 52)
  roof.surface(
    'Headliner',
    'leather',
    (u, v) => {
      const [x, y, z] = shell(u, v)
      return [x, y - 8, z]
    },
    40,
    36,
    true,
  )
  // A shallow boxed crossmember ties both painted sill ends together below the foot wells.
  roof.box('Crossmember', 'body', [0, 207, -790], [1490, 94, 56], 8)
  const seal = (tag: string, fn: Panel, role: string, group = roof, r = 12, flip = false) => {
    const columns = group === roof ? 48 : 40
    group.surface(tag, role, fn, columns, 24, flip)
    // Extrude a U section along the two rails. Its web is 3 mm beyond the glass edge.
    if (car.kit)
      for (const e of [0, 1]) {
        const profile = [
          [6, -3.4],
          [-3, -3.4],
          [-3, 3.4],
          [6, 3.4],
          [6, 2],
          [-1, 2],
          [-1, -2],
          [6, -2],
        ]
        group.surface(
          tag + 'Rebate' + e,
          'rubber',
          (u, v) => {
            const p = new Vector3(...fn(u, e)),
              q = new Vector3(...fn(u, e ? 0.99 : 0.01)).sub(p).normalize()
            const tangent = new Vector3(...fn(u + 0.001, e))
              .sub(new Vector3(...fn(u - 0.001, e)))
              .normalize()
            const n = tangent.cross(q).normalize()
            const [inset, h] =
              profile[Math.max(0, Math.min(profile.length - 1, Math.round(v * (profile.length - 1))))]
            return p.addScaledVector(q, inset).addScaledVector(n, h).toArray()
          },
          columns,
          profile.length - 1,
          flip,
        )
      }
    for (const e of [0, 1]) {
      finishedTube(
        group,
        tag + 'Foot' + e,
        'ink',
        Array.from({ length: columns + 1 }, (_, i) => {
          const u = i / columns,
            p = new Vector3(...fn(u, e))
          return car.kit
            ? p
                .addScaledVector(new Vector3(...fn(u, e ? 0.99 : 0.01)).sub(p).normalize(), 3 - r)
                .toArray()
            : p.toArray()
        }),
        r,
      )
      finishedTube(
        group,
        tag + 'Jamb' + e,
        'ink',
        Array.from({ length: 25 }, (_, i) => fn(e, i / 24)),
        r,
      )
    }
  }
  for (const end of [-1, 1]) {
    const h = end > 0 ? 'Screen' : 'RearGlass'
    const screen = windshield(end)
    seal(h, screen, 'glass', roof, 12, end > 0)
    // Pressed returns tucked behind each gasket close the joints between the
    // curved glass, its two tubular posts and the painted header and scuttle.
    for (const edge of [0, 1]) {
      roof.surface(
        h + (edge ? 'Header' : 'Flange'),
        'body',
        (u, v) => {
          const [x, y, z] = screen(u, mix(edge, edge ? 0.955 : 0.035, v))
          return [x, y - 4 * v, z - end * 6 * v]
        },
        48,
        4,
        edge === (end > 0 ? 0 : 1),
      )
    }
    if (end > 0)
      roof.surface(
        'Scuttle',
        'body',
        (u, v) => {
          const [x, y, z] = screen(u, 0)
          const cowl = 851 - 47 * (x / 756) ** 2
          return [mix(x, x * 1.05, v), mix(y, hood(cowl) + 4, v) + 6 * v * (1 - v), mix(z, cowl, v)]
        },
        48,
        8,
      )
    if (end < 0) roof.surface('BacklightReturn', 'body', backlight, 48, 24, true)
    roof.tube(
      h + 'Moulding',
      'chrome',
      Array.from({ length: 49 }, (_, i) => {
        const [x, y, z] = screen(i / 48, 0)
        return [x, y + 8, z + 8 * end]
      }),
      3,
    )
    for (const side of [-1, 1]) {
      const e = side < 0 ? 0 : 1
      finishedTube(
        roof,
        h + 'Pillar' + side,
        'body',
        Array.from({ length: 25 }, (_, i) => screen(e, i / 24)),
        end > 0 ? 26 : 29,
        16,
      )
      if (end < 0) {
        // Curve the C-post through the quarter light and into the glass jamb.
        const quarter = quarterLight(side)
        const sail: Panel = (u, v) => {
          const [x, y, z] = quarter(0, v)
          const [bx, by, bz] = screen(e, v)
          const center = side * (630 + 151 * (1 - v) + 47 * (1 - v) ** 8)
          const arch = 4 * u * (1 - u)
          return [
            mix(x, bx, u) + arch * (center - (x + bx) / 2),
            mix(y, by, u) + arch * (mix(857, 1286, v) - (y + by) / 2),
            mix(z, bz, u) + arch * 38 * (1 - v),
          ]
        }
        // 24 steps on the wing followed by 28 on the deck shoulder. The
        // changing width below the pillar turns the pressing under the waist.
        const fold: Panel = (u, v) => {
          // Both rails leave the back corner tangentially. At the very tip
          // use the interior secants (no extrapolation past that cusp).
          u = Math.min(u, 1)
          v = Math.min(v, 1)
          const [x, y, z] = sail(u, 0)
          const i = 52 * u
          const [bx, by, bz] =
            i <= 24 ? [656, hood(-1306 - 12 * i), -1306 - 12 * i] : rearShoulder((i - 24) / 28)
          const [gx, gy, gz] = screen(e, 0)
          const [dx, dy, dz] = deck(side, 0)
          const [rx, ry, rz] = backlight(e, v)
          const roll = 4 * u * (1 - u) * v * (1 - v)
          return [
            mix(x, side * bx, v) +
              u * (rx - mix(gx, dx, v)) +
              side * roll * 358 * (1 - v) * (1 - 0.58 * u ** 3),
            mix(y, by, v) + u * (ry - mix(gy, dy, v)) - roll * 65 * (1 - v) ** 2,
            mix(z, bz, v) + u * (rz - mix(gz, dz, v)),
          ]
        }
        // The two halves of one pressing use the same neighbour samples
        // across the bend rather than extrapolating each face separately.
        const pressing: Panel = (u, v) => (v < 0 ? fold(u, -v) : sail(u, v))
        roof.surface('Sail' + side, 'body', pressing, 52, 24, side > 0)
        roof.surface('SailReturn' + side, 'body', (u, v) => pressing(u, -v), 52, 24, side < 0)
        roof.surface(
          'SailHeader' + side,
          'body',
          (u, v) => {
            const [x, y, z] = sail(u, 1)
            const [rx, ry] = shell(e, (z + 1085) / 1397)
            return [mix(x, rx - 3 * side, v), mix(y, ry + 2, v), z]
          },
          52,
          4,
          side > 0,
        )
      }
    }
  }
  for (const s of [-1, 1]) {
    const id = s === 1 ? 'Right' : 'Left',
      fixed = car.group(id + 'Body'),
      d = car.group(id + 'Door', 'door' + s)
    const flank: Panel = (u, v) => {
      const z = mix(-826, 826, u)
      const [x, y, position] = outerRib(v, z)
      return [s * x, y, position]
    }
    const skin =
      (a: number, b: number): Panel =>
      (u, v) =>
        flank((mix(a, b, u) + 826) / 1652, v)
    const a = -478,
      b = 659
    fixed.surface('RearQuarter', 'body', skin(-826, a - 3.5), 26, 16, s < 0)
    fixed.surface('FrontQuarter', 'body', skin(b + 3.5, 826), 18, 16, s < 0)
    const base = skin(a, b)
    const door: Panel = (u, v) => base(u, 0.005 + 0.995 * v)
    d.surface('Skin', 'body', door, 52, 36, s < 0)
    // The roundel is a printed patch, following the crown of the pressed steel.
    d.surface(
      'Number',
      'number',
      (u, v) => {
        const a = u * 2 - 1,
          b = v * 2 - 1
        const [x, y, z] = door(
          0.49 - s * a * Math.sqrt(1 - b * b * 0.5) * 0.17,
          0.32 - b * Math.sqrt(1 - a * a * 0.5) * 0.253,
        )
        return [x + s * 1.15, y, z]
      },
      36,
      28,
    )
    // The sheet evaluator also samples one step beyond each end for normals.
    const lower = (z: number, u: number): V => {
      const [x, y, p] = outerRib(0, z)
      return [
        s * (mix(x, 730, u * Math.sqrt(Math.abs(u))) + 40 * u * (1 - u) ** 6),
        mix(160, y, Math.abs(1 - u) ** 2.6),
        p,
      ]
    }
    fixed.surface('Rocker', 'body', (u, v) => lower(1652 * u - 826, v), 64, 24, s > 0)
    // A folded steel return closes the rocker against the floor at the pinch weld.
    fixed.surface(
      'PinchWeld',
      'body',
      (u, v) => [s * (730 - 41 * v), 160 + 5 * v, 1652 * u - 826],
      32,
      3,
      s > 0,
    )
    // Flanged end plates close the pressed sill inside the wheel housings.
    for (const end of [-1, 1]) {
      fixed.surface(
        'SillEnd' + end,
        'body',
        (u, v) => {
          const [x, y, z] = lower(end * 826, v)
          return [mix(x, s * 715, u), y, z - end * 3 * u]
        },
        8,
        24,
        end * s < 0,
      )
    }
    fixed.tube(
      'Sill',
      'chrome',
      Array.from({ length: 33 }, (_, i) => lower(mix(-817, 817, i / 32), 0.73)),
      5,
    )
    fixed.box('Threshold', 'body', [s * 793, 298, 86], [86, 56, 1166], 12)
    d.box('Backing', 'leather', [s * 757, 556, 90], [32, 444, 1115], 15)
    d.box('Inset', 'saddle', [s * 745, 580, 113], [18, 291, 1012], 9)
    d.box('Arm', 'leather', [s * 709, 541, 65], [80, 55, 402], 22)
    d.tube(
      'Pull',
      'chrome',
      [
        [s * 731, 550, 168],
        [s * 683, 550, 168],
        [s * 684, 686, 290],
        [s * 725, 686, 290],
      ],
      11,
    )
    d.box('Latch', 'steel', [s * 790, 587, -463], [71, 69, 19], 6)
    for (const j of [0, 1]) {
      const z = j ? b : a
      fixed.tube(
        'Seal' + j,
        'ink',
        Array.from({ length: 29 }, (_, i) => skin(z + (j ? 1.75 : -1.75), z)(0, i / 28)),
        2.5,
      )
      fixed.box('Jamb' + j, 'body', [s * 779, 525, z + (j ? 17 : -17)], [45, 429, 25], 11)
      d.box('Return' + j, 'body', [s * 799, 513, z + (j ? -13 : 10)], [43, 351, 14], 7)
      const h = j ? 638 : 411
      d.box('HingeLeaf' + j, 'steel', [s * 793, h, 630], [45, 122, 12], 5)
      d.box('HingeRib' + j, 'steel', [s * 801, h, 616], [39, 50, 19], 4)
      d.lathe(
        'HingeBarrel' + j,
        'chrome',
        [s * 793, h, 605],
        [
          [0.1, -30],
          [8, -30],
          [11, -25],
          [11, -16],
          [10, -15],
          [10, 15],
          [11, 16],
          [11, 25],
          [8, 30],
          [0.1, 30],
        ],
        [0, 0, 0],
        16,
      )
      d.lathe(
        'HingeKnuckle' + j,
        'brass',
        [s * 793, h, 605],
        [
          [9, -12],
          [12, -12],
          [12, 12],
          [9, 12],
        ],
        [0, 0, 0],
        16,
      )
      for (const sign of [-1, 1]) {
        const y = h + sign * 42
        d.lathe(
          'HingeRing' + j + sign,
          'chrome',
          [s * 806, y, 621],
          [
            [6, -3],
            [10, -3],
            [10, 3],
            [6, 3],
          ],
          [Math.PI / 2, 0, 0],
          16,
        )
        d.lathe(
          'HingeBolt' + j + sign,
          'brass',
          [s * 806, y, 614],
          [
            [0.1, -5],
            [7, -5],
            [7, 5],
            [0.1, 5],
          ],
          [Math.PI / 2, 0, 0],
          6,
        )
      }

      const p: V = [s * 825, j ? 540 : 411, 718]
      d.lathe(
        'Pin' + j,
        'brass',
        p,
        [
          [0.1, -34],
          [11, -34],
          [11, 34],
          [0.1, 34],
        ],
        [0, 0, 0],
        16,
      )
      fixed.box('Hinge' + j, 'steel', [s * 816, p[1], 742], [41, 37, 56], 5)
    }
    d.tube(
      'LowerGap',
      'ink',
      [
        [s * 846, 327, a],
        [s * 846, 327, b],
      ],
      3,
    )
    d.box('HandleBase', 'dark', [s * 846, 708, -338], [21, 38, 177], 10)
    d.box('Handle', 'chrome', [s * 863, 708, -336], [27, 20, 176], 9)
    d.ball('Lock', 'chrome', [s * 853, 650, -386], [9, 13, 13])
    const pane: Panel = (u, v) => {
      const z = mix(-473, mix(659, 250, v), u)
      return [
        s * (mix(772, 642, v) + 14 * Math.sin(v * pi) + 9 * Math.sin(pi * u)),
        mix(875 + 4 * u, 1293 - 20 * u ** 4, v),
        z,
      ]
    }
    const quarter = quarterLight(s)
    // Fold the header under the rain gutter. Its lower edge is covered by the moving seals.
    const edge = (z: number) => shell(s < 0 ? 0 : 1, (z + 1085) / 1397)
    for (const [label, window] of [
      ['Side', pane],
      ['Rear', quarter],
    ] as const) {
      fixed.surface(
        label + 'Header',
        'body',
        (u, v) => {
          // Wrap the side header around the leading corner to the A-post.
          const t = label === 'Side' ? (u * 44) / 40 : u
          const [x, y, z] = window(Math.min(1, t), 1)
          const r = Math.max(0, 10 * (t - 1))
          const [ax, ay, az] = shell(s < 0 ? 0 : 1, 1)
          const at = mix(z, az, r)
          const [rx, ry] = edge(at)
          return [mix(mix(x - s * 8, ax - s * 3, r), rx, v), mix(mix(y + 7, ay - 3, r), ry, v), at]
        },
        label === 'Side' ? 44 : 40,
        6,
        s < 0,
      )
    }
    fixed.surface(
      'PostWeb',
      'body',
      (u, v) => {
        const a = quarter(1, v),
          b = pane(0, v)
        return [mix(a[0], b[0] - s * 9, u), mix(a[1], b[1], u), mix(a[2], b[2] - 21, u)]
      },
      10,
      24,
      s < 0,
    )
    const screen = windshield(1)
    fixed.surface(
      'FrontWeb',
      'body',
      (u, v) => {
        const [x, y, z] = pane(1, v)
        const [rx, ry, rz] = screen(s < 0 ? 0 : 1, v)
        return [mix(x - s * 10, rx, u), mix(y, ry, u), mix(z + 12, rz, u)]
      },
      12,
      24,
      s < 0,
    )
    d.surface(
      'WaistReturn',
      'body',
      (u, v) => {
        const [x, y, z] = pane(u, 0)
        const p = door((z - a) / (b - a), 1)
        return [mix(p[0], x, v), mix(p[1], y, v), z]
      },
      42,
      7,
      s > 0,
    )
    fixed.surface(
      'QuarterReturn',
      'body',
      (u, v) => {
        const [x, y, z] = quarter(u, 0)
        return [mix(s * 656, x, v), mix(hood(z), y, v), z]
      },
      40,
      24,
      s > 0,
    )
    seal('Window', pane, 'glass', d, 14, s < 0)
    seal('Quarter', quarter, 'glass', fixed, 15, s < 0)
    finishedTube(
      fixed,
      'Pillar',
      'body',
      Array.from({ length: 33 }, (_, i): V => {
        const t = i / 32
        return [
          s * (mix(777, 628, t) + (96 + 55 * t ** 3) * t * t * t * (1 - t)),
          mix(868, 1298, t),
          -516,
        ]
      }),
      21,
    )
    fixed.tube(
      'Gutter',
      'chrome',
      Array.from({ length: 53 }, (_, i) => shell(s < 0 ? 0 : 1, i / 52)),
      9,
      12,
    )
    fixed.tube(
      'RoofRail',
      'ivory',
      Array.from({ length: 53 }, (_, i) => {
        const [x, y, z] = shell(s < 0 ? 0 : 1, i / 52)
        return [x, y - 6, z]
      }),
      7,
      12,
    )
    for (const [g, f] of [
      [d, pane],
      [fixed, quarter],
    ] as const) {
      finishedTube(
        g,
        'Waistline',
        'chrome',
        Array.from({ length: 41 }, (_, i) => {
          const [x, y, z] = f(i / 40, 0)
          return [x + s * 12, y - 6, z]
        }),
        5,
      )
      finishedTube(
        g,
        'WindowTop',
        'chrome',
        Array.from({ length: 41 }, (_, i) => {
          const [x, y, z] = f(i / 40, 1)
          return [x + s * 14, y + 3, z]
        }),
        4,
      )
    }
    const mirror = car.group(id + 'Mirror', 'mirror' + s)
    mirror.tube(
      'Stem',
      'chrome',
      path(
        [
          [s * 796, 816, 533],
          [s * 836, 834, 534],
          [s * 893, 897, 539],
          [s * 954, 906, 545],
        ],
        16,
      ),
      13,
    )
    mirror.box('Shell', 'chrome', [s * 968, 911, 539], [152, 96, 77], 35, [0, s * 0.18, 0])
    mirror.box('Rubber', 'ink', [s * 969, 911, 502], [139, 85, 16], 8, [0, s * 0.18, 0])
    mirror.box('Mirror', 'chrome', [s * 969, 911, 494], [125, 75, 7], 3, [0, s * 0.18, 0])
    roof.tube(
      'Wiper' + s,
      'ink',
      path(
        [
          [s * 502, 917, 751],
          [s * 348, 945, 762],
          [s * 167, 944, 761],
        ],
        18,
      ),
      6,
    )
    roof.box('Blade' + s, 'dark', [s * 320, 947, 756], [480, 12, 12], 5, [0, s * 0.06, -s * 0.048])
  }
  roof.box('Cowl', 'body', [0, 863, 758], [1422, 72, 128], 30)
  roof.box('Shelf', 'leather', [0, 805, -1244], [1450, 41, 645], 20)
}
