import * as T from 'three'
import { habitats, noise, waterLevel, type HabitatId, type PropId } from '../habitats'
import { stream } from '../spell'
import { roads } from './roads'
import { bounds, centers, ponds, regions, tile } from './world'

const edge = (x: number, z: number) => Math.max(Math.abs(x) - bounds.x, Math.abs(z) - bounds.z)
const smooth = T.MathUtils.smoothstep

// The same pond rectangles block movement. Round the banks and erode only
// their interiors, so the walkable plane stays at exactly y=0, even at a seam.
export function elevation(x: number, z: number) {
  const rim = edge(x, z)
  if (rim > 0) return smooth(rim, 0, 7) * (0.4 + 3.8 * noise(x * 0.11, z * 0.11)) * (1 + rim * 0.05)
  for (const { x1, x2, z1, z2 } of ponds) {
    const dx = Math.min(x - x1, x2 - x)
    const dz = Math.min(z - z1, z2 - z)
    if (dx <= 0 || dz <= 0) continue
    const radius = (z2 - z1) * 0.48
    const inside = radius - Math.hypot(Math.max(0, radius - dx), Math.max(0, radius - dz))
    const bend = 0.26 + 0.24 * Math.sin(x * 1.38 + z * 0.85) + (noise(x * 1.4, z * 1.3) - 0.5) * 0.35
    return -0.52 * smooth(inside - Math.max(0, bend), 0, 1.12)
  }
  return 0
}

// A soft, irregular transition cuts across the logical boundaries. Ground
// vertices interpolate the four palettes. Vegetation uses the same weights
// as probabilities so each plant keeps the colouring of its native species.
function climate(x: number, z: number) {
  const col = x < 0 ? 0 : 1
  const dx = x + (noise(x * 0.21, z * 0.19) - 0.5) * 2.4 + Math.sin(z * 0.5)
  const dz = z + (noise(z * 0.21 + 2, x * 0.27) - 0.5) * 2.1 + Math.sin(x * 0.43)
  return {
    col,
    east: smooth(dx - (col ? tile.x : -tile.x), -4, 4),
    south: smooth(dz, -3.2, 3.2),
  }
}
function palette(id: HabitatId) {
  const g = habitats[id].ground
  return [
    ...new T.Color(g.low).toArray(),
    g.rough,
    ...new T.Color(g.high).toArray(),
    g.stones,
    ...new T.Color(g.patch).toArray(),
    g.ripples,
    ...new T.Color(g.mud).toArray(),
    g.sparkle,
    ...new T.Color(roads[id].hue).toArray(),
    g.grain,
  ]
}
function surface() {
  const sheet = new T.PlaneGeometry(128, 96, 256, 192).rotateX(-Math.PI / 2)
  const position = sheet.attributes.position
  const tones = regions.map(palette)
  const layers = Array.from({ length: 5 }, () => new Uint8Array(position.count * 4))
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      z = position.getZ(i)
    position.setY(i, elevation(x, z))
    const { col, east, south } = climate(x, z)
    for (let j = 0; j < 20; j++) {
      const north = tones[col][j] * (1 - east) + tones[col + 1][j] * east
      const lower = tones[col + 3][j] * (1 - east) + tones[col + 4][j] * east
      layers[j >> 2][4 * i + (j % 4)] = Math.round(255 * (north * (1 - south) + lower * south))
    }
  }
  layers.forEach((data, i) => sheet.setAttribute('soil' + i, new T.BufferAttribute(data, 4, true)))
  sheet.computeVertexNormals()
  return sheet
}

const coat = regions.map((id) => {
  const grass = habitats[id].grass
  return {
    ...grass,
    tones: [grass.root, grass.tip, grass.dry].map((v) =>
      new T.Color(v).toArray().map((x) => Math.round(255 * x)),
    ),
  }
})

function grassPatch(base: T.InstancedBufferGeometry, left: number, back: number) {
  const geometry = new T.InstancedBufferGeometry()
  for (const name of ['position', 'normal', 'along']) geometry.setAttribute(name, base.attributes[name])
  geometry.setIndex(base.index)
  const dice = stream(23, 'pasture', left, back)
  const roll = () => dice.integer(65536) / 65536
  const seat: number[] = [],
    look: number[] = [],
    tones: number[][] = [[], [], []]
  const trials = tile.x * tile.z * 26
  for (let i = 0; i < trials; i++) {
    const x = left + roll() * tile.x,
      z = back + roll() * tile.z
    const { col, east, south } = climate(x, z)
    const grass = coat[col + Number(roll() < east) + 3 * Number(roll() < south)]
    if (roll() > grass.density) continue
    const share = noise(x * 0.55 + 20, z * 0.55)
    if (share < grass.clumps * 0.52 * (grass.density < 0.9 ? 1 : 0.7)) continue
    const y = elevation(x, z)
    if (y < 0) continue
    const tall = (0.62 + roll() * 0.5) * (0.72 + share * 0.5) * (1 + smooth(edge(x, z), 0, 5) * 0.75)
    seat.push(x, y - 0.01, z, grass.width)
    look.push(
      tall * grass.height,
      roll(),
      Math.max(0, noise(x * 0.7, z * 0.7 + 40) * 1.5 - 0.62) * roll(),
      roll() * 6.283,
    )
    for (let j = 0; j < 3; j++) tones[j].push(...grass.tones[j])
  }
  geometry.setAttribute('seat', new T.InstancedBufferAttribute(new Float32Array(seat), 4))
  geometry.setAttribute('look', new T.InstancedBufferAttribute(new Float32Array(look), 4))
  tones.forEach((values, i) =>
    geometry.setAttribute('coat' + i, new T.InstancedBufferAttribute(new Uint8Array(values), 3, true)),
  )
  geometry.boundingSphere = new T.Sphere(new T.Vector3(left + tile.x / 2, 1, back + tile.z / 2), 11)
  return geometry
}

type Vegetation = (prop: PropId, count: number) => T.InstancedMesh

// Scatter only low plants in walkable country. Tall stands and larger rock
// outcrops form the skyline beyond the rim. Keep the channels between towns open.
function fringe(group: T.Group, id: HabitatId, vegetation: Vegetation) {
  const center = centers[id]
  const dice = stream(541, id, 'outskirts')
  const random = () => dice.integer(65536) / 65536
  const batches = new Map<PropId, T.Matrix4[]>()
  function put(prop: PropId, x: number, z: number, scale: number, sink = 0) {
    const pose = new T.Matrix4().makeRotationY(random() * Math.PI * 2)
    pose.scale(new T.Vector3(scale, scale, scale))
    pose.setPosition(x, elevation(x, z) - sink, z)
    if (!batches.has(prop)) batches.set(prop, [])
    batches.get(prop)!.push(pose)
  }
  for (const rule of habitats[id].scatter) {
    if (
      rule.area === 'bank' ||
      rule.area === 'far' ||
      rule.prop === 'conifer' ||
      rule.prop === 'bale' ||
      rule.prop === 'log'
    )
      continue
    for (let i = 0; i < rule.count; i++) {
      const x = center.x + (random() * 2 - 1) * tile.x,
        z = center.z + (random() * 2 - 1) * tile.z
      if (elevation(x, z) < 0) continue
      const s = rule.scale[0] + random() * (rule.scale[1] - rule.scale[0])
      const size = rule.prop === 'rock' || rule.prop === 'rock_flat' ? Math.min(s, 0.34) : s
      put(rule.prop, x, z, size, (rule.sink ?? 0) * size)
    }
  }
  const outskirts = habitats[id].scatter.filter((s) => s.area === 'far')
  for (let i = 0; i < 46; i++) {
    const side = i % 2 === 0 && center.x !== 0
    const d = 2.3 + random() * 9
    const x = side ? Math.sign(center.x) * (bounds.x + d) : center.x + (random() * 2 - 1) * tile.x
    const z = side ? center.z + (random() * 2 - 1) * tile.z : Math.sign(center.z) * (bounds.z + d)
    const tree = outskirts.length ? outskirts[i % outskirts.length] : undefined
    if (tree && random() < 0.62) put(tree.prop, x, z, 0.75 + random() * 0.65, 0.14)
    else put('rock', x, z, 0.62 + random() * 1.55, 0.17)
  }
  if (id === 'riverside') {
    for (const { x1, x2, z1, z2 } of ponds) {
      // Follow the actual shoreline. Leave gaps between clumps and put the
      // biggest stones in the shallows at the two rounded ends.
      for (let i = 0; i < 16; i++) {
        const x = x1 + 0.2 + random() * (x2 - x1 - 0.4)
        const inward = i % 2 ? 1 : -1
        let z = i % 2 ? z1 : z2
        while (Math.abs(z - (z1 + z2) / 2) > 0.25 && elevation(x, z) > -0.025) z += 0.07 * inward
        for (let j = 0; j <= 1 + random() * 2; j++) {
          const reed = i % 3 && j !== 1
          put(
            reed ? 'reeds' : 'rock_flat',
            x + (random() - 0.5) * 0.7,
            z + (random() - 0.5) * 0.54,
            0.33 + random() * 0.48,
            0.05,
          )
        }
      }
      for (const end of [x1, x2])
        for (const bank of [z1, z2]) {
          const x = end + (end === x1 ? 1 : -1) * (0.45 + random() * 0.6)
          const z = bank + (bank === z1 ? 1 : -1) * (0.44 + random() * 0.54)
          put('rock', x, z, 0.5 + random() * 0.76, 0.13)
          put('pebble', x + 0.28, z + 0.18, 1.65)
        }
    }
  }
  for (const [prop, instances] of batches) {
    const mesh = vegetation(prop, instances.length)
    instances.forEach((m, i) => mesh.setMatrixAt(i, m))
    group.add(mesh)
  }
}

function openMaterial<M extends T.Material>(material: M): M {
  const variant = material.clone()
  variant.defines = { ...material.defines, OPEN_FIELD: 1 }
  variant.onBeforeCompile = material.onBeforeCompile
  return variant
}
export function terrain(
  soil: T.MeshStandardMaterial,
  tuft: T.InstancedBufferGeometry,
  turf: T.MeshLambertMaterial,
  water: T.MeshStandardMaterial,
  vegetation: Vegetation,
) {
  const group = new T.Group()
  group.name = 'Open country'
  const earth = new T.Mesh(surface(), openMaterial(soil))
  earth.receiveShadow = true
  group.add(earth)
  const grass = openMaterial(turf)
  const patches: T.InstancedBufferGeometry[] = []
  for (let x = -bounds.x - tile.x; x <= bounds.x; x += tile.x)
    for (let z = -bounds.z - tile.z; z <= bounds.z; z += tile.z) {
      const patch = grassPatch(tuft, x, z)
      const meadow = new T.Mesh(patch, grass)
      meadow.receiveShadow = true
      patches.push(patch)
      group.add(meadow)
    }
  for (const id of regions) fringe(group, id, vegetation)
  for (const { x1, x2, z1, z2 } of ponds) {
    const x = (x1 + x2) * 0.5,
      z = (z1 + z2) * 0.5
    const pond = new T.PlaneGeometry(x2 - x1, z2 - z1, 64, 32).rotateX(-Math.PI / 2).translate(x, 0, z)
    const pos = pond.attributes.position
    const depth = new T.Float32BufferAttribute(new Float32Array(pos.count), 1)
    for (let i = 0; i < pos.count; i++)
      depth.setX(i, Math.max(0, waterLevel - elevation(pos.getX(i), pos.getZ(i))))
    pond.setAttribute('depth', depth)
    const pool = new T.Mesh(pond, water)
    pool.position.y = waterLevel
    pool.receiveShadow = true
    pool.renderOrder = 1
    group.add(pool)
  }
  let blades = 0
  function resize(compact: boolean) {
    blades = 0
    for (const patch of patches) {
      patch.instanceCount = Math.round(patch.attributes.seat.count * (compact ? 0.44 : 1))
      blades += patch.instanceCount
    }
  }
  return { group, resize, blades: () => blades }
}
