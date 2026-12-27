import { rotate } from '@everlight/rendering/host'
import { beam, obj, rng, rot } from '../kit'
import type { Instance, Vec3 } from '../spec'
import { land } from './land'
import { sculpt } from './outcrops'

// All non-moving planks, ribs and piled foundations share a mesh per finish.
// This leaves the gate, exchange item, hulls and rain independently mutable.
export function quay() {
  const batches = new Map<string, ReturnType<typeof sculpt>>()
  function layer(tint: string) {
    if (!batches.has(tint)) batches.set(tint, sculpt('quay.' + tint))
    return batches.get(tint)!
  }
  const timber = (tint: string, at: Vec3, size: Vec3, angle = 0, rotation = rot(0, 0, angle)) => {
    const shape = layer(tint)
    const corners = Array.from({ length: 8 }, (_, i): Vec3 => {
      const v = rotate(rotation, [
        (i & 1 ? 0.5 : -0.5) * size[0],
        (i & 2 ? 0.5 : -0.5) * size[1],
        (i & 4 ? 0.5 : -0.5) * size[2],
      ])
      return [at[0] + v[0], at[1] + v[1], at[2] + v[2]]
    })
    for (const [a, b, c, d] of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
    ])
      shape.quad(corners[a], corners[b], corners[c], corners[d])
  }
  const line = (finish: string, a: Vec3, b: Vec3, gauge: number) => {
    const v = beam('strand', finish, a, b, gauge)
    timber(finish, v.position, v.scale as Vec3, 0, v.rotation)
  }
  const random = rng(807)
  const { ground } = land('port')
  for (const side of [-1, 1]) {
    // Quays with exposed piles, maintenance steps, bollards and dock ladders.
    for (let j = 0; j < 2; j++) {
      const offset = j === 0 ? 2 : side === 1 ? 4.7 : 3.1
      const length = (side > 0 ? 14 : 17) + 6 * random()
      const s = 54.5 + j * 7.3 + side * 1.36
      const deck = 1.19 + 0.44 * j
      timber('wood', [side * (length / 2 + 5.8), deck, -s], [length, 0.55, offset])
      for (let k = 0; k < length; k += 2.14) {
        const x = (k + 6.5) * side
        timber('wood', [x, 0.52, -s + 0.47 * offset], [0.29, 3.12, 0.29])
        timber('steel', [x, 1.74, -s + 0.47 * offset], [0.33, 0.24, 0.33])
        timber('ink', [x, 0.61, -s + 0.49 * offset], [0.44, 0.99, 0.28])
        if (k > 7 && random() < 0.56) {
          const h = 0.7 + random() * 0.62
          timber(k % 2 ? 'plank' : 'paint', [x, deck + 0.32 + h / 2, -s], [1.56, h, 1.35])
          timber('steel', [x, deck + 0.3 + h, -s], [1.63, 0.081, 1.41])
        }
      }
    }
    for (let i = 0; i < 24; i++) {
      const x = side * 5.95,
        z = -24 - i * 1.5
      timber('ink', [x, 2.047, z], [0.26, 0.067, 0.29])
      timber('steel', [side * 5.18, 2.036, z], [0.104, 0.009, 0.101])
      if (!(i % 2)) timber('steel', [x, 2.69, z], [0.33, 0.09, 0.343])
    }
    // Vertical seams and apron lights under the eaves of the main hall.
    for (let i = 0; i < 32; i++) {
      const z = -61.52 - i * 0.536
      line('steel', [0, 10.79, z], [side * 6.45, 7.83, z], 0.068)
    }
    timber('steel', [side * 6.39, 7.76, -70], [0.31, 0.25, 17.41])
    timber('steel', [side * 5.66, 4.96, -61.65], [0.166, 5.59, 0.172])
    timber('navy', [side * 4.2, 2.31, -61.72], [3.33, 0.62, 0.11])
    for (let i = 0; i < 25; i++)
      timber('wood', [side * (2.65 + 0.126 * i), 4.98, -61.797], [0.026, 5.5, 0.043])
    for (const x of [2.93, 4.75]) {
      timber('smoke', [side * x, 5.86, -61.55], [0.57, 0.14, 0.52])
      timber('window', [side * x, 5.76, -61.55], [0.37, 0.09, 0.31])
    }
    for (let j = 0; j < 5; j++) {
      const z = -64 - j * 2.36
      timber('steel', [side * 1.87, 6.92, z], [0.069, 0.64, 0.069])
      timber('smoke', [side * 1.87, 6.58, z], [0.32, 0.15, 1.27])
      timber('window', [side * 1.87, 6.48, z], [0.256, 0.059, 1.14])
    }
    // Traditional fish sheds grouped around the two working piers.
    const sheds = side === 1 ? 3 : 2
    for (let i = 0; i < sheds; i++) {
      const width = 4.1 + random() * 1.39
      const x = side * (15.4 + i * 5.74),
        s = 65.6 + random() * 3.85
      const h = 3.23 + random() * 1.6
      const base = 1.93
      const wall = i % 2 ? 'paint' : 'brick'
      timber(wall, [x, base + h / 2, -s], [width, h, 8.6])
      timber('wood', [x, base - 0.24, -s], [width + 0.45, 0.51, 8.98])
      for (let k = 0; k < 5; k++)
        timber('wood', [x + side * width * 0.45, 0.27, -s + 4.05 - 1.98 * k], [0.39, 3.48, 0.41])
      for (const sign of [-1, 1]) {
        timber('wood', [x + sign * width * 0.44, 0.4, -s + 4.1], [0.38, 4, 0.37])
        timber(
          i === 2 ? 'roof' : 'navy',
          [x + sign * width * 0.25, base + h + 0.113 * width, -s],
          [0.62 * width, 0.18, 9.1],
          -sign * 0.46,
        )
        timber(
          'cloth',
          [x + sign * width * 0.25, base + h + 0.113 * width, -s + 4.54],
          [0.62 * width, 0.144, 0.23],
          -sign * 0.46,
        )
        timber('cloth', [x + sign * width * 0.49, base + h / 2, -s + 4.35], [0.14, h, 0.12])
        timber('glass', [x + sign * width * 0.21, base + h * 0.51, -s + 4.36], [1.17, 1.45, 0.14])
        timber('wood', [x + sign * width * 0.21, base + h * 0.51, -s + 4.44], [1.19, 0.091, 0.061])
      }
      layer(wall).tri(
        [x - width / 2, base + h, -s + 4.3],
        [x + width / 2, base + h, -s + 4.3],
        [x, base + h + width * 0.235, -s + 4.3],
      )
      timber('steel', [x + 1.19, base + h + 0.76, -s + 1.53], [0.57, 2.27, 0.62])
      timber('smoke', [x + 1.19, base + h + 1.85, -s + 1.53], [0.71, 0.21, 0.74])
    }
  }
  // A loading derrick and two tension cables break the skyline.
  const foot: Vec3 = [-15.5, 1.48, -55.1],
    pivot: Vec3 = [-15.5, 10.7, -55.1],
    end: Vec3 = [-22, 8.93, -52.1]
  line('steel', foot, pivot, 0.34)
  line('enamel', [-15.5, 4.66, -55.1], end, 0.43)
  line('ink', end, pivot, 0.078)
  line('ink', [-12.5, 1.6, -55.1], pivot, 0.092)
  line('ink', end, [-22, 4.23, -52.1], 0.064)
  timber('enamel', [-22, 4.13, -52.1], [0.42, 0.52, 0.31])
  // Distant conifers. Vary the treeline with elevation and leave bare runnels.
  const trees = layer('fir')
  for (let i = 0; i < 2700; i++) {
    const x = (random() - 0.5) * 236
    const s = 25 + random() * 157
    const y = ground(x, s)
    if (
      y < 0.11 ||
      y > 30 ||
      (Math.abs(x) < 33 && s < 93) ||
      Math.sin(0.11 * x + 0.132 * s) + random() < -0.13
    )
      continue
    const h = 1.4 + random() * 4.77
    const t = 0.24 + 0.72 * random()
    const lean = (random() - 0.5) * 0.43
    for (let k = 0; k < 4; k++) {
      const top = 1 - k * 0.171
      const radius = h * (0.073 + 0.036 * k)
      for (let j = 0; j < 3; j++) {
        const a = j * 2.092 + random() * 0.65
        const r = radius * (0.64 + random() * 0.45)
        const dx = r * Math.cos(a),
          dz = r * Math.sin(a)
        trees.tri(
          [x - dx, y + h * (top - 0.35 - random() * 0.113), -s - dz],
          [x + dx, y + h * (top - 0.42 - random() * 0.105), -s + dz],
          [x + lean * top, y + h * top, -s],
          [t * 0.71, t, t * 0.86],
          true,
        )
      }
    }
  }
  const meshes = [],
    instances: Instance[] = []
  for (const [name, batch] of batches) {
    const mesh = batch.build()
    meshes.push(mesh)
    instances.push(obj(mesh.id, mesh.id, name, [0, 0, 0]))
  }
  return { meshes, instances }
}
