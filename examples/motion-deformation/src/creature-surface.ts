import * as T from 'three'
import type { Vec3 } from 'everlight-engine/spatial'
import type { AnimalFrame } from './creature-motion'
import type { Overlays } from './types'

const russet = 0xb54d27,
  amber = 0xea8241,
  cream = 0xffedcb,
  black = 0x302326,
  panda = 0x64372b
const coal = 0x161d23,
  silk = 0xfffbe4,
  teal = 0x137f7c
const color = (n: number) => new T.Color(n)
const v = (p: Vec3) => new T.Vector3(...p)
const mix = (a: Vec3, b: Vec3, w: number): Vec3 => [
  a[0] + (b[0] - a[0]) * w,
  a[1] + (b[1] - a[1]) * w,
  a[2] + (b[2] - a[2]) * w,
]
const finish = (g: T.BufferGeometry, mat: T.Material, name: string, key?: string) => {
  const m = new T.Mesh(g, mat)
  m.name = name
  m.castShadow = m.receiveShadow = true
  if (key) m.userData.control = key
  return m
}

// Bake the small surface details in their parent frame. One material per animal,
// with a single indexed draw per rigid part including paws, eye patches and pads.
function sculpt(mat: T.Material, name: string, key?: string) {
  const xyz: number[] = [],
    rgb: number[] = [],
    index: number[] = []
  function lobe(shade: number, p: Vec3, s: Vec3, zAngle = 0, xAngle = 0, taper = 0) {
    const base = xyz.length / 3
    const c = color(shade),
      q = new T.Quaternion().setFromEuler(new T.Euler(xAngle, 0, zAngle))
    const centre = v(p),
      g = new T.SphereGeometry(1, s[0] > 0.125 ? 20 : 12, s[0] > 0.125 ? 14 : 9)
    const point = new T.Vector3()
    for (let i = 0; i < g.attributes.position.count; i++) {
      point.fromBufferAttribute(g.attributes.position, i)
      const narrow = 1 - point.y * taper
      point
        .set(point.x * s[0] * narrow, point.y * s[1], point.z * s[2] * narrow)
        .applyQuaternion(q)
        .add(centre)
      xyz.push(point.x, point.y, point.z)
      rgb.push(c.r, c.g, c.b)
    }
    for (const k of g.index!.array) index.push(k + base)
    g.dispose()
  }
  function bake() {
    const g = new T.BufferGeometry()
    g.setIndex(index)
    g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
    g.computeVertexNormals()
    return finish(g, mat, name, key)
  }
  return { lobe, bake }
}

function head(mat: T.Material) {
  const { lobe, bake } = sculpt(mat, '머리 · 시선과 코')
  lobe(amber, [0.014, 0.025, 0], [0.266, 0.243, 0.257], -0.09)
  lobe(russet, [-0.094, -0.02, 0], [0.184, 0.209, 0.255])
  for (const side of [-1, 1]) {
    lobe(cream, [-0.087, 0.193, side * 0.191], [0.101, 0.161, 0.114], 0.19, side * 0.42, 0.46)
    lobe(black, [-0.037, 0.201, side * 0.208], [0.072, 0.128, 0.09], 0.21, side * 0.42, 0.44)
    lobe(0xb06150, [-0.008, 0.211, side * 0.216], [0.047, 0.097, 0.064], 0.22, side * 0.42, 0.37)
    lobe(cream, [0.006, -0.062, side * 0.175], [0.201, 0.135, 0.109], 0.29, 0, -0.13)
    lobe(cream, [-0.076, -0.095, side * 0.183], [0.129, 0.088, 0.102], 0.55, 0, -0.5)
    lobe(russet, [0.082, 0.012, side * 0.183], [0.137, 0.112, 0.084], 0.16)
    lobe(panda, [0.165, 0.006, side * 0.159], [0.089, 0.097, 0.067], -0.38)
    lobe(cream, [0.153, 0.105, side * 0.17], [0.076, 0.044, 0.046], -0.28)
    lobe(black, [0.208, 0.03, side * 0.169], [0.055, 0.06, 0.041], 0.18)
    lobe(0x7c492a, [0.23, 0.032, side * 0.177], [0.04, 0.044, 0.034])
    lobe(0x12161b, [0.244, 0.035, side * 0.184], [0.031, 0.039, 0.028])
    lobe(silk, [0.26, 0.054, side * 0.2], [0.012, 0.015, 0.011])
    lobe(cream, [0.225, -0.057, side * 0.077], [0.109, 0.073, 0.094], -0.22)
    lobe(black, [0.246, -0.113, side * 0.026], [0.065, 0.018, 0.046], -0.028)
  }
  lobe(cream, [0.243, -0.117, 0], [0.076, 0.032, 0.085], 0.12)
  lobe(cream, [0.256, -0.032, 0], [0.083, 0.056, 0.091])
  lobe(coal, [0.328, -0.026, 0], [0.046, 0.036, 0.056], -0.13, 0, -0.34)
  lobe(0x756760, [0.354, -0.006, 0.009], [0.009, 0.006, 0.024])
  return bake()
}
function paw(mat: T.Material, key: string) {
  const { lobe, bake } = sculpt(mat, '발바닥 · ' + key, key === 'L0' ? 'slide' : 'length')
  lobe(black, [-0.015, 0.065, 0], [0.101, 0.066, 0.083])
  lobe(0x16161a, [0.004, 0.018, 0], [0.093, 0.018, 0.072])
  for (let i = -1; i <= 1; i++) {
    const x = i === 0 ? 0.091 : 0.075
    lobe(panda, [x, 0.042, i * 0.052], [0.061, 0.043, 0.035])
    lobe(cream, [x + 0.045, 0.028, i * 0.052], [0.025, 0.017, 0.014])
    lobe(black, [x, 0.013, i * 0.052], [0.039, 0.013, 0.032])
  }
  lobe(cream, [0.032, 0.088, 0], [0.015, 0.017, 0.075])
  return bake()
}

type Section = readonly [Vec3, number, number?]
/** Swept, continuous elliptical skin. Section origins follow bones rather than
 * pivoted capsules. One persistent buffer also feeds surface inspection. */
function sweep(
  material: T.Material,
  name: string,
  count: number,
  shade: (i: number, dy: number) => number,
  key?: string,
) {
  const sides = 16,
    g = new T.BufferGeometry()
  const a = new T.BufferAttribute(new Float32Array(sides * count * 3), 3).setUsage(T.DynamicDrawUsage)
  const b = new T.BufferAttribute(new Float32Array(sides * count * 3), 3).setUsage(T.DynamicDrawUsage)
  const c = new T.BufferAttribute(new Float32Array(sides * count * 3), 3)
  const rings = Array.from({ length: sides }, (_, i) => [
    Math.cos((i * Math.PI) / 8),
    Math.sin((i * Math.PI) / 8),
  ])
  const indices: number[] = []
  for (let j = 0; j < count; j++)
    for (let k = 0; k < sides; k++) {
      const n = j * sides + k,
        m = j * sides + ((k + 1) % sides)
      if (j + 1 < count) indices.push(n, m, n + sides, m, m + sides, n + sides)
      const col = color(shade(j, rings[k][0]))
      c.setXYZ(n, col.r, col.g, col.b)
    }
  g.setAttribute('position', a)
  g.setAttribute('normal', b)
  g.setAttribute('color', c)
  g.setIndex(indices)
  const mesh = finish(g, material, name, key)
  const direction = new T.Vector3(),
    up = new T.Vector3(),
    cross = new T.Vector3(),
    normal = new T.Vector3()
  const delta = new T.Vector3()
  function set(sections: Section[]) {
    if (count !== sections.length) throw RangeError('surface.sections')
    for (let i = 0; i < count; i++) {
      const [p, r, w = r] = sections[i],
        left = sections[Math.max(0, i - 1)],
        right = sections[Math.min(count - 1, i + 1)]
      direction.set(...right[0]).sub(delta.set(...left[0]))
      const slope = (left[1] - right[1]) / Math.max(1e-5, direction.length())
      direction.normalize()
      up.set(0, 0, 1).cross(direction).normalize()
      cross.copy(direction).cross(up)
      for (let j = 0; j < sides; j++) {
        const [y, z] = rings[j],
          n = i * sides + j
        delta
          .copy(up)
          .multiplyScalar(r * y)
          .addScaledVector(cross, w * z)
        a.setXYZ(n, p[0] + delta.x, p[1] + delta.y, p[2] + delta.z)
        normal
          .copy(up)
          .multiplyScalar(y)
          .addScaledVector(cross, (r * z) / w)
          .addScaledVector(direction, slope)
          .normalize()
        b.setXYZ(n, normal.x, normal.y, normal.z)
      }
    }
    a.needsUpdate = b.needsUpdate = true
    g.computeBoundingSphere()
  }
  return { mesh, set }
}

function line(parent: T.Group, name: string, shade: number) {
  const positions = new T.BufferAttribute(new Float32Array(3 * 240), 3)
  const g = new T.BufferGeometry()
  g.setAttribute('position', positions)
  const obj = new T.LineSegments(
    g,
    new T.LineBasicMaterial({ color: shade, depthTest: false, depthWrite: false }),
  )
  obj.frustumCulled = false
  obj.renderOrder = 32
  obj.name = name
  obj.raycast = () => {}
  parent.add(obj)
  return (points: Vec3[]) => {
    obj.visible = !!points.length
    points.forEach((p, i) => positions.setXYZ(i, ...p))
    positions.needsUpdate = true
    g.setDrawRange(0, points.length)
  }
}

export function createSkin() {
  const root = new T.Group(),
    torso = new T.Group(),
    back = new T.Group(),
    tip = new T.Group()
  root.name = '산솔 · 다족 체형'
  const fur = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.89 })
  const mask = head(fur)
  const trunk = sweep(
    fur,
    '등 · 척추',
    11,
    (i, y) => (y < -0.36 ? (i > 7 ? cream : panda) : i >= 9 ? russet : y > 0.5 ? amber : russet),
    'spine',
  )
  const tail = sweep(
    fur,
    '꼬리 · 마디',
    29,
    (i) => (i >= 25 ? cream : Math.floor((i + 1) / 4) % 2 ? 0x8a3d2c : amber),
    'tail',
  )
  const bib = sculpt(fur, '목 · 가슴')
  bib.lobe(panda, [0.412, 0.019, 0], [0.258, 0.289, 0.231])
  bib.lobe(russet, [0.48, 0.132, 0], [0.227, 0.255, 0.223], -0.49)
  bib.lobe(cream, [0.576, 0.114, 0], [0.134, 0.203, 0.184], 0.48)
  bib.lobe(teal, [0.493, 0.209, 0], [0.208, 0.052, 0.232], -0.54)
  bib.lobe(0xedb753, [0.665, 0.081, 0.023], [0.033, 0.056, 0.056], -0.53)
  torso.add(trunk.mesh, mask, bib.bake(), back)
  tip.name = '꼬리 끝 부착점'
  root.add(torso, tail.mesh, tip)
  const bones = line(root, '관절 축', 0x7bf5ff)
  const contacts = line(root, '지지 다각형', 0xfece4e)
  const chosen = line(root, '다음 발 목표', 0x4fffd2)
  const rejected = line(root, '사용할 수 없는 보조판', 0xff5143)
  const legs = Array.from({ length: 8 }, (_, i) => {
    const key = (i % 2 ? 'R' : 'L') + (i >> 1)
    const leg = sweep(
      fur,
      '관절 · ' + key,
      11,
      (j, y) => (j === 8 && i === 0 ? cream : j > 3 ? black : y < -0.45 ? panda : russet),
      'length',
    )
    const foot = paw(fur, key)
    root.add(leg.mesh, foot)
    return { leg, foot }
  })
  back.name = '등 부착점'
  back.position.set(0, 0.245, 0)
  function draw(s: AnimalFrame, overlay: Overlays, muscle: number, wind: number) {
    const { trunk: p, spine, time } = s
    fur.wireframe = overlay.surface
    torso.position.set(...p)
    torso.rotation.set(-s.roll, 0.042 * Math.sin(s.cycles * Math.PI * 2) * s.step, s.tilt)
    mask.position.set(0.615, 0.283 + 0.016 * Math.sin(time * 2.4 + s.step), 0.015)
    mask.rotation.set(
      -s.roll * 0.6,
      -0.26 + 0.096 * Math.sin(time * 1.1),
      -0.096 - 0.12 * (1 - s.progress) - s.tilt * 0.46,
    )
    const puff = 1 + 0.018 * Math.sin(time * 2.5)
    trunk.set([
      [[-0.635 * spine, 0.035, 0], 0.005],
      [[-0.594 * spine, 0.04, 0], 0.138, 0.127],
      [[-0.513 * spine, 0.042, 0], 0.211, 0.194],
      [[-0.398 * spine, 0.024, 0], 0.245, 0.216],
      [[-0.245 * spine, 0.035, 0], 0.212, 0.191],
      [[-0.115 * spine, 0.037, 0], 0.201, 0.191],
      [[0.062, 0.021, 0], 0.224 * puff, 0.208],
      [[0.205, 0.018, 0], 0.254 * puff, 0.218],
      [[0.365, 0.012, 0], 0.27, 0.219],
      [[0.508, 0.019, 0], 0.229, 0.19],
      [[0.623, 0.043, 0], 0.012],
    ])
    const axis: Vec3[] = []
    const a: Vec3 = [p[0] - 0.5 * spine, p[1] + 0.09 - 0.5 * s.tilt, p[2]]
    const b: Vec3 = [p[0] + 0.45, p[1] + 0.06 + 0.45 * s.tilt, p[2]]
    if (overlay.bones) axis.push(a, b, b, [b[0] + 0.25, b[1] + 0.22, b[2]])
    legs.forEach(({ leg, foot }, i) => {
      const f = s.feet[i]
      leg.mesh.visible = foot.visible = !!f
      if (!f) return
      const { hip: h, knee: k, ankle: r, paw: q } = f
      const wide =
        (s.legCount > 4 ? 0.85 : 1) * (1 + 0.22 * muscle * (1 - Math.min(1, (h[1] - r[1]) / 0.71)))
      const bulb: Vec3 = [h[0], h[1] + 0.115, h[2] * 0.87]
      leg.set([
        [bulb, 0.055],
        [h, 0.135 * wide, 0.112 * wide],
        [mix(h, k, 0.22), 0.144 * wide, 0.119 * wide],
        [mix(h, k, 0.5), 0.12 * wide, 0.093],
        [mix(h, k, 0.83), 0.086],
        [k, 0.078],
        [mix(k, r, 0.22), 0.072],
        [mix(k, r, 0.49), 0.062],
        [mix(k, r, 0.74), 0.058],
        [r, 0.056],
        [[q[0], q[1] + 0.046, q[2]], 0.04],
      ])
      foot.position.set(...q)
      foot.rotation.set(0, -f.side * 0.08, f.roll)
      if (overlay.bones) axis.push(mix(a, b, (h[0] - a[0]) / (b[0] - a[0])), h, h, k, k, r, r, q)
    })
    const knots: Vec3[] = [a]
    let last = a
    for (let i = 1; i <= s.tail; i++) {
      const u = i / s.tail,
        theta = -0.88 + 0.98 * u + 0.27 * Math.cos(time * 2.6 - 3 * u) + s.tilt * 0.6
      const yaw = 0.21 * Math.sin(time * 1.8 - 3 * u) + wind * u * 0.9
      const radius = 0.81 / s.tail
      const next: Vec3 = [
        last[0] - radius * Math.cos(theta) * Math.cos(yaw),
        last[1] + radius * Math.sin(theta),
        last[2] + radius * Math.sin(yaw) * Math.cos(theta),
      ]
      if (overlay.bones) axis.push(last, next)
      knots.push(next)
      last = next
    }
    tail.mesh.visible = tip.visible = !!s.tail
    tip.position.set(...last)
    if (s.tail)
      tail.set(
        Array.from({ length: 29 }, (_, i): Section => {
          const u = i / 28,
            z = u * s.tail,
            j = Math.min(s.tail - 1, Math.floor(z))
          return [
            mix(knots[j], knots[j + 1], z - j),
            i === 28 ? 0.003 : 0.081 + 0.057 * Math.sin(u * Math.PI) - 0.027 * u,
          ]
        }),
      )
    bones(axis)
    const markers: Vec3[] = []
    if (overlay.contacts) {
      for (const [i, q] of s.polygon.entries()) {
        const r = s.polygon[(i + 1) % s.polygon.length]
        markers.push([q[0], 0.035, q[1]], [r[0], 0.035, r[1]])
      }
      for (const f of s.feet.filter((f) => f.planted)) {
        const [x, y, z] = f.paw
        for (let k = 0; k < 12; k++) {
          const circle = (t: number): Vec3 => [
            x + 0.145 * Math.cos(t),
            y + 0.022,
            z + 0.109 * Math.sin(t),
          ]
          markers.push(circle((k * Math.PI) / 6), circle(((k + 1) * Math.PI) / 6))
        }
      }
      markers.push([p[0], 0.02, p[2]], p)
    }
    contacts(markers)
    const goal: Vec3[] = [],
      crosses: Vec3[] = []
    if (overlay.contacts && s.plates) {
      const [x, y, z] = s.target
      for (const sign of [-1, 1]) {
        goal.push(
          [x + sign * 0.15, y + 0.033, z],
          [x, y + 0.033, z + 0.13],
          [x + sign * 0.15, y + 0.033, z],
          [x, y + 0.033, z - 0.13],
        )
        if (!s.available) {
          const [cx, cy, cz] = s.candidate
          crosses.push(
            [cx - 0.11, cy + 0.03, cz - sign * 0.11],
            [cx + 0.11, cy + 0.03, cz + sign * 0.11],
          )
        }
      }
      // Dashed intent line comes from the same target used by IK.
      if (!s.feet[0].planted)
        for (let j = 0; j < 10; j++) {
          goal.push(mix(s.feet[0].paw, s.target, j / 10), mix(s.feet[0].paw, s.target, (j + 0.5) / 10))
        }
    }
    chosen(goal)
    rejected(crosses)
  }
  return { root, back, tip, draw }
}
