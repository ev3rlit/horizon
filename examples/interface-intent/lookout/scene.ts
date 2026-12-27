import * as THREE from 'three'

type Point = [number, number, number]
type Clip = readonly [number, number, number, number]

// Compile the static facets once, batching by material rather than by tree or garment.
class Facets {
  private positions: number[] = []
  private colors: number[] = []

  triangle(a: Point, b: Point, c: Point, color: THREE.Color) {
    this.positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; ++i) this.colors.push(color.r, color.g, color.b)
  }

  shape(
    geometry: THREE.BufferGeometry,
    tint: number,
    at: Point,
    scale: Point,
    turn = new THREE.Quaternion(),
  ) {
    const vertices = geometry.getAttribute('position')
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...at),
      turn,
      new THREE.Vector3(...scale),
    )
    const v = new THREE.Vector3()
    const color = new THREE.Color(tint)
    const index = geometry.index
    for (let i = 0; i < (index?.count ?? vertices.count); ++i) {
      v.fromBufferAttribute(vertices, index ? index.getX(i) : i).applyMatrix4(matrix)
      this.positions.push(v.x, v.y, v.z)
      this.colors.push(color.r, color.g, color.b)
    }
  }

  bake(material: THREE.Material) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geometry.computeVertexNormals()
    this.positions = []
    this.colors = []
    return new THREE.Mesh(geometry, material)
  }
}

const up = new THREE.Vector3(0, 1, 0)
const rotate = (x: number, y: number, z: number) =>
  new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))

function makeValley() {
  let seed = 71
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const pick = (colors: number[]) => colors[Math.floor(random() * colors.length)]
  const tone = (value: number, strength: number) => new THREE.Color(value).multiplyScalar(strength)
  const stone = new THREE.IcosahedronGeometry(1)
  const pine = new THREE.ConeGeometry(1, 1, 7)
  const pipe = new THREE.CylinderGeometry(1, 1, 1, 7)
  const coat = new THREE.CylinderGeometry(0.75, 1, 1, 8)
  const box = new THREE.BoxGeometry()
  const terrain = new Facets()
  const sky = new Facets()
  const lit = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    flatShading: true,
  })
  const distant = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false })
  const world = new THREE.Scene()
  world.fog = new THREE.FogExp2(0x82b5bc, 0.035)
  world.background = new THREE.Color(0xb3d7df)

  // A distant sky and snow line surround both camera bearings. All positions are world units.
  const dome = new THREE.SphereGeometry(130, 64, 32)
  const colors = []
  const direction = new THREE.Vector3()
  const sunrise = new THREE.Vector3(-0.16, 0.096, -1).normalize()
  for (let i = 0; i < dome.attributes.position.count; ++i) {
    direction.fromBufferAttribute(dome.attributes.position, i).normalize()
    const color = new THREE.Color(0xffe7c6).lerp(
      new THREE.Color(0x61b4cf),
      THREE.MathUtils.smoothstep(direction.y, -0.04, 0.24),
    )
    color.lerp(new THREE.Color(0xffcd95), Math.max(0, direction.dot(sunrise)) ** 22 * 0.78)
    colors.push(color.r, color.g, color.b)
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  world.add(
    new THREE.Mesh(
      dome,
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false }),
    ),
  )
  const sun = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 24, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff3ce, fog: false }),
  )
  sun.position
    .copy(sunrise)
    .multiplyScalar(95)
    .add(new THREE.Vector3(0, 3.3, 7.6))
  world.add(sun)
  for (const side of [-1, 1]) {
    for (let layer = 0; layer < 3; ++layer) {
      const distance = [69, 47, 34][layer]
      const count = [18, 13, 9][layer]
      for (let i = -count; i <= count; ++i) {
        const t = (i + random() * 0.56) / count
        const x = t * distance,
          z = 7.6 + side * distance
        const spine = Math.min(1, Math.abs(t + 0.081) * 2.9)
        const h = 3 + distance * (spine * (0.105 + random() * 0.16) - layer * 0.044 + random() * 0.05)
        const apex: Point = [x, h, z]
        const tint = [0x93b4c1, 0x5a90a2, 0x376a7f][layer]
        let prev: Point | undefined, prevSnow: Point | undefined
        for (let j = 0; j < 8; j++) {
          const spread = (j / 7) * 2 - 1
          const base: Point = [x + spread * distance * 0.32, -5, z - side * (3 + random() * 6)]
          const fraction = (0.14 + random() * 0.23) * spine
          const snow: Point = [
            x + (base[0] - x) * fraction,
            h - (h + 5) * fraction,
            z + (base[2] - z) * fraction,
          ]
          if (prev && prevSnow) {
            const f = 0.72 + random() * 0.26 + (j < 4 ? 0.27 : 0)
            const color = tone(tint, f)
            sky.triangle(prev, base, snow, color)
            sky.triangle(prev, snow, prevSnow, color)
            sky.triangle(
              prevSnow,
              snow,
              apex,
              layer < 2 && h > 6 ? tone(j < 4 ? 0xffe4bd : 0xc9dbe1, f) : color,
            )
          }
          prev = base
          prevSnow = snow
        }
      }
    }
  }
  world.add(sky.bake(distant))

  function rod(batch: Facets, a: Point, b: Point, r: number, tint: number) {
    const v = new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
    batch.shape(
      pipe,
      tint,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [r, v.length(), r],
      new THREE.Quaternion().setFromUnitVectors(up, v.normalize()),
    )
  }
  function tree(x: number, y: number, z: number, h: number) {
    const r = h * (0.12 + random() * 0.08)
    const shade = pick([0x123d42, 0x184850, 0x20595a, 0x33635c])
    terrain.shape(pipe, 0x503d35, [x, y + h * 0.25, z], [h * 0.027, h * 0.6, h * 0.027])
    for (let layer = 0; layer < 4; layer++) {
      const w = r * (1 - layer * 0.19)
      terrain.shape(
        pine,
        layer === 3 ? 0x427e70 : shade,
        [x, y + h * (0.37 + 0.145 * layer), z],
        [w, h * 0.45, w],
        rotate(0, random() * 6, 0),
      )
    }
  }
  const brook = (z: number) =>
    -1.9 -
    0.42 * z +
    2.9 * Math.sin(-z * 0.29) * Math.min(1, Math.abs(z) * 0.09) -
    Math.max(0, -z - 8) * 0.43
  const width = (z: number) => 0.51 + Math.max(0, -z) * 0.058
  const slope = (x: number, z: number) =>
    (0.09 + 0.03 * Math.cos(z)) * Math.max(0, Math.abs(x) - 2.9) ** 1.52
  const ground = (x: number, z: number) =>
    -0.12 + slope(x, z) + 0.09 * Math.sin(x * 1.3 - z * 0.72) + 0.05 * Math.sin(z * 1.5)
  // Every cross section shares the same water and bank vertices as its neighbours.
  let previous: Point[] = []
  for (let i = 0; i <= 86; i++) {
    const z = 24 - i * 0.72
    const line: Point[] = []
    for (let j = -18; j <= 18; j++) {
      const bank = Math.abs(j)
      const x =
        brook(z) +
        Math.sign(j) * (width(z) + (bank > 1 ? (bank - 1) ** 1.37 * 0.49 : 0) + random() * 0.14)
      const y = bank <= 1 ? -0.38 : ground(x, z) + (random() - 0.5) * Math.min(0.28, 0.025 * bank)
      line.push([x, y, z])
      const k = j + 18
      if (!previous.length || k === 0) continue
      const depth = Math.max(Math.abs(j), Math.abs(j - 1))
      const tint =
        depth === 1
          ? pick([0x328d9c, 0x459a9f, 0x4badb0])
          : depth === 2
            ? 0x849379
            : Math.abs(x) > 9
              ? 0x456468
              : pick([0x587559, 0x6d8961, 0x72855d, 0x4f7664])
      terrain.triangle(previous[k - 1], previous[k], line[k], tone(tint, 0.9 + random() * 0.18))
      terrain.triangle(previous[k - 1], line[k], line[k - 1], tone(tint, 0.85 + random() * 0.26))
    }
    previous = line
    for (let j = 0; j < 4; j++) {
      const x = brook(z) + (random() - 0.5) * width(z) * 1.65
      terrain.triangle(
        [x, -0.365, z],
        [x + 0.04 + random() * 0.26, -0.365, z],
        [x + 0.1, -0.365, z + 0.04],
        tone(0xb6e5d6, 1),
      )
    }
  }
  function rock(x: number, y: number, z: number, size: number) {
    terrain.shape(
      stone,
      pick([0x52656a, 0x526364, 0x48586a, 0x667375]),
      [x, y, z],
      [size, size * (0.44 + random()), size * 0.81],
      rotate(random(), random() * 4, random() * 0.3),
    )
  }
  for (let i = 0; i < 670; i++) {
    const z = 22 - random() * 51
    const x = (random() - 0.5) * Math.min(46, 10 + Math.abs(z) * 1.4)
    const y = ground(x, z)
    if (Math.abs(x - brook(z)) < width(z) + 0.38) continue
    if (z > -5 && z < 10 && Math.abs(x) < 5.5) continue
    const edge = Math.min(1, Math.abs(x) * 0.14)
    if (random() < 0.77) tree(x, y - 0.18, z, (1.5 + random() * 4.6) * edge)
    else rock(x, y, z, (0.5 + random() * 1.8) * edge)
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 11; i++) {
      const z = -7 + random() * 8
      const x = side * (Math.max(5.4, (7.6 - z) * 0.55) + random() * 1.6)
      tree(x, ground(x, z), z, 3 + random() * 5)
    }
  }

  // Tufts, sunlit seed heads and water-worn stones give the foreground a scale.
  for (let i = 0; i < 790; i++) {
    const x = random() * 16 - 8,
      z = random() * 13 - 9
    const d = Math.abs(x - brook(z)) - width(z)
    const y = ground(x, z)
    if (d < 0.38) {
      if (d > -0.1 && random() < 0.62) rock(x, -0.33, z, 0.1 + random() * 0.27)
      continue
    }
    if (random() < 0.16) {
      rock(x, y - 0.04, z, 0.085 + random() * 0.29)
      continue
    }
    const length = 0.09 + random() * 0.22
    const tint = pick([0xa2ba6d, 0x88aa72, 0xa8bf7d, 0x608754, 0xa89e59])
    for (let j = 0; j < 5; j++) {
      const angle = random() * Math.PI * 2
      const dx = Math.sin(angle) * length,
        dz = Math.cos(angle) * length
      terrain.triangle(
        [x - 0.035, y - 0.06, z],
        [x + 0.035, y - 0.06, z],
        [x + dx, y + length * random(), z + dz],
        tone(tint, 1),
      )
    }
    if (random() < 0.13)
      terrain.shape(
        stone,
        pick([0xffc752, 0xffdf99, 0xffa550]),
        [x, y + length * 0.68, z],
        [0.04, 0.04, 0.04],
      )
  }

  const posts: Point[] = [
    [0, 0, 0],
    [-4.12, 0.42, -2.6],
    [4.57, 0.96, -3.75],
  ]
  for (const [x, y, z] of posts) {
    let top = y
    for (let layer = 2; layer >= 0; layer--) {
      const r = layer === 2 ? 1.04 : 1.3 - layer * 0.13
      const h = layer === 2 ? 0.09 : 0.58
      terrain.shape(
        coat,
        [0x394e56, 0x586768, 0x98a16d][layer],
        [x, top - h * 0.5, z],
        [r, h, r * 0.85],
        rotate(0, 0.21, 0),
      )
      top -= h
    }
  }
  const landscape = terrain.bake(lit)
  landscape.receiveShadow = true
  landscape.castShadow = true
  world.add(landscape)
  const scouts = posts.map(([x, y, z], slot) => {
    const body = new Facets()
    const cloth = [0x31d7ae, 0xf9a533, 0x6ac3ef][slot]
    const accent = [0xa0ffcb, 0xffdf82, 0xc0edff][slot]
    const dark = 0x253442,
      brown = 0x734331,
      brass = 0xffb85b
    const limb = (a: Point, b: Point, r: number, tint: number) => rod(body, a, b, r, tint)
    const part = (center: Point, size: Point, tint: number, tilt = 0) =>
      body.shape(box, tint, center, size, rotate(0, 0, tilt))
    const joint = (center: Point, size: Point, tint: number) => body.shape(stone, tint, center, size)
    body.shape(pipe, 0x415444, [0, 0.002, 0.04], [0.43, 0.004, 0.303])
    // Cloth layers surround a fitted tunic and an articulated walking pose.
    for (const side of [-1, 1]) {
      const foot = side * 0.185
      const stride = slot === 1 ? side * 0.14 : -side * 0.055
      limb([foot, 0.13, stride], [side * 0.115, 0.88, 0], 0.102, dark)
      limb([foot, 0.12, stride], [side * 0.16, 0.42, stride], 0.117, brown)
      part([foot, 0.108, stride + 0.04], [0.216, 0.19, 0.338], 0x493834)
      part([foot, 0.043, stride + 0.04], [0.225, 0.072, 0.36], dark)
      limb([foot, 0.355, stride], [foot, 0.402, stride], 0.121, brass)
    }
    body.shape(coat, cloth, [0, 0.89, 0], [0.375, 0.39, 0.276])
    body.shape(coat, dark, [0, 1.21, 0], [0.336, 0.59, 0.211])
    part([0, 1.04, 0], [0.68, 0.093, 0.485], brown)
    part([0, 1.04, 0.254], [0.133, 0.091, 0.025], brass)
    part([0.255, 0.94, 0.17], [0.178, 0.178, 0.15], 0xb17040)
    part([-0.068, 1.274, 0.21], [0.079, 0.541, 0.048], brown, -0.56)
    // A folded, wind-blown cloak with bright edging.
    for (let j = 0; j < 7; j++) {
      const edge = (i: number): Point => [
        (i / 7 - 0.5) * 1.13 - 0.23,
        0.49 + 0.056 * Math.cos(i * 2),
        -0.38 + 0.088 * Math.sin(i * 3),
      ]
      const neck = (i: number): Point => [(i / 7 - 0.5) * 0.57, 1.5, -0.16]
      const a = edge(j),
        b = edge(j + 1)
      body.triangle(a, b, neck(j), tone(cloth, 0.73))
      body.triangle(b, neck(j + 1), neck(j), tone(cloth, 0.94))
      body.triangle(a, b, [b[0], b[1] + 0.051, b[2]], tone(accent, 1))
    }
    for (const side of [-1, 1]) {
      const elbow: Point = [side * 0.415, 1.131, side > 0 ? 0.05 : -0.12]
      const hand: Point = side > 0 ? [0.53, 1.08, 0.32] : [-0.383, 0.951, 0.134]
      limb([side * 0.29, 1.394, 0], elbow, 0.114, dark)
      joint([side * 0.29, 1.372, 0], [0.217, 0.181, 0.213], cloth)
      limb(elbow, hand, 0.094, brown)
      joint(hand, [0.115, 0.112, 0.109], dark)
    }
    part([0, 1.224, -0.352], [0.514, 0.547, 0.29], 0x96603d)
    part([0, 1.29, -0.485], [0.492, 0.197, 0.082], brown)
    limb([-0.329, 1.493, -0.35], [0.329, 1.493, -0.35], 0.088, 0xebbf85)
    for (const side of [-1, 1]) part([side * 0.16, 1.267, -0.511], [0.052, 0.54, 0.027], 0x50342c)
    limb([0.466, 0.01, 0.395], [0.594, 1.946, 0.254], 0.038, brown)
    limb([0.574, 1.684, 0.273], [0.599, 1.873, 0.26], 0.063, brass)
    joint([0.596, 1.986, 0.247], [0.084, 0.161, 0.088], accent)
    joint([0, 1.679, -0.025], [0.344, 0.385, 0.32], cloth)
    joint([0, 1.704, 0.112], [0.268, 0.262, 0.235], dark)
    joint([0, 1.68, 0.17], [0.232, 0.218, 0.201], 0xd18a5c)
    for (const s of [-1, 1]) part([s * 0.089, 1.706, 0.334], [0.045, 0.055, 0.033], 0x32272a)
    joint([-0.018, 1.878, 0.103], [0.295, 0.137, 0.251], cloth)
    joint([0, 1.513, 0.115], [0.329, 0.137, 0.287], accent)
    const figure = body.bake(lit)
    figure.position.set(x, y, z)
    figure.rotation.y = [-0.52, 0.72, 2.3][slot]
    figure.castShadow = figure.receiveShadow = true
    world.add(figure)
    return figure
  })
  for (const geometry of [stone, pine, pipe, coat, box]) geometry.dispose()

  world.add(new THREE.HemisphereLight(0xe0f4ff, 0xa1b8aa, 1.45))
  const sunLight = new THREE.DirectionalLight(0xffdcaa, 2.28)
  sunLight.position.set(-9, 11, -4)
  sunLight.castShadow = true
  sunLight.shadow.mapSize.set(1024, 1024)
  Object.assign(sunLight.shadow.camera, {
    left: -11,
    right: 11,
    top: 10,
    bottom: -10,
    near: 0.1,
    far: 40,
  })
  sunLight.shadow.camera.updateProjectionMatrix()
  sunLight.shadow.normalBias = 0.022
  sunLight.shadow.bias = -0.00035
  world.add(sunLight, sunLight.target)
  const fill = new THREE.DirectionalLight(0xa4dcff, 0.91)
  fill.position.set(4, 6, 5)
  world.add(fill)
  return { world, scouts, sunLight }
}

/** Keep the map and the live world on the same camera, viewport and public roster. */
export function mountValley(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const { world, scouts, sunLight } = makeValley()
  const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 160)
  const viewport = new THREE.Vector2()
  camera.position.set(0, 3.3, 7.6)
  return {
    render(width: number, height: number, behind: boolean, slots: readonly number[]) {
      const visible = new Set(slots)
      for (const [slot, scout] of scouts.entries()) scout.visible = visible.has(slot)
      camera.aspect = width / height
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(0.69 / camera.aspect))
      camera.rotation.set(-0.174, behind ? Math.PI : 0, 0, 'YXZ')
      camera.updateProjectionMatrix()
      if (viewport.x !== width || viewport.y !== height) {
        renderer.setSize(width, height, false)
        viewport.set(width, height)
      }
      renderer.render(world, camera)
      const clips = new Map<number, Clip>()
      for (const [slot, scout] of scouts.entries()) {
        if (!scout.visible) continue
        const v = new THREE.Vector4(0, 2.19, 0, 1)
          .applyMatrix4(scout.matrixWorld)
          .applyMatrix4(camera.matrixWorldInverse)
          .applyMatrix4(camera.projectionMatrix)
        clips.set(slot, [v.x, v.y, v.z, v.w])
      }
      return clips
    },
    close() {
      const materials = new Set<THREE.Material>()
      world.traverse((node) => {
        if (node instanceof THREE.Mesh) {
          node.geometry.dispose()
          materials.add(node.material)
        }
      })
      for (const material of materials) material.dispose()
      sunLight.shadow.dispose()
      renderer.dispose()
    },
  }
}
