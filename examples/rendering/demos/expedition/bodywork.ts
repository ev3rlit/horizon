import { latheMesh } from '@everlight/rendering/host'
import type { Mesh, Vec3 } from '../spec'
import { sculpt } from './outcrops'

type Profile = [number, number, number, number][]
/** Cross sections for pressed sheet metal and the deep V bow of the workboats.
 * Each row supplies height, half width, half length and longitudinal offset. */
function shell(id: string, sections: Profile, boat = false) {
  const shape = sculpt(id)
  const outline = boat
    ? [
        [0, -1.26],
        [0.52, -0.93],
        [0.91, -0.48],
        [1, -0.23],
        [1, 0.62],
        [0.89, 0.94],
        [0.74, 1],
        [-0.74, 1],
        [-0.89, 0.94],
        [-1, 0.62],
        [-1, -0.23],
        [-0.91, -0.48],
        [-0.52, -0.93],
      ]
    : [
        [0.87, -1],
        [1, -0.89],
        [1, 0.89],
        [0.87, 1],
        [-0.87, 1],
        [-1, 0.89],
        [-1, -0.89],
        [-0.87, -1],
      ]
  let prev: Vec3[] = []
  for (const [k, [y, w, l, z]] of sections.entries()) {
    const ring = outline.map(([x, s]): Vec3 => [x * w, y, s * l + z])
    for (const [i, p] of ring.entries()) {
      const j = (i + 1) % ring.length
      if (k > 0) shape.quad(prev[i], p, ring[j], prev[j])
      if (k === 0) shape.tri([0, y, z], p, ring[j])
      if (k === sections.length - 1) shape.tri([0, y, z], ring[j], p)
    }
    prev = ring
  }
  return shape.build()
}

function tread() {
  const shape = sculpt('cleats')
  const { sin, cos, PI } = Math
  for (let i = 0; i < 28; i++)
    for (const side of [-1, 1]) {
      const a = (i * 2 * PI) / 28 + side * 0.046
      const vertex = (offset: number, bias: number, delta: number): Vec3 => {
        const angle = a + side * bias + offset * 0.17
        return [(0.483 + delta) * cos(angle), offset * side, (0.483 + delta) * sin(angle)]
      }
      const layer = (r: number) => [
        vertex(0.013, -0.055, r),
        vertex(0.213, -0.071, r),
        vertex(0.213, 0.058, r),
        vertex(0.013, 0.068, r),
      ]
      const [a0, b, c, d] = layer(0.032)
      shape.quad(a0, b, c, d)
      const outer = layer(0.032),
        inner = layer(-0.018)
      for (let j = 0; j < 4; j++) {
        const k = (j + 1) % 4
        shape.quad(inner[j], inner[k], outer[k], outer[j])
      }
    }
  return shape.build()
}

export function fleet(ford: boolean): Mesh[] {
  if (!ford)
    return [
      shell(
        'hull',
        [
          [-0.61, 0.41, 1.67, 0.21],
          [-0.17, 0.89, 2, 0.09],
          [0.42, 1.12, 2.26, 0],
          [0.57, 1.136, 2.31, 0],
        ],
        true,
      ),
      shell(
        'gunwale',
        [
          [-0.077, 1.136, 2.31, 0],
          [0.073, 1.158, 2.33, 0],
        ],
        true,
      ),
      shell('bridge', [
        [-0.5, 0.76, 0.87, 0],
        [0.3, 0.69, 0.73, 0.038],
        [0.51, 0.65, 0.725, 0.023],
      ]),
    ]
  return [
    shell('coach', [
      [-0.5, 0.416, 0.45, 0],
      [-0.33, 0.49, 0.486, 0],
      [-0.21, 0.5, 0.5, 0],
      [0.31, 0.5, 0.5, 0],
      [0.5, 0.46, 0.475, 0],
    ]),
    shell('windscreen', [
      [-0.5, 0.5, 0.5, 0],
      [0.41, 0.434, 0.388, 0.062],
      [0.5, 0.415, 0.369, 0.056],
    ]),
    latheMesh('casing', {
      points: [
        [0.25, -0.209],
        [0.34, -0.23],
        [0.402, -0.218],
        [0.471, -0.191],
        [0.487, -0.145],
        [0.487, 0.145],
        [0.471, 0.191],
        [0.402, 0.218],
        [0.34, 0.23],
        [0.25, 0.209],
      ],
      segments: 44,
      closed: true,
    }),
    latheMesh('rim', {
      points: [
        [0, -0.185],
        [0.27, -0.18],
        [0.276, 0.218],
        [0.248, 0.235],
        [0.23, 0.187],
        [0.19, 0.163],
        [0.12, 0.212],
        [0, 0.222],
      ],
      segments: 36,
    }),
    tread(),
  ]
}
