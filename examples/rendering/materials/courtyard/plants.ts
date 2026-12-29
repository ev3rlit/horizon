import * as THREE from 'three'

export type PlantPart = { id: 'bark' | 'leaf' | 'fruit'; geometry: THREE.BufferGeometry }
type V = THREE.Vector3
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const polar = (angle: number, r: number, y: number) => v(Math.cos(angle) * r, y, Math.sin(angle) * r)
const golden = Math.PI * (3 - Math.sqrt(5))
const tau = Math.PI * 2

// Materials supply the pigments. The linear vertex multipliers only vary local exposure and warmth.
function batch(id: PlantPart['id']) {
  // Preserve organ boundaries through batching without creating a draw per leaf.
  const starts: number[] = []
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  function vertex(p: V, u: number, t: number, gain: number, warmth: number, normal?: V) {
    const index = positions.length / 3
    positions.push(p.x, p.y, p.z)
    uv.push(u, t)
    colors.push(gain * (1 + warmth), gain, gain * (1 - warmth))
    if (normal) normals.push(normal.x, normal.y, normal.z)
    return index
  }
  function finish(scale: number): PlantPart[] {
    if (!indices.length) return []
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geometry.setIndex(indices)
    starts.forEach((at, i) => geometry.addGroup(at, (starts[i + 1] ?? indices.length) - at))
    if (normals.length) geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    else geometry.computeVertexNormals()
    geometry.scale(scale, scale, scale)
    geometry.computeBoundingSphere()
    return [{ id, geometry }]
  }
  return {
    vertex,
    indices,
    finish,
    begin: () => starts.push(indices.length),
    count: () => positions.length / 3,
  }
}

// Cross sections along the midrib. Lobes on the vine, pointed blades on the rosette and citrus.
const lance = [
  [0.22, 0.66],
  [0.46, 1],
  [0.75, 0.72],
] as const
const lobed = [
  [0.15, 0.64],
  [0.27, 1],
  [0.4, 0.53],
  [0.56, 0.61],
] as const

// A private stream per specimen. Adding a planter never moves the leaves of a neighbour.
function specimen(seed: number, scale = 1) {
  let state = seed >>> 0
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const bark = batch('bark'),
    blades = batch('leaf'),
    fruit = batch('fruit')

  // The midrib keeps U = 0.5 from stalk to tip, including on leaves facing down the wall.
  function blade(
    start: V,
    span: V,
    across: V,
    up: V,
    arch: number,
    profile: typeof lance | typeof lobed,
  ) {
    blades.begin()
    const tone = 0.91 + rand() * 0.16
    const warmth = (rand() - 0.45) * 0.065
    const curl = (rand() - 0.5) * 0.34
    const base = blades.vertex(start, 0.5, 0, tone * 0.9, warmth)
    let row = base
    for (const [t, breadth] of profile) {
      const centre = start
        .clone()
        .addScaledVector(span, t)
        .addScaledVector(up, 4 * arch * t * (1 - t))
      centre.addScaledVector(across, curl * t * t)
      const ridge = centre.clone().addScaledVector(up, across.length() * breadth * 0.23)
      const gain = tone * (0.95 + 0.08 * t)
      const left = blades.vertex(
        centre.clone().addScaledVector(across, -breadth),
        0.5 - breadth * 0.5,
        t,
        gain,
        warmth,
      )
      const mid = blades.vertex(ridge, 0.5, t, gain * 1.025, warmth)
      const right = blades.vertex(
        centre.addScaledVector(across, breadth),
        0.5 + breadth * 0.5,
        t,
        gain,
        warmth,
      )
      if (row === base) blades.indices.push(base, left, mid, base, mid, right)
      else {
        blades.indices.push(row, left, mid, row, mid, row + 1)
        blades.indices.push(row + 1, mid, right, row + 1, right, row + 2)
      }
      row = left
    }
    const end = start.clone().add(span).addScaledVector(across, curl)
    const tip = blades.vertex(end, 0.5, 1, tone * 1.045, warmth)
    blades.indices.push(row, tip, row + 1, row + 1, tip, row + 2)
  }
  function leaf(start: V, angle: number, radius: number, lift: number, arch: number, width: number) {
    const across = polar(angle - Math.PI / 2, width, width * (rand() - 0.5))
    blade(start, polar(angle, radius, lift), across, v(0, 1), arch, lance)
  }

  // Bark U measures circumference, V measures distance from the root, both in metres.
  // Duplicate the seam so a triangle never interpolates backwards across the whole branch.
  function branch(start: V, end: V, base: number, tip: number, sides = 4, offset = 0) {
    const length = start.distanceTo(end)
    const axis = end.clone().sub(start).normalize()
    const u = (Math.abs(axis.x) > 0.9 ? v(0, 0, 1) : v(1)).cross(axis).normalize()
    const w = axis.clone().cross(u)
    for (let i = 0; i <= sides; i++) {
      const f = i / sides
      const radial = u
        .clone()
        .multiplyScalar(Math.cos(f * tau))
        .addScaledVector(w, Math.sin(f * tau))
      const normal = radial
        .clone()
        .addScaledVector(axis, (base - tip) / length)
        .normalize()
      const a = bark.vertex(
        start.clone().addScaledVector(radial, base),
        f * tau * base * scale,
        offset * scale,
        0.95,
        0,
        normal,
      )
      const b = bark.vertex(
        end.clone().addScaledVector(radial, tip),
        f * tau * tip * scale,
        (offset + length) * scale,
        1,
        0,
        normal,
      )
      if (i) bark.indices.push(a - 2, a, b - 2, a, b, b - 2)
    }
    return offset + length
  }

  function finish() {
    return [...bark.finish(scale), ...blades.finish(scale), ...fruit.finish(scale)]
  }
  return { rand, leaf, blade, branch, fruit, finish }
}

/** Tapering trails along a horizontal ledge centred on X, with the face of the wall at Z = 0. */
export function ivy(seed: number, width: number, drop: number): PlantPart[] {
  const { rand, blade, branch, finish } = specimen(seed)
  const count = Math.max(1, Math.round(width * 5))
  const spacing = width / count
  for (let i = 0; i < count; i++) {
    const x = spacing * (i + 0.23 + 0.54 * rand()) - width * 0.5
    const phase = rand() * tau
    const length = drop * (i === Math.floor(count / 2) ? 1 : 0.21 + 0.75 * rand() ** 1.4)
    const nodes = Math.min(18, Math.max(3, Math.round(length / 0.107)))
    let base = v(x, 0, 0.026 + rand() * 0.012)
    let travelled = 0
    for (let j = 0; j < nodes; j++) {
      const f = (j + 1) / nodes,
        sign = (i + j) % 2 === 0 ? 1 : -1
      const a = base
      base = v(
        x + 0.24 * spacing * Math.sin(phase + f * 6),
        -length * f,
        0.035 + 0.015 * Math.cos(f * 5 + phase),
      )
      const r = 0.004 - f * 0.0024
      travelled = branch(a, base, r + 0.0024 / nodes, r, 3, travelled)
      const size =
        Math.min(0.21, spacing * 1.09, drop * 0.32) * (0.66 + 0.36 * rand()) * (1.08 - f * 0.43)
      const angle = sign * (0.49 + rand() * 0.9)
      const span = v(Math.sin(angle), -Math.cos(angle), 0.19 + rand() * 0.25).multiplyScalar(size)
      const side = v(Math.cos(angle), Math.sin(angle), (rand() - 0.5) * 0.35).multiplyScalar(size * 0.52)
      blade(a.clone().lerp(base, j / (nodes - 1)), span, side, v(0, 0, 1), 0.11 * size, lobed)
    }
  }
  return finish()
}

/** A low rosette with arched olive leaves. Height is in metres above the soil. */
export function plant(seed: number, height: number): PlantPart[] {
  const { rand, leaf, branch, finish } = specimen(seed, height)
  for (let i = 0; i < 51; i++) {
    const f = i / 51,
      angle = golden * i + rand() * 0.31
    const start = polar(angle, 0.18 * f, 0.035 + rand() * 0.054)
    branch(polar(angle, 0.086 * f, 0), start, 0.009, 0.0055, 3)
    const radius = (0.08 + 0.7 * f) * (0.6 + 0.42 * rand())
    const lift = (1 - 0.91 * f) * (0.66 + 0.31 * rand())
    leaf(start, angle, radius, lift, 0.07 + 0.19 * f, 0.037 + rand() * 0.061)
  }
  return finish()
}

/** Low, irregular crown on a forked trunk. Origin at soil level. */
export function citrus(seed: number, height: number): PlantPart[] {
  const { rand, leaf, branch, fruit, finish } = specimen(seed, height)
  const fork = v(0.022, 0.29, -0.015),
    centre = v(-0.015, 0.58, 0.02)
  const trunk = branch(v(), fork, 0.025, 0.016, 10)
  const leader = branch(fork, centre, 0.016, 0.009, 8, trunk)
  const sphere = new THREE.SphereGeometry(1, 12, 8)
  const { position, uv } = sphere.attributes
  function orange(stem: V, radius: number) {
    fruit.begin()
    const centre = stem.clone().add(v(0, -radius * 0.94))
    const tone = 0.94 + 0.1 * rand(),
      warmth = (rand() - 0.5) * 0.05
    // Equirectangular UV in [0,1], with the stalk at V = 1. Keep smooth normals across the seam.
    const first = fruit.count()
    for (let i = 0; i < position.count; i++) {
      const radial = v().fromBufferAttribute(position, i)
      const p = radial
        .clone()
        .multiply(v(radius, radius * 0.95, radius))
        .add(centre)
      radial.y /= 0.95
      fruit.vertex(
        p,
        THREE.MathUtils.clamp(uv.getX(i), 0, 1),
        uv.getY(i),
        tone,
        warmth,
        radial.normalize(),
      )
    }
    for (const index of sphere.index!.array) fruit.indices.push(first + index)
  }
  const phase = rand() * tau
  for (let i = 0; i < 7; i++) {
    const a = phase + golden * i + rand() * 0.25,
      top = i === 6
    const base = top ? centre : fork.clone().lerp(centre, 0.04 + 0.47 * rand())
    const hub = base
      .clone()
      .add(polar(a, top ? 0.02 : 0.1 + rand() * 0.064, top ? 0.19 : 0.17 + rand() * 0.147))
    const limb = branch(base, hub, 0.009, 0.0047, 6, top ? leader : trunk + base.distanceTo(fork))
    for (let j = -1; j <= 1; j++) {
      const theta = a + j * (0.83 + rand() * 0.34)
      const tip = hub.clone().add(polar(theta, 0.061 + rand() * 0.074, 0.074 + rand() * 0.066))
      const twig = branch(hub, tip, 0.0048, 0.0016, 4, limb)
      for (let k = 0; k < 13; k++) {
        const angle = k * golden + theta + rand() * 0.38
        const start = hub.clone().lerp(tip, 0.1 + k * 0.075)
        const pitch = 0.29 + rand() * 0.24
        leaf(
          start,
          angle,
          0.05 + rand() * 0.069,
          (k / 12 - pitch) * 0.118,
          0.012 + 0.02 * rand(),
          0.018 + 0.019 * rand(),
        )
      }
      if ((j === 0 && i < 6) || (j === 1 && i % 2 === 0)) {
        const stem = tip.clone().add(polar(theta, 0.023, -0.016))
        branch(tip, stem, 0.0019, 0.0012, 4, twig)
        orange(stem, 0.022 + 0.007 * rand())
      }
    }
  }
  sphere.dispose()
  return finish()
}
