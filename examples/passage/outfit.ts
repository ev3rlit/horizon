import { skin } from '@everlight/skinning'
import { transform } from 'everlight-engine/spatial'
import type { sampleTraveller } from './traveller'
import { fabric, stitch, tailor, type Tailor, type Joint, type Section } from './tailor'
import { equipment } from './equipment'
import { bind, links, span, scarf, drape, type Fitting } from './drape'
import { names, sides, rest } from './traveller'
import type { Vec3 } from 'everlight-engine/spatial'

const oilskin = fabric(0x111619)
const seam = fabric(0x090d0f)
const welt = fabric(0x242b2d)
const leather = fabric(0x0d0f10, 1)
const tread = fabric(0x070707, 7)
const brass = fabric(0x7d582e, 3)
const patch = fabric(0x212925, 1)
const piping = fabric(0x70776b, 2)
const wool = fabric(0xbf5213, 5)
const rib = fabric(0x9b390c, 5)
const thread = fabric(0xd76019, 5)
const jacket = (p: Vec3) => stitch('pelvis', 'chest', p[1], 0.96, 1.21)
const signPow = (x: number, p: number) => Math.sign(x) * Math.abs(x) ** p

function overcoat(t: Tailor) {
  // A fitted yoke and a loose waist. The zipper and pleats follow the same
  // weighting as the panels, so leaning forward does not peel off the seams.
  const body: Section[] = [
    [0.879, 0.11, 0.085],
    [0.898, 0.193, 0.134],
    [0.938, 0.205, 0.15],
    [0.97, 0.198, 0.151],
    [1.012, 0.181, 0.139],
    [1.033, 0.189, 0.146],
    [1.043, 0.175, 0.131],
    [1.073, 0.171, 0.129],
    [1.089, 0.182, 0.137],
    [1.108, 0.17, 0.126],
    [1.129, 0.178, 0.134],
    [1.16, 0.179, 0.14],
    [1.207, 0.187, 0.15],
    [1.26, 0.198, 0.161],
    [1.33, 0.215, 0.165],
    [1.38, 0.216, 0.159],
    [1.417, 0.217, 0.138],
    [1.444, 0.192, 0.116],
    [1.472, 0.15, 0.094],
    [1.49, 0.108, 0.082],
  ]
  t.loft(jacket, oilskin, body, 0, 0.81, 44, ([x, y, z], a) => {
    const d = 0.003 * Math.sin(12 * a + y * 5) + 0.0024 * Math.sin(18 * a - 13 * y)
    return [
      x + d * Math.sin(a),
      y + (0.003 + 0.009 * Number(y < 1.16)) * Math.sin(a * 3 + y * 21),
      z - d * Math.cos(a),
    ]
  })
  for (const s of sides) {
    t.cord(
      jacket,
      seam,
      body.slice(1).map(([y, , d]) => [s * 0.011, y, -d - 0.001]),
      0.0035,
    )
    t.cord(
      jacket,
      welt,
      body.slice(1).map(([y, , d]) => [s * 0.016, y, -d - 0.001]),
      0.0016,
      6,
    )
  }
  t.oval('chest', brass, [0, 1.392, -0.159], [0.0075, 0.016, 0.006], 0.52)
  t.loft(
    'pelvis',
    leather,
    [
      [0.97, 0.194, 0.149],
      [0.974, 0.202, 0.154],
      [1.009, 0.192, 0.15],
      [1.015, 0.18, 0.146],
    ],
    0,
    0.77,
    36,
  )
  t.oval('pelvis', brass, [0, 0.994, -0.157], [0.034, 0.022, 0.005], 0.34)
  t.oval('pelvis', leather, [0, 0.994, -0.162], [0.025, 0.013, 0.002], 0.34)
  // Split vents. Each front panel follows its own thigh while a separate
  // trailing edge clears the saddle, leaving an uninterrupted rear silhouette.
  for (const s of sides) {
    const k = names(s)
    // Each side is an open sheet from placket to rear vent, not a tube
    // wrapped around a leg. The return path closes the thin fabric edge.
    const width = 36
    const panel = (v: number, j: number, trim: number): Vec3 => {
      const inner = j > width
      const k = inner ? 2 * width + 1 - j : j
      const a = ((s === 1 ? k : width - k) / width) * Math.PI
      const flare = (1 - v) ** 1.35
      const w = 0.193 + 0.076 * flare
      const d = 0.15 + 0.047 * flare
      const crease =
        (0.012 * Math.sin(a * 8 + v * 1.4 + s * 0.8) + 0.006 * Math.sin(a * 13 - v * 2)) * (1 - v)
      const depth = crease + (inner ? -0.006 : 0) + trim
      const x = (w + depth) * signPow(Math.sin(a), 0.86) - 0.009 * flare
      const z = -(d + depth) * signPow(Math.cos(a), 0.76) + 0.018 * flare
      return [s * x, 0.593 + 0.386 * v + flare * (0.04 * Math.cos(a) + 0.009 * Math.cos(5 * a + s)), z]
    }
    const vent = (p: Vec3): Joint => {
      const a = Math.min(1, Math.max(0, (0.975 - p[1]) / 0.112))
      const back = Math.max(0, Math.min(1, (p[2] + 0.109) / 0.233))
      if (a <= 0) return 'pelvis'
      if (a >= 1)
        return back <= 0 ? k.thigh : back >= 1 ? k.thigh + 'Tail' : [k.thigh, k.thigh + 'Tail', back]
      return ['pelvis', back > 0.5 ? k.thigh + 'Tail' : k.thigh, a]
    }
    const count = 2 * (width + 1)
    const sheet = (m: typeof seam, levels: number[], trim: number) => {
      t.surface(
        m,
        count,
        levels.length,
        (a, i) => panel(levels[i], Math.round((a * count) / (Math.PI * 2)), trim),
        vent,
      )
    }
    sheet(
      oilskin,
      Array.from({ length: 19 }, (_, i) => i / 18),
      0,
    )
    sheet(seam, [0, 0.012, 0.032], 0.002)
    sheet(welt, [0.032, 0.037], 0.0025)
    t.oval(k.thigh, seam, [s * 0.094, 0.857, -0.148], [0.072, 0.061, 0.019], 0.42, 16)
    t.oval(k.thigh, oilskin, [s * 0.094, 0.865, -0.156], [0.07, 0.059, 0.019], 0.47, 16)
    t.oval(k.thigh, welt, [s * 0.094, 0.903, -0.168], [0.071, 0.022, 0.012], 0.48, 16)
    t.oval(k.thigh, leather, [s * 0.094, 0.896, -0.179], [0.008, 0.008, 0.004], 0.86, 10)
  }
}

function boots(t: Tailor, s: number) {
  const k = names(s),
    x = s * 0.1
  const bend = ([, y]: Vec3) => stitch(k.shin, k.thigh, y, 0.46, 0.544)
  t.loft(
    bend,
    leather,
    [
      [0.11, 0.046, 0.046],
      [0.208, 0.06, 0.066],
      [0.259, 0.073, 0.074],
      [0.298, 0.079, 0.086, 0.011],
      [0.333, 0.081, 0.086, 0.01],
      [0.386, 0.072, 0.08],
      [0.425, 0.067, 0.072],
      [0.44, 0.073, 0.078],
      [0.458, 0.069, 0.07],
      [0.48, 0.074, 0.078],
      [0.495, 0.08, 0.083],
      [0.516, 0.08, 0.087],
      [0.546, 0.078, 0.084],
      [0.582, 0.087, 0.089],
      [0.65, 0.099, 0.103],
      [0.757, 0.108, 0.111],
      [0.891, 0.106, 0.115],
      [0.97, 0.08, 0.08],
    ],
    x,
    0.87,
    24,
    ([px, y, z], a) => [px, y + 0.008 * Math.sin(a * 2 + y * 18), z],
  )
  t.oval(bend, seam, [x, 0.5, -0.068], [0.075, 0.087, 0.034], 0.67, 20)
  t.oval(bend, patch, [x, 0.504, -0.086], [0.064, 0.074, 0.026], 0.61, 20)
  const boot = fabric(0x0c0b0a, 1)
  t.loft(
    k.shin,
    boot,
    [
      [0.078, 0.061, 0.058],
      [0.106, 0.07, 0.071],
      [0.129, 0.076, 0.082],
      [0.151, 0.068, 0.076],
      [0.17, 0.07, 0.079],
      [0.215, 0.073, 0.077],
      [0.247, 0.077, 0.08],
      [0.256, 0.08, 0.082],
      [0.265, 0.072, 0.08],
    ],
    x,
    0.79,
    22,
  )
  for (const y of [0.148, 0.218, 0.241]) {
    t.loft(
      k.shin,
      tread,
      [
        [y - 0.008, 0.072, 0.078],
        [y - 0.005, 0.079, 0.083],
        [y + 0.006, 0.079, 0.083],
        [y + 0.009, 0.072, 0.076],
      ],
      x,
      0.8,
      20,
    )
  }
  t.oval(k.shin, patch, [x, 0.188, -0.075], [0.048, 0.052, 0.012], 0.35, 16)
  t.oval(k.shin, welt, [x + s * 0.079, 0.217, 0], [0.008, 0.013, 0.025], 0.46)
  // Sole, heel block, toe cap and instep share the actual foot transform.
  t.loft(
    k.foot,
    tread,
    [
      [0, 0.003, 0.004, -0.059],
      [0, 0.066, 0.145, -0.059],
      [0.007, 0.076, 0.155, -0.059],
      [0.025, 0.078, 0.156, -0.059],
      [0.033, 0.075, 0.154, -0.059],
    ],
    x,
    0.55,
    28,
  )
  t.loft(
    k.foot,
    boot,
    [
      [0.026, 0.074, 0.155, -0.059],
      [0.044, 0.075, 0.153, -0.059],
      [0.068, 0.074, 0.145, -0.055],
      [0.082, 0.071, 0.128, -0.043],
      [0.1, 0.067, 0.096, -0.02],
      [0.13, 0.066, 0.074],
      [0.144, 0.056, 0.056],
    ],
    x,
    0.65,
    26,
  )
  t.loft(
    k.foot,
    welt,
    [
      [0.029, 0.075, 0.154, -0.059],
      [0.032, 0.076, 0.155, -0.059],
      [0.035, 0.075, 0.153, -0.059],
    ],
    x,
    0.55,
    28,
  )
  t.oval(k.foot, leather, [x, 0.056, -0.157], [0.072, 0.031, 0.056], 0.62, 16)
  for (let i = 0; i < 4; i++) {
    const y = 0.084 + i * 0.009,
      z = -0.137 + 0.017 * i
    t.cord(
      k.foot,
      welt,
      [
        [x - 0.042, y - 0.006, z],
        [x, y, z + 0.006],
        [x + 0.042, y - 0.006, z],
      ],
      0.003,
      6,
    )
  }
  for (let i = 0; i < 6; i++)
    t.oval(k.foot, tread, [x, 0.008, -0.17 + i * 0.046], [0.078, 0.008, 0.012], 0.54, 8)
}

function sleeve(t: Tailor, s: number) {
  const k = names(s),
    x = rest[k.arm][0]
  const flex = ([, y]: Vec3) => stitch(k.fore, k.arm, y, 1.055, 1.145)
  const pleat = ([px, y, z]: Vec3, a: number): Vec3 => {
    const crease =
      (0.005 * Math.sin(6 * a + y * 27) + 0.003 * Math.sin(y * 91 + 3 * a)) *
      Math.min(1, Math.max(0, (1.315 - y) / 0.07))
    return [px + crease * Math.sin(a), y + 0.008 * Math.sin(2 * a + 23 * y), z - crease * Math.cos(a)]
  }
  t.loft(
    flex,
    oilskin,
    [
      [0.835, 0.047, 0.05],
      [0.865, 0.054, 0.055],
      [0.896, 0.06, 0.06],
      [0.923, 0.067, 0.069],
      [0.935, 0.064, 0.062],
      [0.953, 0.07, 0.068],
      [1.006, 0.074, 0.074],
      [1.038, 0.074, 0.075],
      [1.054, 0.078, 0.078],
      [1.072, 0.069, 0.073],
      [1.086, 0.078, 0.078],
      [1.104, 0.073, 0.076],
      [1.12, 0.081, 0.082],
      [1.138, 0.077, 0.072],
      [1.154, 0.073, 0.076],
      [1.162, 0.082, 0.083],
      [1.183, 0.079, 0.078],
      [1.23, 0.083, 0.089],
      [1.31, 0.081, 0.084],
      [1.37, 0.083, 0.09],
      [1.409, 0.079, 0.08],
      [1.446, 0.06, 0.056],
      [1.466, 0.004, 0.004],
    ],
    x,
    0.94,
    24,
    pleat,
  )
  t.loft(
    k.arm,
    patch,
    [
      [1.289, 0.086, 0.097],
      [1.302, 0.096, 0.104],
      [1.372, 0.102, 0.107],
      [1.408, 0.097, 0.1],
      [1.44, 0.085, 0.086],
      [1.466, 0.061, 0.065],
      [1.481, 0.033, 0.036],
      [1.485, 0.001, 0.001],
    ],
    x,
    0.95,
    28,
  )
  t.loft(
    k.arm,
    piping,
    [
      [1.316, 0.099, 0.106],
      [1.32, 0.1, 0.107],
      [1.329, 0.101, 0.108],
      [1.333, 0.098, 0.106],
    ],
    x,
    0.95,
    28,
  )
  t.loft(
    k.fore,
    leather,
    [
      [0.867, 0.057, 0.054],
      [0.893, 0.065, 0.068],
      [0.924, 0.066, 0.071],
      [1.027, 0.079, 0.08],
      [1.052, 0.08, 0.082],
      [1.058, 0.069, 0.073],
    ],
    x,
    0.84,
    22,
  )
  t.oval(k.fore, patch, [x + s * 0.064, 0.979, 0], [0.019, 0.072, 0.051], 0.45, 16)
  t.oval(k.fore, welt, [x + s * 0.076, 0.979, 0], [0.009, 0.057, 0.043], 0.47, 14)
  t.loft(
    k.fore,
    seam,
    [
      [0.843, 0.05, 0.048],
      [0.851, 0.061, 0.063],
      [0.908, 0.069, 0.071],
      [0.915, 0.067, 0.066],
    ],
    x,
    0.78,
    22,
  )
  for (const y of [0.857, 0.888]) {
    const w = y < 0.88 ? 0.065 : 0.07
    t.loft(
      k.fore,
      wool,
      [
        [y, w - 0.004, w - 0.003],
        [y + 0.003, w, w],
        [y + (y < 0.88 ? 0.023 : 0.009), w, w],
        [y + (y < 0.88 ? 0.026 : 0.012), w - 0.004, w - 0.003],
      ],
      x,
      0.76,
      20,
    )
  }
  const palm = k.hand + 'Palm',
    knuckle = k.hand + 'Knuckle',
    tip = k.hand + 'Tip'
  t.oval(palm, leather, [x, 0.816, 0.003], [0.056, 0.055, 0.036], 0.71, 20)
  t.oval(palm, seam, [x, 0.804, -0.023], [0.05, 0.034, 0.018], 0.66, 16)
  t.oval(palm, patch, [x, 0.806, -0.032], [0.043, 0.024, 0.01], 0.66, 12)
  t.cord(
    palm,
    leather,
    [
      [x - s * 0.033, 0.832, 0.006],
      [x - s * 0.053, 0.81, 0.023],
      [x - s * 0.047, 0.796, 0.044],
      [x - s * 0.034, 0.783, 0.057],
      [x - s * 0.027, 0.78, 0.056],
    ],
    [0.017, 0.021, 0.019, 0.014, 0.003],
    10,
  )
  for (let i = 0; i < 4; i++) {
    const offset = (1.5 - i) * 0.025 * s,
      dx = x + offset
    const end = 0.71 + [0.014, 0.005, 0, 0.006][i]
    t.loft(
      ([, y]) =>
        y < 0.776 ? stitch(tip, knuckle, y, 0.74, 0.757) : stitch(knuckle, palm, y, 0.777, 0.797),
      leather,
      [
        [end, 0.003, 0.003],
        [end + 0.007, 0.011, 0.012],
        [0.74, 0.012, 0.013],
        [0.751, 0.012, 0.014],
        [0.773, 0.012, 0.016],
        [0.781, 0.013, 0.017],
        [0.792, 0.014, 0.016],
        [0.806, 0.012, 0.014],
      ],
      dx,
      0.82,
      10,
    )
    t.oval(knuckle, seam, [dx, 0.772, -0.013], [0.011, 0.011, 0.006], 0.66, 8)
  }
}

function wrap(t: Tailor) {
  // Three overlapping turns with slightly different bias and tension.
  for (let i = 0; i < 3; i++) {
    const w = 0.184 - 0.008 * i,
      y = 1.48 + i * 0.033
    t.loft(
      'collar',
      wool,
      [
        [y - 0.033, w - 0.031, w - 0.012],
        [y - 0.023, w - 0.009, w + 0.008],
        [y - 0.009, w, w + 0.015],
        [y + 0.008, w + 0.002, w + 0.015],
        [y + 0.022, w - 0.006, w + 0.009],
        [y + 0.035, w - 0.035, w - 0.025],
      ],
      0,
      0.86,
      44,
      ([x, y, z], a) => [
        x,
        y + 0.018 * Math.sin(a * 2 + i * 0.91) + 0.013 * Math.sin(a - 1.2 * i),
        z - 0.013,
      ],
    )
  }
  t.oval('collar', wool, scarf, [0.057, 0.054, 0.049], 0.9, 18)
  const silk = (u: number) => 'scarf' + u
  const edge = (a: number, i: number): Vec3 => {
    const u = i / links,
      y = (0.055 - 0.021 * u) * signPow(Math.cos(a), 0.52)
    const z = 0.009 * signPow(Math.sin(a), 0.65) + 0.004 * Math.cos(4 * a + i * 0.33)
    return [scarf[0] - span * i + (i === links ? -0.34 * y : 0), scarf[1] + y, scarf[2] + z]
  }
  t.surface(wool, 24, links + 1, edge, (_, i) => silk(i))
  for (const a of [0.49, Math.PI - 0.49, -0.49, Math.PI + 0.49]) {
    t.cord(
      (_, i) => silk(i),
      thread,
      Array.from({ length: links + 1 }, (_, i) => edge(a, i)),
      0.0018,
      6,
    )
  }
  for (let i = 0; i < 9; i++) {
    const y = (i - 4) * 0.0073
    const x = scarf[0] - span * links - y * 0.34
    t.cord(
      silk(links),
      i % 2 ? rib : wool,
      [
        [x + 0.014, scarf[1] + y, scarf[2]],
        [x - 0.011, scarf[1] + y, scarf[2]],
        [x - 0.028 - 0.008 * Math.sin(i * 5), scarf[1] + y - 0.004, scarf[2] + 0.004 * Math.cos(i)],
      ],
      [0.005, 0.004, 0.002],
      6,
    )
  }
}
function outfit() {
  const t = tailor()
  overcoat(t)
  for (const s of sides) {
    sleeve(t, s)
    boots(t, s)
  }
  wrap(t)
  equipment(t)
  return t.finish(bind)
}

// One set of garment surfaces, materials, indices and inverse binds for the
// lifetime of the scene. Neither mount direction nor seat time selects a model.
export const suit = outfit()

export function figureInputs(sample: ReturnType<typeof sampleTraveller>, motion: Fitting) {
  const { globals } = sample
  return {
    joints: skin.palette(suit.binding, drape(sample, motion)).flat(),
    centre: globals.pelvis.slice(12, 15),
    left: transform.applyPoint(globals.leftFoot, [0, -0.09, -0.059]),
    right: transform.applyPoint(globals.rightFoot, [0, -0.09, -0.059]),
  }
}
