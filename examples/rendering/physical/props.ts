/** Precast concrete and steel parts, made of outlines, profiles and tubes. Every mesh stands on
 * y = 0 around the origin and measures what the real thing does. */
import { withLevels } from '@everlight/rendering/features'
import {
  axisRotation,
  boxMesh,
  displacedSphereMesh,
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  multiplyQuaternions,
  roundOutline,
  sphereMesh,
  tubeMesh,
  type Mesh,
  type MeshPart,
  type Point2,
  type Vec3,
} from '@everlight/rendering/host'

const x: Vec3 = [1, 0, 0]
const y: Vec3 = [0, 1, 0]
const z: Vec3 = [0, 0, 1]
const quarter = Math.PI / 2
export const turned = axisRotation

/** Joins parts, puts them on the ground and gives them levels of detail. */
function make(id: string, ...parts: readonly MeshPart[]): Mesh {
  const joined = mergeMeshes(id, parts)
  let low = Infinity
  for (let i = 1; i < joined.positions.length; i += 3) low = Math.min(low, joined.positions[i])
  const positions = joined.positions.map((value, i) => (i % 3 === 1 ? value - low : value))
  return withLevels({ ...joined, positions }, { levels: 3, ratio: 0.35 })
}
const rectangle = (w: number, h: number): Point2[] => [
  [-w / 2, -h / 2],
  [w / 2, -h / 2],
  [w / 2, h / 2],
  [-w / 2, h / 2],
]
const extrude = (points: readonly Point2[], length: number, bevel = 0, round = 0, steps = 3): Mesh =>
  extrudeMesh('part', {
    points: round ? roundOutline(points, round, steps) : points,
    length,
    // A wider bevel would turn the round corners inside out.
    bevel: round ? Math.min(bevel, round * 0.9) : bevel,
  })
/** A block with broken edges, `w` wide, `h` high and `d` deep. */
const block = (w: number, h: number, d: number, edge = 0.012): Mesh =>
  extrude(rectangle(w, h), d, edge, edge, 2)
const lathe = (points: readonly Point2[], segments = 40, closed = false): Mesh =>
  latheMesh('part', { points, segments, closed })
const tube = (points: readonly Vec3[], radius: number, segments = 10): Mesh =>
  tubeMesh('part', { points, radius, segments })
/** A pipe along z with an inner side. */
const pipe = (outer: number, inner: number, length: number, segments = 48): MeshPart => {
  const [a, b] = [length / 2, Math.min(0.012, (outer - inner) / 4)]
  return {
    mesh: lathe(
      [
        [outer, -a + b],
        [outer, a - b],
        [outer - b, a],
        [inner + b, a],
        [inner, a - b],
        [inner, -a + b],
        [inner + b, -a],
        [outer - b, -a],
      ],
      segments,
      true,
    ),
    rotation: turned(x, quarter),
  }
}
/** Points on an arc, for bends and handles. */
const arc = (centre: Vec3, radius: number, from: number, to: number, count = 10): Vec3[] =>
  Array.from({ length: count + 1 }, (_, i): Vec3 => {
    const angle = from + ((to - from) * i) / count
    return [centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle), centre[2]]
  })
const around = (count: number, part: (angle: number) => MeshPart): MeshPart[] =>
  Array.from({ length: count }, (_, i) => part((i / count) * 2 * Math.PI))
const bolt: Mesh = latheMesh('bolt', {
  points: [
    [0, 0],
    [0.016, 0],
    [0.016, 0.012],
    [0.013, 0.015],
    [0, 0.015],
  ],
  segments: 6,
})
/** A ring with bolts that lies flat, `r` in radius. */
const flange = (r: number, hole: number, thick: number, bolts: number): MeshPart[] => [
  {
    mesh: lathe(
      [
        [hole, 0],
        [r - 0.004, 0],
        [r, 0.004],
        [r, thick - 0.004],
        [r - 0.004, thick],
        [hole, thick],
      ],
      48,
      true,
    ),
  },
  ...around(bolts, (angle) => ({
    mesh: bolt,
    position: [Math.cos(angle) * (r - 0.032), thick, Math.sin(angle) * (r - 0.032)],
  })),
]

// ------------------------------------------------------------------ concrete

const barrier: Point2[] = [
  [-0.3, 0],
  [0.3, 0],
  [0.3, 0.075],
  [0.14, 0.33],
  [0.085, 0.81],
  [-0.085, 0.81],
  [-0.14, 0.33],
  [-0.3, 0.075],
]
const leg = lathe(
  [
    [0, 0],
    [0.33, 0],
    [0.21, 0.92],
    [0.17, 0.97],
    [0, 0.98],
  ],
  28,
)
const beamCross: Point2[] = [
  [-0.12, 0],
  [0.12, 0],
  [0.12, 0.18],
  [0.05, 0.24],
  [0.05, 0.42],
  [0.17, 0.5],
  [0.17, 0.6],
  [-0.17, 0.6],
  [-0.17, 0.5],
  [-0.05, 0.42],
  [-0.05, 0.24],
  [-0.12, 0.18],
]
const steps: Point2[] = [
  [0, 0],
  [1.4, 0],
  [1.4, 0.18],
  [1.12, 0.18],
  [1.12, 0.36],
  [0.84, 0.36],
  [0.84, 0.54],
  [0.56, 0.54],
  [0.56, 0.72],
  [0, 0.72],
]
export const concreteProps: readonly Mesh[] = [
  make('pipe wide', pipe(0.95, 0.8, 2.2, 64)),
  make('pipe middle', pipe(0.6, 0.5, 2.4, 56)),
  make('pipe with a socket', pipe(0.38, 0.3, 2, 48), {
    ...pipe(0.47, 0.385, 0.24, 48),
    position: [0, 0, 0.98],
  }),
  make('gutter', {
    mesh: extrude(
      [
        [-0.32, 0],
        [0.32, 0],
        [0.32, 0.3],
        [0.24, 0.3],
        ...arc([0, 0.3, 0], 0.22, 0, -Math.PI, 14).map(([a, b]): Point2 => [a, b]),
        [-0.24, 0.3],
        [-0.32, 0.3],
      ],
      1.6,
      0.008,
    ),
  }),
  make(
    'box culvert',
    { mesh: block(1.9, 0.18, 1.5), position: [0, 0.09, 0] },
    { mesh: block(1.9, 0.18, 1.5), position: [0, 1.51, 0] },
    { mesh: block(0.18, 1.3, 1.5), position: [-0.86, 0.8, 0] },
    { mesh: block(0.18, 1.3, 1.5), position: [0.86, 0.8, 0] },
  ),
  make('barrier', { mesh: extrude(barrier, 2.4, 0.02, 0.015) }),
  make(
    'barrier end',
    { mesh: extrude(barrier, 1.1, 0.02, 0.015) },
    {
      mesh: tube(
        [
          [0, 0, 0],
          [0, 0.16, 0],
          [0, 0.16, 0.16],
          [0, 0, 0.16],
        ],
        0.011,
      ),
      position: [0, 0.79, -0.08],
    },
  ),
  make('kerb', {
    mesh: extrude(
      [
        [-0.075, 0],
        [0.075, 0],
        [0.075, 0.15],
        [0.05, 0.25],
        [-0.075, 0.25],
      ],
      1,
      0.006,
      0.02,
    ),
  }),
  make('slab', { mesh: block(2.4, 0.16, 1.2, 0.014) }),
  make(
    'slab with lifting eyes',
    { mesh: block(1.7, 0.22, 1.7, 0.016) },
    ...[-0.55, 0.55].map((side): MeshPart => ({
      mesh: tube(arc([0, 0, 0], 0.075, 0, Math.PI), 0.012, 8),
      position: [side, 0.1, side],
      rotation: turned(y, side),
    })),
  ),
  make('ballast block', { mesh: block(0.8, 0.8, 1.6, 0.05) }),
  make(
    'studded block',
    { mesh: block(0.6, 0.6, 1.2, 0.03) },
    ...[-0.3, 0.3].map((side): MeshPart => ({
      mesh: lathe(
        [
          [0, 0],
          [0.16, 0],
          [0.11, 0.09],
          [0, 0.09],
        ],
        4,
      ),
      position: [0, 0.3, side],
      rotation: turned(y, Math.PI / 4),
    })),
  ),
  make('angled wall', {
    mesh: extrude(
      [
        [0, 0],
        [0.95, 0],
        [0.95, 0.1],
        [0.16, 0.16],
        [0.1, 1.5],
        [0, 1.5],
      ],
      1,
      0.01,
      0.012,
    ),
  }),
  make('wall on a foot', {
    mesh: extrude(
      [
        [-0.55, 0],
        [0.55, 0],
        [0.55, 0.12],
        [0.09, 0.18],
        [0.07, 1.15],
        [-0.07, 1.15],
        [-0.09, 0.18],
        [-0.55, 0.12],
      ],
      1.4,
      0.01,
      0.012,
    ),
  }),
  make(
    'tetrapod',
    // Three feet and a head at equal angles.
    { mesh: leg },
    ...around(3, (angle) => ({
      mesh: leg,
      rotation: multiplyQuaternions(turned(y, angle), turned(z, 1.9106)),
    })),
  ),
  make(
    'dolos',
    { mesh: extrude(rectangle(0.36, 0.36), 1.5, 0.05, 0.1, 2) },
    {
      mesh: extrude(rectangle(0.3, 0.3), 1.1, 0.05, 0.09, 2),
      position: [0, 0, 0.7],
      rotation: turned(x, quarter),
    },
    {
      mesh: extrude(rectangle(0.3, 0.3), 1.1, 0.05, 0.09, 2),
      position: [0, 0, -0.7],
      rotation: turned(y, quarter),
    },
  ),
  make('stairs', { mesh: extrude(steps, 1.2, 0.012, 0.012, 2) }),
  make('bollard', {
    mesh: lathe([
      [0, 0],
      [0.19, 0],
      [0.19, 0.12],
      [0.15, 0.16],
      [0.12, 0.8],
      [0.1, 0.86],
      [0.055, 0.905],
      [0, 0.92],
    ]),
  }),
  make('shaft cone', {
    mesh: lathe(
      [
        [0.5, 0],
        [0.62, 0],
        [0.62, 0.16],
        [0.42, 0.6],
        [0.42, 0.72],
        [0.31, 0.72],
        [0.31, 0.6],
        [0.5, 0.14],
      ],
      56,
      true,
    ),
  }),
  make('shaft ring', {
    mesh: lathe(
      [
        [0.5, 0],
        [0.62, 0],
        [0.62, 0.46],
        [0.56, 0.46],
        [0.56, 0.5],
        [0.5, 0.5],
      ],
      56,
      true,
    ),
  }),
  make(
    'trough',
    { mesh: block(1.5, 0.1, 0.6), position: [0, 0.05, 0] },
    { mesh: block(1.5, 0.45, 0.08), position: [0, 0.3, 0.26] },
    { mesh: block(1.5, 0.45, 0.08), position: [0, 0.3, -0.26] },
    { mesh: block(0.08, 0.45, 0.46), position: [0.71, 0.3, 0] },
    { mesh: block(0.08, 0.45, 0.46), position: [-0.71, 0.3, 0] },
  ),
  make('sleeper', {
    mesh: extrude(
      [
        [-0.15, 0],
        [0.15, 0],
        [0.11, 0.2],
        [-0.11, 0.2],
      ],
      2.4,
      0.015,
      0.012,
    ),
  }),
  make(
    'stepped footing',
    { mesh: block(1.1, 0.3, 1.1, 0.02), position: [0, 0.15, 0] },
    { mesh: block(0.7, 0.3, 0.7, 0.02), position: [0, 0.45, 0] },
    { mesh: block(0.36, 0.5, 0.36, 0.02), position: [0, 0.85, 0] },
    ...around(4, (angle) => ({
      mesh: tube(
        [
          [0, 0, 0],
          [0, 0.5, 0],
        ],
        0.01,
        6,
      ),
      position: [Math.cos(angle) * 0.1, 1.05, Math.sin(angle) * 0.1],
    })),
  ),
  make('girder', { mesh: extrude(beamCross, 4.2, 0.012, 0.01, 2) }),
]

// ------------------------------------------------------------------ steel

/** A rolled beam: flanges `w` wide, `h` high in all. */
const beam = (w: number, h: number, web: number, thick: number): Point2[] => {
  const [a, b, c] = [w / 2, h / 2, web / 2]
  return [
    [-a, -b],
    [a, -b],
    [a, -b + thick],
    [c, -b + thick],
    [c, b - thick],
    [a, b - thick],
    [a, b],
    [-a, b],
    [-a, b - thick],
    [-c, b - thick],
    [-c, -b + thick],
    [-a, -b + thick],
  ]
}
const channel: Point2[] = [
  [-0.05, -0.1],
  [0.05, -0.1],
  [0.05, -0.088],
  [-0.041, -0.086],
  [-0.041, 0.086],
  [0.05, 0.088],
  [0.05, 0.1],
  [-0.05, 0.1],
]
const angleIron: Point2[] = [
  [0, 0],
  [0.12, 0],
  [0.12, 0.012],
  [0.012, 0.012],
  [0.012, 0.12],
  [0, 0.12],
]
/** Places of round bars that lie in a heap of rows. */
const heap = (rows: number, radius: number): readonly Point2[] =>
  Array.from({ length: rows }, (_, row) =>
    Array.from({ length: rows - row }, (_, i): Point2 => [
      (i - (rows - row - 1) / 2) * radius * 2,
      radius + row * radius * Math.sqrt(3),
    ]),
  ).flat()
const drum = lathe(
  [
    [0, 0.018],
    [0.272, 0.018],
    [0.28, 0],
    [0.292, 0],
    [0.292, 0.012],
    [0.285, 0.02],
    ...[0.29, 0.58].flatMap((h): Point2[] => [
      [0.285, h - 0.022],
      [0.294, h - 0.008],
      [0.294, h + 0.008],
      [0.285, h + 0.022],
    ]),
    [0.285, 0.86],
    [0.292, 0.868],
    [0.292, 0.88],
    [0.28, 0.88],
    [0.274, 0.862],
    [0, 0.862],
  ],
  56,
)
const cylinder = (r: number, h: number): Mesh =>
  lathe(
    [
      [0, 0.02],
      [r * 0.8, 0.02],
      [r * 0.86, 0],
      [r * 0.96, 0],
      [r, 0.03],
      [r, h - r],
      [r * 0.92, h - r * 0.55],
      [r * 0.7, h - r * 0.2],
      [r * 0.36, h],
      [r * 0.36, h + 0.05],
      [r * 0.26, h + 0.06],
      [r * 0.26, h + 0.12],
      [0, h + 0.12],
    ],
    40,
  )
const gear = Array.from({ length: 24 }, (_, i): Point2[] => {
  const at = (r: number, part: number): Point2 => {
    const angle = ((i + part) / 24) * 2 * Math.PI
    return [r * Math.cos(angle), r * Math.sin(angle)]
  }
  return [at(0.36, 0), at(0.36, 0.42), at(0.43, 0.56), at(0.43, 0.86)]
}).flat()
const wave = (count: number, width: number, height: number, thick: number): Point2[] => {
  const places = Array.from({ length: count * 8 + 1 }, (_, i) => i / (count * 8))
  const at = (t: number, up: number): Point2 => [
    (t - 0.5) * width,
    height * Math.sin(t * count * 2 * Math.PI) + up,
  ]
  return [...places.map((t) => at(t, 0)), ...places.reverse().map((t) => at(t, thick))]
}
const rail: Point2[] = [
  [-0.07, 0],
  [0.07, 0],
  [0.07, 0.012],
  [0.012, 0.03],
  [0.01, 0.125],
  [0.034, 0.135],
  [0.036, 0.165],
  [0.028, 0.172],
  [-0.028, 0.172],
  [-0.036, 0.165],
  [-0.034, 0.135],
  [-0.01, 0.125],
  [-0.012, 0.03],
  [-0.07, 0.012],
]
const link = tube(
  [
    ...arc([0, 0.045, 0], 0.035, 0, Math.PI, 8),
    ...arc([0, -0.045, 0], 0.035, Math.PI, 2 * Math.PI, 8),
    [0.035, 0.045, 0],
  ],
  0.011,
  8,
)
const hoop = (r: number, thick: number, segments = 48): Mesh =>
  lathe(
    Array.from({ length: 10 }, (_, i): Point2 => {
      const angle = (i / 10) * 2 * Math.PI
      return [r + thick * Math.cos(angle), thick * Math.sin(angle)]
    }),
    segments,
    true,
  )
export const steelProps: readonly Mesh[] = [
  make('beam', { mesh: extrude(beam(0.3, 0.3, 0.012, 0.018), 5) }),
  make(
    'column on a plate',
    {
      mesh: extrude(beam(0.2, 0.2, 0.01, 0.014), 2.6),
      rotation: turned(x, quarter),
      position: [0, 1.32, 0],
    },
    { mesh: block(0.42, 0.42, 0.02, 0.003), rotation: turned(x, quarter), position: [0, 0.01, 0] },
    ...around(4, (angle) => ({
      mesh: bolt,
      position: [Math.cos(angle + 0.785) * 0.22, 0.02, Math.sin(angle + 0.785) * 0.22],
      scale: 1.4,
    })),
  ),
  make(
    'channels',
    ...[0, 1, 2].map((i): MeshPart => ({
      mesh: extrude(channel, 3.4),
      position: [i * 0.11, 0, i * 0.12],
    })),
  ),
  make(
    'angle irons',
    ...[0, 1, 2, 3].map((i): MeshPart => ({
      mesh: extrude(angleIron, 2.8),
      position: [i * 0.06, i * 0.014, i * 0.09],
      rotation: turned(y, 0.02 * i),
    })),
  ),
  make(
    'stack of tubes',
    ...heap(4, 0.085).map(([a, b], i): MeshPart => ({
      ...pipe(0.085, 0.076, 4, 20),
      position: [a, b, ((i * 7) % 5) * 0.05 - 0.1],
    })),
  ),
  make(
    'bundle of bars',
    ...heap(6, 0.012).map(([a, b], i): MeshPart => ({
      mesh: tube(
        [
          [0, 0, -2.4],
          [Math.sin(i * 3) * 0.03, 0.004, 0],
          [Math.sin(i * 5) * 0.06, 0, 2.4],
        ],
        0.012,
        7,
      ),
      position: [a, b, ((i * 5) % 7) * 0.04],
    })),
  ),
  make(
    'rails',
    ...[-0.3, 0.3].map((side): MeshPart => ({
      mesh: extrude(rail, 4.6),
      position: [side, 0, side * 0.6],
    })),
  ),
  make(
    'bend with flanges',
    {
      mesh: tube(
        [[0.5, 0.05, 0], [0.5, 0.35, 0], ...arc([0, 0.35, 0], 0.5, 0, quarter, 12), [-0.4, 0.85, 0]],
        0.13,
        28,
      ),
    },
    ...flange(0.21, 0.1, 0.03, 8).map((part): MeshPart => ({
      ...part,
      position: [
        (part.position?.[0] ?? 0) + 0.5,
        (part.position?.[1] ?? 0) + 0.02,
        part.position?.[2] ?? 0,
      ],
    })),
    {
      mesh: mergeMeshes('flange', flange(0.21, 0.1, 0.03, 8)),
      rotation: turned(z, quarter),
      position: [-0.38, 0.85, 0],
    },
  ),
  make(
    'valve',
    {
      mesh: lathe([
        [0, 0],
        [0.16, 0],
        [0.16, 0.03],
        [0.09, 0.05],
        [0.12, 0.2],
        [0.14, 0.3],
        [0.08, 0.42],
        [0.08, 0.5],
        [0.02, 0.52],
        [0.02, 0.72],
        [0, 0.72],
      ]),
    },
    { mesh: hoop(0.17, 0.013), position: [0, 0.7, 0] },
    ...around(4, (angle) => ({
      mesh: tube(
        [
          [0.02, 0, 0],
          [0.17, 0, 0],
        ],
        0.009,
        8,
      ),
      position: [0, 0.7, 0],
      rotation: turned(y, angle),
    })),
  ),
  make('blind flange', ...flange(0.36, 0.0001, 0.05, 12)),
  make(
    'gear',
    { mesh: extrude(gear, 0.12, 0.006), rotation: turned(x, quarter) },
    {
      mesh: lathe(
        [
          [0.05, 0],
          [0.12, 0],
          [0.12, 0.2],
          [0.05, 0.2],
        ],
        32,
        true,
      ),
      position: [0, -0.1, 0],
    },
  ),
  make(
    'ladder',
    ...[-0.22, 0.22].map((side): MeshPart => ({
      mesh: extrude(rectangle(0.03, 0.06), 3, 0.002),
      position: [side, 0, 0],
    })),
    ...Array.from({ length: 10 }, (_, i): MeshPart => ({
      mesh: tube(
        [
          [-0.22, 0, 0],
          [0.22, 0, 0],
        ],
        0.014,
        8,
      ),
      position: [0, 0, i * 0.29 - 1.3],
    })),
  ),
  make('corrugated sheet', { mesh: extrude(wave(11, 0.9, 0.011, 0.002), 2.2) }),
  make(
    'bent sheet',
    { mesh: extrude(wave(8, 0.7, 0.012, 0.002), 1.4), rotation: turned(z, 0.12) },
    {
      mesh: extrude(wave(8, 0.7, 0.012, 0.002), 1.3),
      rotation: turned(y, 0.4),
      position: [0.1, 0.09, 0.1],
    },
  ),
  make(
    'grating',
    ...Array.from({ length: 25 }, (_, i): MeshPart => ({
      mesh: boxMesh('bar', [0.005, 0.03, 0.9]),
      position: [(i - 12) * 0.045, 0, 0],
    })),
    ...Array.from({ length: 9 }, (_, i): MeshPart => ({
      mesh: boxMesh('rod', [1.09, 0.007, 0.007]),
      position: [0, 0.012, (i - 4) * 0.11],
    })),
  ),
  make(
    'manhole cover',
    {
      mesh: lathe(
        [
          [0, 0],
          [0.3, 0],
          [0.31, 0.01],
          [0.31, 0.045],
          [0.3, 0.05],
          [0.27, 0.05],
          [0.265, 0.043],
          [0, 0.043],
        ],
        48,
      ),
    },
    ...[-3, -2, -1, 0, 1, 2, 3].flatMap((i) =>
      [-3, -2, -1, 0, 1, 2, 3]
        .filter((j) => Math.hypot(i, j) < 3.6)
        .map((j): MeshPart => ({
          mesh: block(0.045, 0.045, 0.012, 0.004),
          rotation: turned(x, quarter),
          position: [i * 0.068, 0.044, j * 0.068],
        })),
    ),
  ),
  make(
    'chain',
    ...Array.from({ length: 26 }, (_, i): MeshPart => {
      const angle = i * 0.42
      const r = 0.13 + i * 0.011
      return {
        mesh: link,
        position: [r * Math.cos(angle), (i % 2) * 0.02, r * Math.sin(angle)],
        rotation: multiplyQuaternions(turned(y, -angle), turned(x, quarter + (i % 2 ? 0.9 : 0.1))),
      }
    }),
  ),
  make(
    'trestle',
    {
      mesh: extrude(rectangle(0.08, 0.08), 1.3, 0.003, 0.008),
      position: [0, 0.75, 0],
      rotation: turned(y, quarter),
    },
    ...[-0.55, 0.55].flatMap((end) =>
      [-1, 1].map((side): MeshPart => ({
        mesh: tube(
          [
            [end, 0.74, 0],
            [end * 1.08, 0, side * 0.3],
          ],
          0.02,
          10,
        ),
      })),
    ),
  ),
  make(
    'container',
    {
      mesh: extrude(
        [
          [-1.1, 0],
          [1.1, 0],
          [1.55, 1.1],
          [1.5, 1.1],
          [1.07, 0.05],
          [-1.07, 0.05],
          [-1.5, 1.1],
          [-1.55, 1.1],
        ],
        1.5,
        0.004,
      ),
    },
    ...[-0.74, 0.74].map((end): MeshPart => ({
      mesh: extrude(
        [
          [-1.1, 0],
          [1.1, 0],
          [1.55, 1.1],
          [-1.55, 1.1],
        ],
        0.02,
      ),
      position: [0, 0, end],
    })),
    ...[-0.8, 0, 0.8].flatMap((at) =>
      [-0.78, 0.78].map((end): MeshPart => ({
        mesh: block(0.08, 1.05, 0.06, 0.004),
        position: [at, 0.53, end],
      })),
    ),
    ...[-0.77, 0.77].map((end): MeshPart => ({
      mesh: extrude(rectangle(0.07, 0.07), 3.16, 0.003, 0.01),
      position: [0, 1.1, end],
      rotation: turned(y, quarter),
    })),
  ),
  make(
    'tank',
    {
      mesh: lathe(
        [
          [0, -1.1],
          [0.3, -1.07],
          [0.5, -0.96],
          [0.58, -0.8],
          [0.6, -0.7],
          [0.6, 0.7],
          [0.58, 0.8],
          [0.5, 0.96],
          [0.3, 1.07],
          [0, 1.1],
        ],
        56,
      ),
      rotation: turned(z, quarter),
      position: [0, 0.95, 0],
    },
    {
      mesh: lathe(
        [
          [0, 0],
          [0.16, 0],
          [0.16, 0.12],
          [0.2, 0.12],
          [0.2, 0.16],
          [0, 0.16],
        ],
        32,
      ),
      position: [0.3, 1.5, 0],
    },
    ...[-0.6, 0.6].map((at): MeshPart => ({
      mesh: extrude(
        [
          [-0.5, 0],
          [0.5, 0],
          [0.42, 0.62],
          [0.25, 0.46],
          [0, 0.4],
          [-0.25, 0.46],
          [-0.42, 0.62],
        ],
        0.08,
        0.004,
      ),
      position: [at, 0, 0],
      rotation: turned(y, quarter),
    })),
  ),
  make('cable drum', {
    mesh: lathe(
      [
        [0.06, -0.38],
        [0.5, -0.38],
        [0.5, -0.34],
        [0.22, -0.34],
        [0.22, 0.34],
        [0.5, 0.34],
        [0.5, 0.38],
        [0.06, 0.38],
      ],
      56,
      true,
    ),
    rotation: turned(x, quarter),
  }),
  make(
    'bucket',
    {
      mesh: lathe([
        [0, 0.01],
        [0.1, 0.01],
        [0.105, 0],
        [0.11, 0.01],
        [0.145, 0.28],
        [0.152, 0.285],
        [0.148, 0.292],
        [0.14, 0.285],
        [0.104, 0.02],
        [0, 0.02],
      ]),
    },
    {
      mesh: tube(arc([0, 0, 0], 0.148, 0.2, Math.PI - 0.2, 14), 0.004, 6),
      position: [0, 0.26, 0],
      rotation: turned(x, 1.1),
    },
  ),
  make(
    'floats',
    ...[
      [0, 0],
      [0.31, 0.05],
      [0.13, 0.28],
    ].map(([a, b], i): MeshPart => ({
      mesh: sphereMesh('float', { radius: 0.15, segments: 40 }),
      position: [a, 0.15, b],
      rotation: turned(z, i),
    })),
  ),
]
/** Steel under paint. */
export const paintedProps: readonly Mesh[] = [
  make('drum', { mesh: drum }),
  make('drum on its side', { mesh: drum, rotation: turned(z, quarter) }),
  make(
    'three drums',
    ...[
      [0, 0],
      [0.61, 0.06],
      [0.27, 0.56],
    ].map(([a, b]): MeshPart => ({ mesh: drum, position: [a, 0, b] })),
  ),
  make(
    'canister',
    {
      mesh: extrude(
        [
          [-0.17, 0],
          [0.17, 0],
          [0.17, 0.33],
          [0.06, 0.42],
          [-0.17, 0.42],
        ],
        0.15,
        0.02,
        0.035,
      ),
    },
    ...[-0.04, 0, 0.04].map((side): MeshPart => ({
      mesh: tube(
        [
          [-0.13, 0.4, side],
          [-0.11, 0.46, side],
          [0.0, 0.46, side],
          [0.03, 0.42, side],
        ],
        0.008,
        8,
      ),
    })),
    {
      mesh: lathe(
        [
          [0, 0],
          [0.028, 0],
          [0.028, 0.05],
          [0, 0.05],
        ],
        20,
      ),
      position: [0.12, 0.37, 0],
      rotation: turned(z, -0.7),
    },
  ),
  make('gas cylinder', { mesh: cylinder(0.115, 1.35) }),
  make(
    'gas cylinders',
    { mesh: cylinder(0.115, 1.35) },
    { mesh: cylinder(0.115, 1.35), position: [0.25, 0, 0.02] },
    { mesh: hoop(0.13, 0.008), position: [0.12, 0.9, 0.01], scale: [1.95, 1, 1.05] },
  ),
  make(
    'small gas bottle',
    { mesh: cylinder(0.15, 0.46) },
    { mesh: hoop(0.09, 0.008), position: [0, 0.6, 0] },
  ),
  make(
    'lamp post',
    {
      mesh: lathe(
        [
          [0, 0],
          [0.13, 0],
          [0.13, 0.03],
          [0.075, 0.05],
          [0.07, 0.6],
          [0.045, 0.66],
          [0.04, 3.9],
          [0, 3.9],
        ],
        24,
      ),
    },
    {
      mesh: tube(
        [
          [0, 3.85, 0],
          [0, 4.0, 0],
          [0.12, 4.18, 0],
          [0.4, 4.26, 0],
          [0.75, 4.26, 0],
        ],
        0.026,
        12,
      ),
    },
    {
      mesh: lathe(
        [
          [0.04, 0.22],
          [0.03, 0.2],
          [0.06, 0.12],
          [0.24, 0],
          [0.25, 0],
          [0.07, 0.14],
        ],
        32,
        true,
      ),
      position: [0.75, 4.05, 0],
    },
  ),
  make(
    'floodlight',
    ...around(3, (angle) => ({
      mesh: tube(
        [
          [0, 1.05, 0],
          [Math.cos(angle) * 0.42, 0, Math.sin(angle) * 0.42],
        ],
        0.016,
        10,
      ),
    })),
    {
      mesh: tube(
        [
          [0, 0.95, 0],
          [0, 1.72, 0],
        ],
        0.022,
        12,
      ),
    },
    {
      mesh: tube(
        [
          [-0.24, 1.86, 0],
          [-0.24, 1.72, 0],
          [0.24, 1.72, 0],
          [0.24, 1.86, 0],
        ],
        0.012,
        8,
      ),
    },
    {
      mesh: extrude(
        [
          [-0.14, -0.05],
          [0.14, -0.05],
          [0.17, 0.05],
          [-0.17, 0.05],
        ],
        0.44,
        0.006,
      ),
      position: [0, 1.88, 0],
      rotation: multiplyQuaternions(turned(y, quarter), turned(z, -quarter)),
    },
  ),
  make(
    'lantern',
    {
      mesh: lathe(
        [
          [0, 0],
          [0.09, 0],
          [0.09, 0.04],
          [0.06, 0.06],
          [0, 0.06],
        ],
        28,
      ),
    },
    {
      mesh: lathe(
        [
          [0, 0.24],
          [0.085, 0.24],
          [0.05, 0.3],
          [0, 0.31],
        ],
        28,
      ),
    },
    ...around(4, (angle) => ({
      mesh: tube(
        [
          [Math.cos(angle) * 0.075, 0.03, Math.sin(angle) * 0.075],
          [Math.cos(angle) * 0.075, 0.25, Math.sin(angle) * 0.075],
        ],
        0.004,
        6,
      ),
    })),
    { mesh: tube(arc([0, 0.3, 0], 0.07, 0, Math.PI, 10), 0.004, 6) },
  ),
]

// ------------------------------------------------------------------ rock

/** Shapes of stones, one metre across: broken blocks first, then worn cobbles. */
export const stones: readonly Mesh[] = [
  ...[3, 8, 15, 21, 34].map((seed) =>
    displacedSphereMesh(`block of rock ${seed}`, {
      ...{ seed, detail: 6, amplitude: 0.13, frequency: 1.9, octaves: 6 },
      cuts: { count: 16, distance: [0.5, 0.92], softness: 0.04 },
    }),
  ),
  ...[41, 52, 63, 77, 85].map((seed) =>
    displacedSphereMesh(`cobble ${seed}`, {
      ...{ seed, detail: 5, amplitude: 0.17, frequency: 1.3, octaves: 5 },
      cuts: { count: 5, distance: [0.62, 0.95], softness: 0.22 },
    }),
  ),
].map((mesh) => withLevels({ ...mesh, levels: undefined }, { levels: 5, ratio: 0.32 }))
