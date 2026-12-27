import type { Vec3 } from 'everlight-engine/spatial'
import { fabric, type Material, type Tailor, tau } from './tailor'

const shell = fabric(0x1b2124, 6)
const rim = fabric(0x101517, 6)
const seal = fabric(0x080a0b, 7)
const glass = fabric(0x070b0d, 4)
const steel = fabric(0x454b48, 3)
const brass = fabric(0x7d582e, 3)
const canvas = fabric(0x24231d, 2)
const fold = fabric(0x191813, 2)
const piping = fabric(0x383529, 2)
const webbing = fabric(0x0c0d0d, 1)
const thread = fabric(0x383328, 2)
const sides = [-1, 1] as const
const curve = (x: number, k: number) => Math.sign(x) * Math.abs(x) ** k
const samples = <T>(n: number, f: (u: number) => T) => Array.from({ length: n + 1 }, (_, i) => f(i / n))

// A turned profile runs along X. Increasing axial stations also give the
// correct outward normal on the left cap and the inward lip of a recessed rim.
function lathe(
  t: Tailor,
  joint: string,
  textile: Material,
  y: number,
  z: number,
  profile: readonly (readonly [number, number])[],
  n = 24,
) {
  t.surface(
    textile,
    n,
    profile.length,
    (a, i) => {
      const [x, r] = profile[i]
      return [x, y - r * Math.sin(a), z - r * Math.cos(a)]
    },
    joint,
  )
}

function helmet(t: Tailor) {
  const y = 1.66,
    z = -0.027
  const crown = (x: number, a: number, bias: number): Vec3 => {
    const r = Math.max(0.000001, 1 - Math.abs(x / 0.148) ** 2.5) ** 0.4
    return [
      x,
      y - (0.169 * r + bias) * curve(Math.sin(a), 0.8),
      z - (0.18 * r + bias) * curve(Math.cos(a), 0.8),
    ]
  }
  // One opaque shell continues behind the visor, down to the gasket.
  const stations = samples(32, (u) => 0.148 * curve(Math.sin((u - 0.5) * Math.PI), 0.8))
  t.surface(shell, 48, stations.length, (a, i) => crown(stations[i], a, 0), 'head')
  for (const side of sides) {
    const tape = [
      [-0.008, 0.0005],
      [-0.006, 0.0018],
      [0.006, 0.0018],
      [0.008, 0.0005],
    ]
    t.surface(
      fabric(0x424846, 6),
      48,
      tape.length,
      (a, i) => crown(side * 0.068 + tape[i][0], a, tape[i][1]),
      'head',
    )
  }
  // Follow the curvature of the shell along the rear seal. This seam sits
  // above the scarf even when the rider leans down to reach the handlebars.
  t.cord(
    'head',
    seal,
    samples(42, (u) => {
      const x = (u - 0.5) * 0.295
      return crown(x, Math.PI - 0.32 - 0.35 * (2 * u - 1) ** 4, 0.0002)
    }),
    0.0026,
    6,
  )
  t.oval('head', seal, [0, 1.532, -0.027], [0.128, 0.032, 0.142], 0.67, 24)
  t.oval('head', rim, [0, 1.571, -0.093], [0.128, 0.066, 0.126], 0.88, 28)
  // The visor wraps from one hinge to the other. The superellipse in the
  // vertical plane rolls its edges into a separate black rubber surround.
  function lens(u: number, a: number, gasket: boolean): Vec3 {
    const arc = (u - 0.5) * 3.06
    const face = Math.cos(arc)
    const thickness = (gasket ? 0.016 : 0.023) * curve(Math.cos(a), 0.77)
    const span = 0.026 + 0.042 * face + (gasket ? 0.006 : 0)
    return [
      (0.137 + thickness) * Math.sin(arc),
      y + 0.012 - span * curve(Math.sin(a), 0.77),
      z - 0.002 - (0.181 + thickness) * face,
    ]
  }
  t.surface(seal, 20, 41, (a, i) => lens(i / 40, a, true), 'head')
  t.surface(glass, 24, 49, (a, i) => lens(i / 48, a, false), 'head')
  // Raised brow, chin vents and rubber lip below the windscreen.
  t.oval('head', seal, [0, 1.746, -0.131], [0.145, 0.018, 0.134], 0.83, 28)
  t.oval('head', shell, [0, 1.754, -0.127], [0.144, 0.018, 0.132], 0.84, 28)
  t.cord(
    'head',
    seal,
    samples(36, (u) => lens(u, 1.18, false)),
    0.0038,
    8,
  )
  for (const side of sides) {
    const drum = (m: Material, profile: [number, number][]) => {
      const points = profile.map(([x, r]): [number, number] => [x * side, r])
      lathe(t, 'head', m, 1.672, -0.033, side < 0 ? points.reverse() : points)
    }
    drum(seal, [
      [0.133, 0.04],
      [0.151, 0.044],
      [0.157, 0.041],
      [0.161, 0.036],
      [0.161, 0.001],
    ])
    drum(brass, [
      [0.158, 0.034],
      [0.162, 0.034],
      [0.163, 0.032],
      [0.163, 0.028],
      [0.161, 0.026],
    ])
    drum(rim, [
      [0.16, 0.027],
      [0.163, 0.026],
      [0.165, 0.022],
      [0.165, 0.001],
    ])
    drum(steel, [
      [0.163, 0.006],
      [0.166, 0.006],
      [0.166, 0.0001],
    ])
    for (let j = 0; j < 3; j++) {
      const x = side * (0.035 + j * 0.014)
      t.oval('head', seal, [x, 1.571, -0.214 + j * 0.005], [0.004, 0.013, 0.006], 0.6, 8)
    }
  }
}

// A padded webbing strap follows a polyline over the coat or the pack.
// Its wide axis lies across the shoulders. The stitched edge follows the
// tangent of the strap, including the bend over the top of the bedroll.
function strap(t: Tailor, path: Vec3[], width: number, thickness: number) {
  const rows = path.map(([x, y, z], i) => {
    const a = path[Math.max(0, i - 1)],
      b = path[Math.min(i + 1, path.length - 1)]
    const dy = b[1] - a[1],
      dz = b[2] - a[2]
    const r = Math.hypot(dy, dz)
    return (across: number, lift: number): Vec3 => [
      x + across * width,
      y + (lift * dz) / r,
      z - (lift * dy) / r,
    ]
  })
  t.surface(
    webbing,
    12,
    rows.length,
    (a, i) => rows[i](curve(Math.sin(a), 0.47), thickness * curve(Math.cos(a), 0.47)),
    'chest',
  )
  for (const side of sides) {
    t.cord(
      'chest',
      thread,
      rows.map((at) => at(0.78 * side, thickness * 0.95)),
      0.00094,
      5,
    )
  }
}

function buckle(t: Tailor, x: number, y: number, z: number, front = false) {
  const w = front ? 0.022 : 0.018
  const metal = front ? steel : brass
  for (const s of sides) {
    t.oval('chest', metal, [x + w * s, y, z], [0.0026, 0.017, 0.0032], 0.5, 8)
    t.oval('chest', metal, [x, y + 0.014 * s, z], [w, 0.0028, 0.0032], 0.54, 8)
  }
  t.oval('chest', metal, [x, y, z], [w, 0.0023, 0.0033], 0.48, 8)
}

function roll(t: Tailor) {
  const y = 1.397,
    z = 0.245
  const end = [
    [0.01, 0.066],
    [0.077, 0.065],
    [0.09, 0.062],
    [0.111, 0.066],
    [0.175, 0.066],
    [0.197, 0.065],
    [0.211, 0.062],
    [0.219, 0.056],
    [0.221, 0.051],
    [0.22, 0.0001],
  ] as const
  lathe(
    t,
    'chest',
    canvas,
    y,
    z,
    [...end.map(([x, r]): [number, number] => [-x, r]).reverse(), ...end],
    28,
  )
  for (const side of sides) {
    const lip = side * 0.22
    t.cord(
      'chest',
      fold,
      samples(52, (u) => {
        const a = u * tau * 2.4
        const r = 0.003 + 0.049 * u
        return [lip, y + r * Math.sin(a), z + r * Math.cos(a)]
      }),
      0.0026,
      6,
    )
    t.cord(
      'chest',
      piping,
      samples(24, (u) => [lip, y + 0.052 * Math.sin(u * tau), z + 0.052 * Math.cos(u * tau)]),
      0.0019,
      6,
    )
    const s = side * 0.09
    lathe(t, 'chest', webbing, y, z, [
      [s - 0.014, 0.062],
      [s - 0.013, 0.067],
      [s + 0.013, 0.067],
      [s + 0.014, 0.062],
    ])
  }
}

function pack(t: Tailor) {
  const bag = 'chest'
  t.loft(
    bag,
    canvas,
    [
      [0.978, 0.0001, 0.0001, 0.179],
      [0.979, 0.083, 0.055, 0.179],
      [0.986, 0.127, 0.078, 0.179],
      [1.004, 0.15, 0.099, 0.179],
      [1.038, 0.163, 0.11, 0.18],
      [1.115, 0.17, 0.116, 0.18],
      [1.237, 0.166, 0.114, 0.178],
      [1.305, 0.17, 0.115, 0.176],
      [1.381, 0.161, 0.108, 0.172],
      [1.405, 0.145, 0.091, 0.169],
      [1.412, 0.0001, 0.0001, 0.169],
    ],
    0,
    0.43,
    32,
  )
  t.oval(bag, fold, [0, 1.328, 0.219], [0.175, 0.065, 0.09], 0.44, 24)
  t.oval(bag, canvas, [0, 1.342, 0.217], [0.176, 0.064, 0.095], 0.43, 24)
  t.oval(bag, fold, [0, 1.132, 0.282], [0.138, 0.099, 0.041], 0.42, 24)
  t.oval(bag, canvas, [0, 1.131, 0.293], [0.133, 0.093, 0.04], 0.4, 28)
  t.oval(bag, fold, [0, 1.205, 0.302], [0.136, 0.026, 0.036], 0.41, 20)
  // The orange ID rectangle and small brass fittings are the original accents.
  t.oval(bag, webbing, [0, 1.151, 0.334], [0.055, 0.019, 0.003], 0.36, 16)
  t.oval(bag, fabric(0x884c18, 2), [0, 1.151, 0.337], [0.046, 0.012, 0.0018], 0.4, 12)
  for (const side of sides) {
    const x = side * 0.09
    t.oval(bag, brass, [side * 0.049, 1.151, 0.338], [0.0022, 0.0022, 0.0015], 0.62, 8)
    const binding: Vec3[] = [
      [x, 1.39, 0.312],
      [x, 1.375, 0.313],
      [x, 1.357, 0.315],
      [x, 1.298, 0.314],
      [x, 1.285, 0.31],
      [x, 1.259, 0.309],
      [x, 1.241, 0.323],
      [x, 1.221, 0.337],
      [x, 1.192, 0.343],
      [x, 1.17, 0.337],
      [x, 1.1, 0.337],
      [x, 1.063, 0.332],
      [x, 1.044, 0.321],
      [x, 1.025, 0.294],
      [x, 1.004, 0.278],
      [x, 0.991, 0.259],
      [x, 0.981, 0.234],
      [x, 0.975, 0.195],
      [x, 0.976, 0.161],
      [x, 0.988, 0.142],
    ]
    strap(t, binding, 0.013, 0.004)
    buckle(t, x, 1.26, 0.316)
    // Side gusset, vertical welt and the seam running along the pocket lid.
    t.oval(bag, fold, [side * 0.162, 1.152, 0.187], [0.015, 0.121, 0.071], 0.49, 16)
    t.cord(
      bag,
      piping,
      [
        [side * 0.149, 1.018, 0.251],
        [side * 0.157, 1.06, 0.257],
        [side * 0.162, 1.133, 0.258],
        [side * 0.16, 1.24, 0.256],
        [side * 0.153, 1.304, 0.251],
      ],
      0.003,
      6,
    )
    const harness: Vec3[] = [
      [side * 0.148, 1.061, -0.048],
      [side * 0.125, 1.127, -0.102],
      [side * 0.112, 1.163, -0.123],
      [side * 0.107, 1.223, -0.14],
      [side * 0.11, 1.286, -0.15],
      [side * 0.113, 1.33, -0.151],
      [side * 0.123, 1.381, -0.147],
      [side * 0.134, 1.431, -0.12],
      [side * 0.141, 1.468, -0.08],
      [side * 0.138, 1.482, -0.041],
      [side * 0.135, 1.484, 0.016],
      [side * 0.128, 1.462, 0.07],
      [side * 0.12, 1.42, 0.103],
      [side * 0.11, 1.365, 0.145],
    ]
    strap(t, harness, 0.019, 0.007)
    buckle(t, side * 0.11, 1.282, -0.159, true)
  }
  for (let i = -6; i <= 6; i++) {
    const x = i * 0.012
    t.cord(
      bag,
      thread,
      [
        [x - 0.003, 1.189, 0.338],
        [x + 0.003, 1.189, 0.338],
      ],
      0.001,
      5,
    )
  }
  roll(t)
}

/** Bind the complete helmet and the canvas pack once, independent of locomotion. */
export function equipment(t: Tailor) {
  helmet(t)
  pack(t)
}
