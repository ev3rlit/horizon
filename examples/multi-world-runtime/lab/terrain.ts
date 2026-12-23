import * as T from 'three'
import { Facets, random, tau } from '../geometry'
import { barrel, brass, cart, cottage, iron, log, mesh, oak, pine, timber } from './models'
import { sources, sites, tile, X, Z, width, depth } from './settlement'

const bend = (z: number) => -4 + 0.29 * Math.sin(z * 0.58) + 0.13 * Math.sin(z * 1.7)
export function scatter(scene: T.Scene, source: T.Mesh, items: number[][]) {
  const batch = new T.InstancedMesh(source.geometry, source.material, items.length)
  const m = new T.Object3D()
  items.forEach(([x, y, z, s, a], i) => {
    m.position.set(x, y, z)
    m.scale.setScalar(s)
    m.rotation.y = a
    m.updateMatrix()
    batch.setMatrixAt(i, m.matrix)
  })
  batch.castShadow = source.castShadow
  batch.receiveShadow = source.receiveShadow
  scene.add(batch)
  return batch
}
function ground(scene: T.Scene, rnd: () => number) {
  const sand = new Facets()
  for (let i = 0; i < 160; i++) {
    const z = i * 0.4 - 32
    for (const side of [-1, 1]) {
      const x = bend(z) + side * (1.64 + rnd() * 0.24)
      sand.gem(
        i % 4 === 0 ? '#dac294' : '#869397',
        [x, -0.14, z],
        [0.24 + rnd() * 0.4, 0.19 + rnd() * 0.25, 0.44 + rnd() * 0.26],
      )
      if (i % 5 === 0) sand.gem('#5e777b', [x - side * 0.53, -0.23, z], [0.3, 0.25, 0.24])
    }
  }
  scene.add(mesh(sand))
  const geo = new T.PlaneGeometry(82, 82, 224, 224).rotateX(-Math.PI / 2)
  const position = geo.attributes.position
  const color = new T.Color(),
    colors = []
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      z = position.getZ(i)
    const d = Math.abs(x - bend(z))
    const outside = Math.max(0, Math.abs(x) - 15, Math.abs(z) - 11)
    position.setY(
      i,
      d < 1.63
        ? -0.86
        : d < 2.05
          ? -0.22
          : -0.04 +
            rnd() * 0.035 +
            Math.min(4, outside * 0.14) * (1 + Math.sin(x * 0.35) * 0.37 + Math.cos(z * 0.4) * 0.25),
    )
    const tint = 0.27 * Math.sin(0.74 * x - z * 0.57) + 0.18 * Math.cos(z * 2 + x * 1.31) + rnd() * 0.33
    color.set(d < 2.44 ? '#dfb978' : x < -5 ? '#62944c' : '#99b954')
    if (z < -10 || x < -14) color.set('#577c46')
    color.lerp(new T.Color(tint > 0 ? '#d7d862' : '#39784a'), Math.abs(tint))
    if (d > 2.45 && Math.min(Math.abs(x), Math.abs(x - 8)) < 3 && z > -2 && z < 2)
      color.lerp(new T.Color('#cfab6c'), 0.58)
    colors.push(...color.toArray())
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  const land = new T.Mesh(geo, new T.MeshLambertMaterial({ vertexColors: true }))
  land.receiveShadow = true
  scene.add(land)
  const water = new T.Mesh(
    new T.PlaneGeometry(6, 82),
    new T.MeshPhongMaterial({ color: '#20aeb2', specular: '#46ddda', shininess: 5 }),
  )
  water.position.set(-4, -0.24, 0)
  water.rotation.x = -Math.PI / 2
  water.receiveShadow = true
  scene.add(water)
  const flow = new Facets()
  for (let i = 0; i < 200; i++) {
    const z = 40 * rnd() - 20
    flow.box(
      i % 3 ? '#76e2d4' : '#c5fdf3',
      [bend(z) + 2.6 * rnd() - 1.3, -0.226, z],
      [0.018 + 0.045 * rnd(), 0.01, 0.09 + 0.58 * rnd()],
      [0, 0.08, 0],
    )
  }
  const ripple = mesh(flow, false)
  scene.add(ripple)
  return ripple
}
function bridge(f: Facets) {
  for (let i = 0; i < 16; i++) {
    const x = -6.29 + i * 0.305
    f.box(i % 3 ? oak : '#c78a4e', [x, 0.015, 0], [0.289, 0.19, 1.9], [0, 0.014 * Math.cos(i), 0])
  }
  for (const side of [-1, 1]) {
    f.box(timber, [-4, -0.13, side * 0.81], [5, 0.27, 0.26])
    f.box(oak, [-4, 0.7, side * 0.91], [5.07, 0.115, 0.13])
    for (let k = 0; k < 5; k++) {
      const x = -6.37 + k * 1.185
      f.tube(timber, [x, 0.15, side * 0.9], 0.12, 0.15, 1.58, 8)
      f.tube('#d89c5e', [x, 0.94, side * 0.9], 0.115, 0.115, 0.04, 8)
      for (let i = 0; i < 3; i++)
        f.tube('#e7b777', [x, 0.5 + i * 0.06, side * 0.9], 0.145, 0.145, 0.05, 8)
    }
  }
}
function lamp(f: Facets, x: number, z: number) {
  f.tube(timber, [x, 0.85, z], 0.08, 0.12, 1.7, 7)
  f.tube(iron, [x, 1.65, z], 0.24, 0.19, 0.12, 6)
  f.tube('#ffeb8f', [x, 1.92, z], 0.25, 0.18, 0.47, 6)
  f.tube(iron, [x, 2.32, z], 0.035, 0.37, 0.37, 6)
  f.gem(brass, [x, 2.56, z], [0.072, 0.12, 0.072])
}
function tower(f: Facets, x: number, z: number) {
  for (let i = 0; i < 12; i++)
    f.tube(i % 3 === 2 ? '#948286' : '#bfaaa0', [x, 0.25 + i * 0.5, z], 1.38, 1.42, 0.5, 10)
  f.tube(timber, [x, 6, z], 1.72, 1.48, 0.41, 10)
  for (let j = 0; j < 8; j++) {
    const a = (j * tau) / 8
    f.box('#493f47', [x + Math.cos(a) * 1.36, 4.45, z + Math.sin(a) * 1.36], [0.24, 1.12, 0.21])
    f.box(timber, [x + Math.cos(a) * 1.49, 6.84, z + Math.sin(a) * 1.49], [0.22, 1.65, 0.22])
  }
  for (let j = 0; j < 4; j++)
    f.tube(
      ['#273b59', '#36516b', '#466380', '#527b94'][j],
      [x, 8.04 + j * 0.86, z],
      1.56 - j * 0.52,
      2.21 - j * 0.52,
      1.05,
      10,
    )
  f.tube(brass, [x, 11.34, z], 0.06, 0.08, 1.9)
  f.box('#c74434', [x + 0.84, 11.86, z], [1.7, 0.74, 0.08], [0, 0.18, 0.04])
}
function wildflowers(scene: T.Scene, rnd: () => number) {
  const pos: number[] = [],
    rgb: number[] = []
  const c = new T.Color()
  for (let i = 0; i < 16500; i++) {
    const x = rnd() * 41 - 20.5,
      z = rnd() * 28 - 14
    if (Math.abs(x - bend(z)) < 2.03) continue
    const w = 0.035 + rnd() * 0.06,
      h = 0.08 + rnd() * 0.21
    if (Math.abs(x - 2 * Math.round(x / 2)) < 0.74 && Math.abs(z - 2 * Math.round(z / 2)) < 0.74)
      continue
    c.set(['#4e8c3a', '#a6b940', '#8ba63d', '#aec94f'][i % 4])
    for (const a of [0, 1.57]) {
      pos.push(
        x - w * Math.cos(a),
        -0.05,
        z - w * Math.sin(a),
        x + w * Math.cos(a),
        -0.05,
        z + w * Math.sin(a),
        x + w,
        h,
        z,
      )
      for (const l of [0.6, 0.6, 1.42]) rgb.push(c.r * l, c.g * l, c.b * l)
    }
    if (i % 15 === 0) {
      c.set(['#ffceb7', '#ffbb22', '#ffefc0', '#e8beff'][i % 4])
      pos.push(x - 0.071, h - 0.07, z, x + 0.1, h - 0.05, z, x + 0.07, h + 0.1, z - 0.1)
      for (let j = 0; j < 3; j++) rgb.push(c.r, c.g, c.b)
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  scene.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })))
}

export function terrain(scene: T.Scene) {
  const rnd = random(882),
    ripple = ground(scene, rnd)
  const props = new Facets()
  bridge(props)
  for (const x of [-6.43, -1.57]) for (const z of [-1.05, 1.05]) lamp(props, x, z)
  for (const [x, z] of [
    [3.7, -0.9],
    [6.6, 2.8],
    [6.4, -4.64],
    [1.5, 7.2],
    [-10, 1.1],
  ])
    lamp(props, x, z)
  const shed = cottage(3, 1, true)
  shed.position.set(2, 0, -2.4)
  const home = cottage(3, 0)
  home.position.set(8, 0, -6)
  scene.add(shed, home)
  const wagon = cart()
  wagon.position.set(-8.4, 0, -6.6)
  wagon.rotation.y = -0.7
  scene.add(wagon)
  tower(props, 1, -14.5)
  tower(props, 17, -9.4)
  for (let k = 0; k < 13; k++) {
    const x = 3.2 + k
    props.box('#8b8281', [x, 1.5, -15], [0.96, 3, 1])
    props.box('#b8a397', [x, 3.3, -15], [0.64, 0.6, 1.06])
  }
  for (const [x, z] of [
    [-11, 7],
    [-13, -6],
    [7, -8.3],
    [9.8, -5],
    [0.85, -4],
    [13.2, 4],
  ]) {
    barrel(props, x, z)
    for (let i = 0; i < 6; i++)
      log(props, x - 1.22, 0.16 + (i % 2) * 0.29, z + Math.floor(i / 2) * 0.31, 1.45, 0.15)
  }
  for (const [x, z] of [
    [5, 10.66],
    [8, -8.81],
    [-13, 4.9],
    [2, 10.2],
    [-11, -8.9],
    [11, 8.7],
  ]) {
    for (let j = 0; j < 4; j++) props.box(timber, [x + j * 1.1, 0.52, z], [0.15, 1.1, 0.15])
    for (const y of [0.38, 0.82]) props.box(oak, [x + 1.65, y, z], [3.52, 0.14, 0.11])
  }
  const plant: number[][][] = [[], [], []]
  for (let i = 0; i < 420; i++) {
    const x = rnd() * 54 - 27,
      z = rnd() * 44 - 23
    if (Math.abs(bend(z) - x) < 2.35 || (Math.abs(x) < 15.6 && z > -11.4 && z < 11.9)) continue
    if (z > 10 && Math.abs(x) < 12 && rnd() > 0.18) continue
    const y = Math.max(0, Math.abs(x) - 15, Math.abs(z) - 11) * 0.12 - 0.4
    plant[i % 12 === 0 ? 2 : i % 2].push([x, y, z, 0.61 + rnd() * 0.77, rnd() * tau])
  }
  for (const [x, z] of [
    [-9, -9],
    [-12.8, -8],
    [-5.99, -6],
    [-13, 9],
    [-9, 6.9],
    [-6.9, 8.6],
    [-14, 2.8],
    [13, -8.8],
    [14.7, 6],
    [-1, -9.6],
    [-0.8, 10.7],
    [14, -3.8],
  ]) {
    plant[Math.abs(Math.floor(x)) % 3].push([x, -0.09, z, 0.68 + 0.36 * rnd(), rnd() * tau])
  }
  plant.forEach((places, i) => scatter(scene, pine(i), places))
  for (let i = 0; i < 165; i++) {
    const x = 50 * rnd() - 25,
      z = 38 * rnd() - 19
    if (Math.abs(x - bend(z)) < 2.2 || (Math.abs(x) < 15 && Math.abs(z) < 11)) continue
    const size = rnd() * 2 + 0.6
    props.gem(
      ['#6c7975', '#a3a298', '#81837e'][i % 3],
      [x, 0.15, z],
      [size, size * (z > 0 ? 0.58 : 1.25), size * 0.8],
      0,
      [0, rnd() * 5, 0],
    )
  }
  for (const { kind, at } of sources) {
    const x = X(at) * 2,
      z = Z(at) * 2
    if (kind === 1)
      props
        .tube(timber, [x - 0.48, 0.24, z - 0.34], 0.29, 0.38, 0.47, 9)
        .tube('#ebb978', [x - 0.48, 0.47, z - 0.34], 0.275, 0.275, 0.04, 9)
    if (kind === 2)
      for (let j = 0; j < 5; j++)
        props.gem(
          ['#5b6c76', '#9c9e98', '#859098'][j % 3],
          [x + rnd() * 1.6 - 0.8, rnd() * 0.66, z - 0.46 - rnd()],
          [0.92, 0.83, 0.91],
          0,
          [rnd(), rnd(), rnd()],
        )
    if (kind === 3)
      for (let j = 0; j < 6; j++)
        props.gem(
          j % 2 ? '#5b903d' : '#487634',
          [x + rnd() * 1.32 - 0.69, 0.35, z + 0.74 - rnd() * 0.58],
          [0.48, 0.56, 0.5],
          1,
        )
  }
  for (const s of sites)
    props.gem('#b6915c', [X(s.lot) * 2, -0.055, Z(s.lot) * 2], [1.95, 0.081, 1.88], 1)
  scene.add(mesh(props))
  wildflowers(scene, rnd)
  // Soft, overlapping patches let foot traffic read as a continuous trail.
  const pixels = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < 4096; i++) {
    const d = Math.hypot((i % 64) - 32, Math.floor(i / 64) - 32)
    const v = 0.83 + rnd() * 0.17
    pixels.set(
      [215 * v, 169 * v, 106 * v, 255 * T.MathUtils.clamp((30 - d + rnd() * 6) / 16, 0, 1)],
      4 * i,
    )
  }
  const map = new T.DataTexture(pixels, 64, 64)
  map.colorSpace = T.SRGBColorSpace
  map.magFilter = map.minFilter = T.LinearFilter
  map.needsUpdate = true
  const path = new T.Mesh(
    new T.PlaneGeometry(3.5, 3.5).rotateX(-Math.PI / 2),
    new T.MeshLambertMaterial({ map, transparent: true, depthWrite: false }),
  )
  path.receiveShadow = true
  const stone = new Facets()
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      stone.box(
        ['#b5a692', '#b4aa9f', '#cbbe9f', '#a8998b'][(i + j) % 4],
        [(j - 1) * 0.56 + (i % 2 ? 0.05 : -0.05), 0.032 + rnd() * 0.015, (i - 1.5) * 0.47],
        [0.48 + 0.05 * rnd(), 0.09, 0.41],
        [0, rnd() * 0.12, 0],
        0.044,
      )
    }
  const dirt = scatter(scene, path, Array(width * depth).fill([0, 0, 0, 1, 0]))
  const paved = scatter(scene, mesh(stone, false), Array(width * depth).fill([0, 0, 0, 1, 0]))
  dirt.frustumCulled = paved.frustumCulled = false
  const m = new T.Matrix4()
  return (traffic: { mask: number }[], time: number) => {
    ripple.position.z = 0.23 * Math.sin(time * 1.9)
    let a = 0,
      b = 0
    traffic.forEach(({ mask }, i) => {
      if (!mask || i === tile(-2, 0)) return
      m.makeTranslation(X(i) * 2, 0.008, Z(i) * 2)
      if (mask < 0) paved.setMatrixAt(b++, m)
      dirt.setMatrixAt(a++, m)
    })
    dirt.count = a
    paved.count = b
    dirt.instanceMatrix.needsUpdate = paved.instanceMatrix.needsUpdate = true
  }
}
