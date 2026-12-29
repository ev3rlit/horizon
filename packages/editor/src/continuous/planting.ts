/** A site-specific planting plan. All positions are in atrium metres, with Y up. */
import * as T from 'three/webgpu'
import type { RegisterSurfaces, Surface } from './surfaces'

const point = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
const up = point(0, 1, 0)
const step = 2.399963229728653
const sin = Math.sin,
  cos = Math.cos

// A longitudinal ridge, satin veins and irregular mottling. The same UV space
// applies to a leaflet a few centimetres long and to a metre-wide split leaf.
function venation(split = false) {
  const w = 128,
    h = 256,
    pixels = new Uint8Array(w * h * 4)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const u = (i / (w - 1)) * 2 - 1,
        x = Math.abs(u),
        v = j / (h - 1)
      const branch = sin(26 * (v - 0.19 * x + 0.055 * x * x) + u * 0.28)
      const secondary = sin(187 * (v - 0.19 * x + 0.055 * x * x) + u * 0.57)
      const vein = Math.pow(Math.abs(branch), 29) * (1 - x)
      const mottling = sin(27 * u + sin(21 * v)) * cos(33 * v + sin(u * 19)) * sin(14 * u - 17 * v)
      const tone =
        172 + 30 * v + 13 * branch + 9 * secondary + 32 * vein + 17 * mottling + (x < 0.024 ? 55 : 0)
      const at = 4 * (j * w + i)
      pixels[at] = Math.min(255, tone + 4)
      pixels[at + 1] = Math.min(255, tone + 10)
      pixels[at + 2] = Math.min(255, tone - 11)
      // Fenestrations follow the vein direction on mature leaves only.
      const channel = v - x * 0.16 + (u > 0 ? 0.043 : 0)
      const hole =
        split &&
        channel > 0.21 &&
        channel < 0.71 &&
        (((channel % 0.125) - 0.06) / 0.023) ** 2 + ((x - 0.17) / 0.067) ** 2 < 1
      pixels[at + 3] = hole ? 0 : 255
    }
  const map = new T.DataTexture(pixels, w, h)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

// Leaves grow along +Y. The centre vein is proud of the two folded halves.
// Alternating notches split the lobes physically, including in the shadow pass.
function blade(rows: number, arc: number, split = false) {
  const xyz: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const cols = split ? 7 : 3
  for (let row = 0; row <= rows; row++) {
    const t = row / rows
    const section = Math.pow(Math.max(0.0001, sin(Math.PI * t)), split ? 0.57 : 0.73)
    for (let i = 0; i < cols; i++) {
      const s = (2 * i) / (cols - 1) - 1
      const a = Math.abs(s)
      const cut = Math.abs(((row + (s > 0 ? 10 : 6)) % 12) - 6)
      const lobe = split && row >= 6 && row < rows - 4 ? 1 - 0.69 * Math.exp(-cut * 0.96) : 1
      const width = section * (split ? 1.18 - t * 0.48 : 1) * lobe
      const u = s * width
      xyz.push(
        0.5 * u + 0.037 * sin(t * 5) * t,
        t + (split ? 0.28 : 0.035) * a * width * (t - 0.18),
        arc * sin(t * Math.PI) - a * width * (split ? 0.115 : 0.055) + u * 0.037 * sin(7 * t),
      )
      uv.push(0.5 + 0.5 * u, t)
      if (i > 0 && row > 0) {
        const k = row * cols + i
        index.push(k - cols - 1, k - cols, k, k - cols - 1, k, k - 1)
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

type Stamp = { matrix: T.Matrix4; color: T.Color; target: Surface }
type Batch = { geometry: T.BufferGeometry; material: T.Material; items: Stamp[] }

// Follow the seeded plant's own growth hierarchy. A new batch order or
// a material change must not reassign a comment to a neighbouring leaf.
function plant(id: string, label: string): Surface {
  return { id: 'atrium.plant.' + id, label }
}

export function plantAtrium(parent: T.Group, register: RegisterSurfaces): () => void {
  const plants = new T.Group()
  plants.name = 'Atrium · living wall, olive and understory'
  parent.add(plants)
  let seed = 18737
  const unit = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const between = (a: number, b: number) => a + (b - a) * unit()
  const jitter = (s: number) => between(-s, s)
  const map = venation()
  const leaf = new T.MeshStandardMaterial({
    map,
    roughness: 0.73,
    side: T.DoubleSide,
    emissive: 0x061105,
  })
  const wood = new T.MeshStandardMaterial({ roughness: 0.96 })
  const batches: Batch[] = []
  const group = (geometry: T.BufferGeometry, material: T.Material = leaf) => {
    const batch: Batch = { geometry, material, items: [] }
    batches.push(batch)
    return batch
  }
  const leaflet = group(blade(3, 0.09))
  const lance = group(blade(6, 0.18))
  const broad = leaf.clone()
  broad.map = venation(true)
  broad.alphaTest = 0.5
  broad.roughness = 0.54
  const split = group(blade(60, 0.18, true), broad)
  const branch = group(new T.CylinderGeometry(0.79, 1, 1, 7), wood)
  const petiole = group(new T.CylinderGeometry(0.72, 1, 1, 4, 1, true), wood)
  const green = [0x1d5533, 0x336c39, 0x387946, 0x568434, 0x7b9845, 0xa0ae50]
  function tint(light: number) {
    const p = Math.max(0, Math.min(green.length - 1.001, light * (green.length - 1)))
    const i = Math.floor(p)
    return new T.Color(green[i]).lerp(new T.Color(green[i + 1]), p - i)
  }
  function sprout(
    target: Surface,
    type: Batch,
    base: T.Vector3,
    delta: T.Vector3,
    width: number,
    light: number,
    normal: T.Vector3,
  ) {
    const length = delta.length()
    const y = delta.clone().normalize()
    const x = y.clone().cross(normal).normalize()
    const z = x.clone().cross(y)
    const matrix = new T.Matrix4().makeBasis(
      x.multiplyScalar(width),
      y.multiplyScalar(length),
      z.multiplyScalar(length),
    )
    matrix.setPosition(base)
    type.items.push({ matrix, color: tint(light), target })
  }
  function stalk(target: Surface, a: T.Vector3, b: T.Vector3, r: number, color = 0x67533b) {
    const vec = b.clone().sub(a)
    const center = a.clone().lerp(b, 0.5)
    const length = vec.length()
    const q = new T.Quaternion().setFromUnitVectors(up, vec.normalize())
    const matrix = new T.Matrix4().compose(center, q, point(r, length + r * 0.54, r))
    const batch = r > 0.019 ? branch : petiole
    batch.items.push({ matrix, color: new T.Color(color), target })
  }

  // Paired pinnae follow the derivative of a drooping frond, decreasing in
  // size near the tip. A few exposed rachises catch the skylight.
  function fern(
    id: string,
    area: string,
    base: T.Vector3,
    advance: T.Vector3,
    rise: number,
    light: number,
    count: number,
  ) {
    const side = point(-advance.z, 0, advance.x).normalize()
    const at = (t: number) =>
      base
        .clone()
        .addScaledVector(advance, t)
        .addScaledVector(up, 4 * t * (1 - t) * rise)
    const size = advance.length()
    let root = base
    for (let i = 1; i <= 5; i++) {
      const next = at(i / 5)
      stalk(plant(id + '.axis.' + i, area + ' 고사리 잎자루'), root, next, 0.0055 * size, 0x749040)
      root = next
    }
    for (let i = 0; i < count; i++) {
      const t = 0.1 + (0.85 * i) / count
      const forward = at(t + 0.015)
        .sub(at(t))
        .normalize()
      const length = size * (0.05 + 0.125 * sin(t * Math.PI)) * (1.14 - 0.46 * t)
      for (const sign of [-1, 1]) {
        const delta = forward
          .clone()
          .multiplyScalar(length * (0.42 + t * 0.5))
          .addScaledVector(side, sign * length)
        delta.y += jitter(0.18) * length
        sprout(
          plant(id + '.leaf.' + (i + 1) + (sign > 0 ? '.right' : '.left'), area + ' 고사리 잎'),
          leaflet,
          at(t + (sign === 1 ? 0.012 : 0)),
          delta,
          length * 0.37,
          light + 0.23 * t + jitter(0.06),
          point(-0.12, 1, 0.27),
        )
      }
    }
  }

  // Staggered root pockets cover the wall from the floor plinth to the soffit.
  const felt = new T.Mesh(
    new T.PlaneGeometry(13.1, 8.8),
    new T.MeshStandardMaterial({ color: 0x163324, roughness: 1 }),
  )
  felt.position.set(8.695, 5.4, -2.95)
  felt.rotation.y = -Math.PI / 2
  felt.receiveShadow = true
  plants.add(felt)
  register(felt, [plant('wall.back', '수직 정원 식재판')])
  for (let row = 0; row < 23; row++)
    for (let col = 0; col < 35; col++) {
      const pocket = 'wall.' + (row + 1) + '.' + (col + 1)
      const z = -9.37 + (col + (row % 2) * 0.45) * 0.37 + jitter(0.09)
      const y = 1.14 + row * 0.384 + jitter(0.08)
      const base = point(8.66, y, z)
      const tone = 0.37 + 0.17 * sin(z * 1.74 + sin(y)) + 0.15 * sin(y * 2.6 + z * 0.87) + jitter(0.08)
      const reach = 0.27 + 0.1 * sin(y * 1.26 - z * 1.9)
      for (let j = 0; j < 7; j++) {
        const a = j * step + sin(z * 4 + y)
        const r = between(0.24, 0.46)
        const dy = sin(a) * r - 0.1
        sprout(
          plant(pocket + '.leaf.' + (j + 1), '수직 정원 잎'),
          lance,
          base,
          point(-reach * between(0.46, 1.35), dy, r * cos(a)),
          r * between(0.36, 0.74),
          tone + jitter(0.12) + 0.28 * dy,
          point(-1, between(0.1, 0.85), jitter(0.7)),
        )
      }
      if (unit() < 0.19)
        fern(
          pocket + '.fern',
          '수직 정원',
          base,
          point(-between(0.36, 0.76), -between(0.25, 0.65), jitter(0.44)),
          0.17,
          tone + 0.06,
          8,
        )
    }
  for (let i = 0; i < 42; i++) {
    const z = between(-9.38, 3.52),
      y = between(3.3, 9.6)
    let tip = point(8.25, y, z)
    const n = 9 + Math.floor(unit() * 14)
    for (let k = 1; k <= n; k++) {
      const next = point(8.16 + 0.09 * cos(k * 0.58), y - 0.109 * k, z + 0.13 * sin(k * 0.45))
      const vine = 'wall.vine.' + (i + 1) + '.' + k
      stalk(plant(vine + '.stem', '수직 정원 덩굴 줄기'), tip, next, 0.007, 0x52692f)
      sprout(
        plant(vine + '.leaf', '수직 정원 덩굴 잎'),
        lance,
        next,
        point(-0.12, -0.16, (k % 2 ? 1 : -1) * between(0.07, 0.2)),
        0.13,
        0.48 + jitter(0.15) + (0.3 * k) / n,
        point(-1, 0.45, 0.36),
      )
      tip = next
    }
  }

  // The olive's trunk forks at different heights. Branches share actual joints
  // and their twig tips carry small, light-catching pairs of lanceolate leaves.
  function twigs(id: string, a: T.Vector3, b: T.Vector3, light: number) {
    const vec = b.clone().sub(a)
    stalk(plant(id, '올리브나무 가지'), a, b, 0.017, 0x564832)
    for (let i = 0; i < 6; i++) {
      const base = a.clone().addScaledVector(vec, 0.12 + i * 0.17)
      const turn = step * i + between(-0.4, 0.4)
      const len = between(0.23, 0.51)
      const twig = point(len * cos(turn), between(0.1, 0.42), len * sin(turn))
      const twigId = id + '.twig.' + (i + 1)
      stalk(plant(twigId, '올리브나무 잔가지'), base, base.clone().add(twig), 0.005, 0x746a3e)
      for (let j = 0; j < 8; j++) {
        const azimuth = turn + j * step
        const extent = between(0.128, 0.25)
        const delta = point(cos(azimuth) * extent, jitter(0.095) + 0.036, sin(azimuth) * extent)
        sprout(
          plant(twigId + '.leaf.' + (j + 1), '올리브나무 잎'),
          leaflet,
          base.clone().addScaledVector(twig, 0.06 + 0.132 * j),
          delta,
          extent * between(0.28, 0.47),
          light + jitter(0.21) + 0.018 * j,
          point(jitter(0.31), 1, between(-0.34, 0.92)),
        )
      }
    }
  }
  function bough(key: string, nodes: T.Vector3[], radius: number) {
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1],
        b = nodes[i]
      const id = 'olive.' + key + '.' + i
      stalk(
        plant(id, '올리브나무 큰가지'),
        a,
        b,
        radius * Math.pow(0.77, i - 1),
        i % 2 ? 0x655544 : 0x685846,
      )
      if (i >= nodes.length - 2) {
        for (let j = 0; j < 6; j++) {
          const angle = j * step + i
          const base = a.clone().lerp(b, 0.1 + 0.175 * j)
          const offset = point(0.64 * cos(angle), between(0.28, 0.88), 0.6 * sin(angle))
          twigs(id + '.branch.' + (j + 1), base, base.clone().add(offset), 0.39 + (0.18 * j) / 6)
        }
      }
    }
  }
  const foot = point(-6.94, 4.63, -4.14)
  const elbow = point(-6.68, 5.78, -4.06)
  const fork = point(-6.87, 6.47, -4.22)
  const crown = point(-6.2, 7.36, -4.45)
  stalk(plant('olive.trunk.base', '올리브나무 밑동'), foot, elbow, 0.186)
  stalk(plant('olive.trunk.middle', '올리브나무 줄기'), elbow, fork, 0.158)
  stalk(plant('olive.trunk.top', '올리브나무 윗줄기'), fork, crown, 0.122)
  bough(
    'east',
    [crown, point(-5.43, 7.69, -4.35), point(-4.88, 8.22, -4.23), point(-4.68, 8.62, -4.12)],
    0.092,
  )
  bough(
    'crown',
    [crown, point(-6.11, 8.38, -4.68), point(-6.33, 9.11, -5.02), point(-5.73, 9.73, -5.08)],
    0.098,
  )
  bough(
    'west',
    [elbow, point(-7.47, 6.69, -3.83), point(-7.79, 7.27, -3.67), point(-7.7, 8.03, -3.76)],
    0.11,
  )
  bough(
    'rear',
    [fork, point(-7.37, 7.67, -4.8), point(-7.49, 8.54, -4.78), point(-7.8, 9.11, -4.42)],
    0.093,
  )
  bough(
    'front',
    [fork, point(-6.49, 6.92, -3.65), point(-5.86, 7.11, -3.34), point(-5.33, 7.21, -3.16)],
    0.067,
  )
  bough(
    'base',
    [foot, point(-7.41, 5.39, -4.16), point(-7.39, 6.16, -4.26), point(-7.87, 6.43, -4.58)],
    0.075,
  )

  // Overlapping ground cover, fern rosettes and split-leaf philodendrons.
  function groundCover(
    key: string,
    area: string,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
  ) {
    for (let i = 0; i < 51; i++) {
      const id = key + '.clump.' + (i + 1)
      const base = point(x + unit() * w, y, z + unit() * d)
      for (let j = 0; j < 8; j++) {
        const angle = j * step + i
        const r = between(0.18, 0.58)
        sprout(
          plant(id + '.leaf.' + (j + 1), area + ' 지피식물 잎'),
          lance,
          base,
          point(r * cos(angle), between(0.09, 0.55), r * sin(angle)),
          between(0.058, 0.19),
          between(0.26, 0.75),
          point(0, 1, 0.28),
        )
      }
      if (i % 4 === 0)
        for (let j = 0; j < 5; j++) {
          const angle = step * j + i
          fern(
            id + '.fern.' + (j + 1),
            area,
            base,
            point(0.73 * cos(angle), between(0.19, 0.51), 0.73 * sin(angle)),
            between(0.22, 0.52),
            between(0.31, 0.65),
            12,
          )
        }
    }
  }
  groundCover('east', '동측 화단', 5.38, 0.8, 4.26, 2.94, 2.02)
  groundCover('west', '서측 화단', -8.49, 4.65, -4.93, 2.85, 1.4)
  function monstera(
    key: string,
    base: T.Vector3,
    start: T.Vector3,
    tip: T.Vector3,
    width: number,
    tone: number,
  ) {
    const joint = base.clone().lerp(start, 0.57).addScaledVector(up, 0.19)
    const id = 'east.monstera.' + key
    stalk(plant(id + '.base', '몬스테라 줄기'), base, joint, 0.022, 0x507139)
    stalk(plant(id + '.stem', '몬스테라 잎자루'), joint, start, 0.017, 0x698338)
    sprout(
      plant(id + '.leaf', '몬스테라 잎'),
      split,
      start,
      tip.clone().sub(start),
      width,
      tone,
      point(-0.35, 0.81, 0.88),
    )
  }
  for (let i = 0; i < 24; i++) {
    const angle = step * i
    const base = point(between(5.59, 7.96), 0.8, between(4.39, 5.92))
    const start = base.clone().add(point(0.61 * cos(angle), between(0.63, 1.6), 0.57 * sin(angle)))
    monstera(
      'bed.' + (i + 1),
      base,
      start,
      start.clone().add(point(0.84 * cos(angle), between(-0.65, 0.35), 0.77 * sin(angle))),
      between(0.42, 0.91),
      between(0.25, 0.69),
    )
  }
  for (const [i, [x, y, z, tx, ty, tz, w]] of [
    [4.56, 1.92, 4.46, 3.34, 1.32, 4.04, 0.97],
    [4.72, 2.31, 4.32, 3.92, 2.45, 3.76, 0.89],
    [4.68, 1.55, 4.86, 3.71, 1.22, 5.18, 0.92],
    [4.75, 2.13, 5.22, 3.92, 1.92, 5.43, 0.74],
  ].entries()) {
    monstera(
      'front.' + (i + 1),
      point(5.61, 0.8, 4.82),
      point(x, y, z),
      point(tx, ty, tz),
      w,
      between(0.34, 0.66),
    )
  }

  // Append after the interior so existing seeded leaf anchors do not move.
  for (const [key, x, z, height] of [
    ['court.east', 4.35, 19.5, 1.74],
    ['court.west', -5.18, 20.6, 2.16],
  ] as const) {
    const joint = point(x + 0.19, height, z)
    stalk(plant(key + '.trunk', '중정 올리브나무 줄기'), point(x, 0.48, z + 0.14), joint, 0.17)
    for (let i = 0; i < 5; i++) {
      const angle = i * step
      const tip = point(cos(angle), 0, sin(angle)).multiplyScalar(between(1.26, 2.1))
      const rise = between(1.1, 2.45)
      const branch = (t: number, h: number) =>
        joint
          .clone()
          .addScaledVector(tip, t)
          .addScaledVector(up, h * rise)
      bough(key + '.' + i, [joint, branch(0.46, 0.53), branch(0.64, 0.92), branch(1, 1)], 0.091)
    }
    groundCover(key, '중정 화단', x > 0 ? 2.54 : -7.96, 0.48, 18.4, 5.42, 3.2)
  }

  const draws: T.InstancedMesh[] = []
  for (const { geometry, material, items } of batches) {
    const mesh = new T.InstancedMesh(geometry, material, items.length)
    items.forEach(({ matrix, color }, index) => {
      mesh.setMatrixAt(index, matrix)
      mesh.setColorAt(index, color)
    })
    mesh.castShadow = true
    mesh.receiveShadow = true
    draws.push(mesh)
    plants.add(mesh)
    register(
      mesh,
      items.map(({ target }) => target),
    )
  }
  return () => {
    parent.remove(plants)
    for (const mesh of draws) mesh.dispose()
    for (const batch of batches) batch.geometry.dispose()
    for (const resource of [map, leaf, broad.map, broad, wood, felt.geometry, felt.material])
      resource?.dispose()
  }
}
