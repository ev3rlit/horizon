/** Static set dressing for the two research-facility bays. All surfaces are generated locally. */
import * as T from 'three/webgpu'
import { centers, type Block, type Wing } from './geometry'
import type { RegisterSurfaces } from './surfaces'

function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

function paint(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  function rect(color: string, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  function label(text: string, x: number, y: number, size: number, color: string) {
    ctx.fillStyle = color
    ctx.font = 'bold ' + size + 'px Arial, sans-serif'
    ctx.fillText(text, x, y)
  }
  function screw(x: number, y: number) {
    rect('#fff9df88', x - 2, y - 2, 5, 6)
    rect('#272f30', x - 2, y - 2, 5, 5)
    rect('#787e79', x - 1, y - 1, 3, 2)
  }
  function bevel(x: number, y: number, w: number, h: number) {
    rect('#fbf9eb98', x, y + 2, w, h)
    rect('#222b2c', x, y, w, h)
    rect('#4d5a58', x + 2, y + 3, w - 4, h - 5)
  }
  return { canvas, ctx, rect, label, screw, bevel }
}

function facade(wing: Wing) {
  // A single UV grid anchored to the eight-metre span, including its lintel.
  const { canvas, ctx, rect, label, screw, bevel } = paint(1280, 640)
  const rng = random(59)
  const pores = ctx.createImageData(1280, 640)
  for (let i = 0; i < pores.data.length; i += 4) {
    const m = 202 + (rng() + rng() - 1) * 21 - (rng() < 0.012 ? rng() * 48 : 0)
    pores.data[i] = m + 8
    pores.data[i + 1] = m + 2
    pores.data[i + 2] = m - 13
    pores.data[i + 3] = 255
  }
  ctx.putImageData(pores, 0, 0)
  for (let col = 0; col < 8; col++)
    for (let row = 0; row < 4; row++) {
      const x = col * 160,
        y = row * 160
      rect('rgba(68,59,40,' + rng() * 0.1 + ')', x, y, 160, 160)
      rect('#f7eed699', x, y, 160, 2)
      rect('#786f635c', x, y - 1, 160, 1)
      rect('#49423655', x, y, 1, 160)
      for (const dx of [16, 144])
        for (const dy of [17, 143]) {
          rect('#fff7e3', x + dx - 2, y + dy - 1, 5, 5)
          rect('#726c5f', x + dx - 2, y + dy - 2, 5, 5)
          rect('#393c38', x + dx - 1, y + dy - 1, 3, 2)
        }
    }
  for (let i = 0; i < 4600; i++)
    rect(rng() > 0.4 ? '#624e3408' : '#fffdfa10', rng() * 1280, rng() * 640, 1 + rng() * 4, rng() * 95)
  const shade = ctx.createLinearGradient(0, 0, 0, 640)
  for (const [at, color] of [
    [0, '#142b3866'],
    [0.16, '#152f3800'],
    [0.24, '#1d2e3240'],
    [0.36, '#17232d00'],
    [0.77, '#15222918'],
    [1, '#14212a88'],
  ] as const)
    shade.addColorStop(at, color)
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, 1280, 640)
  rect('#213336', 0, 0, 1280, 22)
  rect('#647774', 0, 16, 1280, 4)
  rect('#273638', 0, 148, 1280, 12)
  rect('#80867d', 0, 149, 1280, 2)
  rect('#3d5253', 0, 579, 1280, 61)
  rect('#243335', 0, 627, 1280, 13)
  rect('#e0b05b', 0, 588, 1280, 4)
  for (const x of [18, 1086]) {
    ctx.save()
    ctx.transform(1, 0, -0.62, 1, x + 14, 600)
    for (let i = 0; i < 7; i++) rect('#e2b34e', i * 24, 0, 12, 20)
    ctx.restore()
  }
  for (const x of [0, 1130]) {
    bevel(x, 160, 150, 420)
    rect('#2f4546', x + 6, 166, 138, 404)
    for (let y = 188; y < 337; y += 9) {
      rect('#18282c', x + 17, y, 116, 6)
      rect('#597171', x + 17, y, 116, 2)
    }
    bevel(x + 15, 367, 120, 172)
    rect('#7b8882', x + 22, 374, 106, 158)
    rect('#3c4b48', x + 31, 393, 88, 6)
    rect('#3c4b48', x + 31, 404, 88, 2)
    rect('#293536', x + 105, 448, 10, 26)
    for (const dx of [10, 139]) for (const y of [174, 352, 560]) screw(x + dx, y)
  }
  // Steel cover plates, recessed service indicators, paired inspection lights.
  for (const x of [174, 1038]) {
    bevel(x, 320, 68, 110)
    rect('#233535', x + 6, 327, 56, 44)
    rect('#95efc4', x + 12, 338, 44, 5)
    rect('#cdb067', x + 12, 351, 18, 5)
    for (let y = 385; y < 411; y += 5) rect('#253636', x + 14, y, 40, 2)
    for (const dx of [7, 61]) for (const dy of [7, 101]) screw(x + dx, 320 + dy)
  }
  for (const x of [351, 675]) {
    bevel(x, 93, 254, 38)
    rect('#182427', x + 6, 99, 242, 26)
    ctx.shadowBlur = 15
    ctx.shadowColor = '#ffe3ab'
    rect('#fff7d5', x + 14, 105, 226, 11)
    ctx.shadowBlur = 0
    for (const i of [17, 235]) screw(x + i, 121)
  }
  const ink = '#273e3e'
  label(wing === 'east' ? '01' : '02', 41, 125, 100, ink)
  label(wing === 'east' ? 'EAST' : 'WEST', 169, 80, 28, ink)
  label('TRANSFER', 170, 108, 16, ink)
  rect('#304848', 972, 75, 244, 4)
  label('FIELD RESEARCH', 972, 64, 26, ink)
  label('MATERIALS    /    SERVICE BAY', 973, 105, 14, ink)
  // Dappled shadows are baked into the masonry, with no animated noise or extra picking surfaces.
  ctx.save()
  ctx.filter = 'blur(6px)'
  for (let i = 0; i < 260; i++) {
    const x = rng() * 610 - 110,
      y = rng() * 510 - 110
    if (x * 0.78 + y > 400 + 80 * Math.sin(y * 0.034)) continue
    ctx.beginPath()
    ctx.ellipse(x, y, 8 + rng() * 36, 3 + rng() * 17, -0.65, 0, Math.PI * 2)
    ctx.fillStyle = '#1c364625'
    ctx.fill()
  }
  ctx.restore()
  return canvas
}

function cratePanel() {
  const { canvas, ctx, rect, label, screw, bevel } = paint(768, 384)
  const rng = random(23)
  rect('#ad5324', 0, 0, 768, 384)
  const enamel = ctx.createLinearGradient(0, 0, 0, 384)
  enamel.addColorStop(0, '#ffb445')
  enamel.addColorStop(1, '#cc631e')
  for (let x = 16; x < 768; x += 92) {
    rect('#8f421d', x, 13, 83, 358)
    rect('#ffc463', x + 1, 18, 80, 355)
    ctx.fillStyle = enamel
    ctx.fillRect(x + 3, 21, 79, 348)
    rect('#ffe1a270', x + 6, 25, 2, 338)
  }
  for (let i = 0; i < 1900; i++)
    rect(rng() > 0.7 ? '#ffdfb16b' : '#742f1544', rng() * 768, rng() * 384, rng() * 4, 1)
  bevel(48, 71, 278, 99)
  rect('#26444a', 54, 76, 265, 89)
  label('F–218', 72, 144, 72, '#f6efd6')
  rect('#f4e9cb', 502, 82, 194, 122)
  label('↑ ↑', 515, 143, 60, '#2a4144')
  label('FRAGILE', 520, 177, 20, '#2a4144')
  for (let x = 619; x < 678; x += 5) rect('#263838', x, 103, 1 + Math.floor(3 * rng()), 74)
  rect('#76361a', 60, 258, 630, 2)
  label('MATERIALS     /     TRANSIT', 69, 306, 21, '#633217')
  for (const x of [17, 748]) for (const y of [28, 349]) screw(x, y)
  return canvas
}

type Batch = { transform: T.Matrix4; color: number }[]
function dressing(
  parent: T.Object3D,
  material: T.Material,
  shapes: readonly T.BufferGeometry[],
  instances: T.InstancedMesh[],
) {
  const parts: Batch[] = shapes.map(() => [])
  const transform = new T.Object3D()
  function add(
    c: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    shape = 0,
    roll = 0,
    turn = 0,
  ) {
    transform.position.set(x, y, z)
    transform.scale.set(w, h, d)
    transform.rotation.set(0, turn, roll)
    transform.updateMatrix()
    parts[shape].push({ transform: transform.matrix.clone(), color: c })
  }
  function build(register: RegisterSurfaces, group: string, label: string) {
    for (const [i, items] of parts.entries()) {
      if (!items.length) continue
      const mesh = new T.InstancedMesh(shapes[i], material, items.length)
      items.forEach((item, j) => {
        mesh.setMatrixAt(j, item.transform)
        mesh.setColorAt(j, new T.Color(item.color))
      })
      instances.push(mesh)
      parent.add(mesh)
      register(
        mesh,
        items.map((_, j) => ({ id: 'passage.' + group + '.' + i + '.' + j, label })),
      )
    }
  }
  return { add, build }
}

function cargo(add: ReturnType<typeof dressing>['add']) {
  add(0xc06329, 0, 0.12, 0, 2.93, 1.58, 0.89)
  const steel = 0x334447
  for (const y of [-0.69, 0.94]) add(steel, 0, y, 0, 2.99, 0.12, 0.99)
  for (const side of [-1, 1]) {
    for (const x of [-1.397, 0, 1.397]) {
      add(0x6c432c, x, 0.12, side * 0.462, 0.105, 1.58, 0.033)
      add(0x465659, x, 0.12, side * 0.48, 0.072, 1.58, 0.016)
      for (const y of [-0.42, 0.57]) {
        add(0x223036, x, y, side * 0.48, 0.13, 0.15, 0.032)
        add(0x95a39a, x, y, side * 0.497, 0.073, 0.08, 0.006)
      }
    }
    for (const y of [-0.69, 0.94]) {
      add(0x192e35, side * 1.374, y, 0, 0.252, 0.12, 1)
      add(0xecc363, side * 1.374, y, 0.496, 0.107, 0.04, 0.008)
    }
    for (const z of [-0.28, 0.28]) {
      add(0x141f23, side * 1.24, -0.855, z, 0.145, 0.23, 0.145, 2, Math.PI / 2)
      add(0x718187, side * 1.24, -0.787, z, 0.245, 0.09, 0.284)
    }
  }
  add(0x17282c, 0, -0.782, 0, 2.25, 0.06, 0.8)
  for (const x of [-0.78, 0.78]) add(0x0e1e22, x, -0.707, 0.495, 0.36, 0.07, 0.01)
}

function woodland(
  add: ReturnType<typeof dressing>['add'],
  x: number,
  z: number,
  size: number,
  rng: () => number,
) {
  add(0x5a4938, x, 1.04 * size, z, 0.075 * size, 2.08 * size, 0.075 * size, 2)
  const greens = [0x244c41, 0x386648, 0x527643, 0x789049, 0xa0aa58]
  for (let i = 0; i < 36; i++) {
    const a = i * 2.4,
      r = 0.97 * Math.sqrt(rng()),
      dy = 0.8 * rng()
    const w = 0.18 + 0.36 * rng()
    const layer = Math.min(4, Math.floor(2.8 + dy * 2 - r * 1.6 - Math.cos(a)))
    add(
      greens[layer],
      x + Math.cos(a) * r * size,
      (1.83 + dy + 0.6 * (1 - r)) * size,
      z + Math.sin(a) * r * size,
      w * size,
      w * 0.76 * size,
      w * 0.95 * size,
      1,
      rng(),
      a,
    )
  }
}

function yard(add: ReturnType<typeof dressing>['add']) {
  const rng = random(109)
  add(0x626e6c, -5, -0.28, 0, 52, 0.55, 32)
  for (let i = -8; i <= 8; i++) {
    add(0x394a47, -5 + 2 * i, -0.001, 0, 0.017, 0.002, 28)
    add(0x394a47, -5, -0.001, i * 2, 34, 0.002, 0.017)
  }
  for (const x of Object.values(centers)) {
    for (const sign of [-1, 1]) {
      add(0xeac078, x + sign * 1.63, 0.001, 0, 0.045, 0.002, 14)
      add(0x223637, x + sign * 2.07, 0.001, 0, 0.132, 0.002, 14)
      for (let i = -26; i < 28; i++) add(0x86968e, x + sign * 2.07, 0.004, i * 0.25, 0.13, 0.005, 0.045)
      for (let i = -8; i < 8; i++)
        add(0xcfcfc3, x + sign * 1.82, 0.002, i * 0.83, 0.22, 0.004, 0.046, 0, 0, -0.44 * sign)
    }
    add(0x4b6266, x, -0.266, 15.98, 8, 0.51, 0.09)
    add(0x1d3238, x, -0.16, 16.04, 8, 0.22, 0.03)
    for (let i = -31; i < 32; i++)
      add(0x39494a, x + i * 0.125, -0.17, 16.06, 0.045, 0.15, 0.055, 0, -0.35)
    for (const sign of [-1, 1]) add(0xeac06b, x + sign * 2.83, -0.36, 16.05, 1.4, 0.034, 0.03)
  }
  // The solid ground and the foliage stay behind the entire swept path.
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 19; i++) {
      const x = -18 + i * 1.6 + rng()
      const s = 1 + rng() * 1.45
      add(j ? 0x506d65 : 0x718780, x, s * 0.33, -17 + j * 6, 2.6, s * 1.35, 2.8, 1, 0.2 * rng())
    }
  for (let i = 0; i < 18; i++) woodland(add, -18 + 1.65 * i, -9.6 - rng() * 2, 0.62 + rng() * 0.84, rng)
  for (const x of Object.values(centers)) {
    woodland(add, x - 0.88, -6, 1.08, rng)
    woodland(add, x + 0.78, -6.6, 0.91, rng)
  }
  for (let i = 0; i < 180; i++) {
    const h = rng() * 0.32 + 0.08
    add(
      i % 2 ? 0x7a934e : 0x416a47,
      -17 + rng() * 26,
      h * 0.53,
      -7 - rng() * 1.5,
      h * 1.2,
      h,
      h,
      1,
      rng(),
    )
  }
  for (let i = 0; i < 54; i++) add(0x44584e, -16 + rng() * 24, 0.17, -6.85, 0.42, 0.27, 0.31, 1, rng())
}

function assignUV(geometry: T.BoxGeometry, block: Block) {
  const { position, uv, normal } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const x = block.center[0] - centers[block.wing] + position.getX(i) * block.size[0]
    const y = block.center[1] + position.getY(i) * block.size[1]
    // The reveal samples the powder-coated service strip, never a stretched facade.
    const face = Math.abs(normal.getZ(i)) === 1
    uv.setXY(
      i,
      face ? 0.5 + x / 8 : 0.013 + (position.getZ(i) + 0.5) * 0.07,
      face ? y / 4 : 0.28 + (position.getY(i) + 0.5) * 0.15,
    )
  }
  uv.needsUpdate = true
}

export function environment(scene: T.Scene, register: RegisterSurfaces) {
  scene.background = new T.Color(0xdce6dd)
  scene.fog = new T.Fog(0xd0ded6, 24, 44)
  const lamp = new T.DirectionalLight(0xffedd3, 2.4)
  lamp.position.set(-5, 7, 6)
  const cart = new T.Group(),
    tree = new T.Group()
  scene.add(lamp, new T.HemisphereLight(0xe6f3ff, 0xdfd4bb, 1.9), cart, tree)
  const instances: T.InstancedMesh[] = []
  const materials: T.Material[] = [],
    textures: T.Texture[] = []
  const shapes = [
    new T.BoxGeometry(),
    new T.IcosahedronGeometry(1, 0),
    new T.CylinderGeometry(1, 1, 1, 12),
  ]
  const plain = new T.MeshStandardMaterial({ roughness: 0.82 })
  materials.push(plain)
  const ground = dressing(scene, plain, shapes, instances),
    carrier = dressing(cart, plain, shapes, instances),
    oak = dressing(tree, plain, shapes, instances)
  yard(ground.add)
  cargo(carrier.add)
  woodland(oak.add, 0, 0, 1.12, random(75))
  ground.build(register, 'yard', '운반대 시험장')
  carrier.build(register, 'cargo', '운반대')
  oak.build(register, 'tree', '나무')
  function painted(canvas: HTMLCanvasElement) {
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    const material = new T.MeshStandardMaterial({ map, roughness: 0.88 })
    textures.push(map)
    materials.push(material)
    return material
  }
  const panel = new T.PlaneGeometry(2.73, 1.485)
  const cargoPaint = painted(cratePanel())
  for (const side of [-1, 1]) {
    const face = new T.Mesh(panel, cargoPaint)
    face.rotation.y = side < 0 ? Math.PI : 0
    face.position.set(0, 0.123, side * 0.451)
    cart.add(face)
    register(face, [{ id: 'passage.cargo.panel.' + side, label: '운반대 표지' }])
  }
  const walls = { east: painted(facade('east')), west: painted(facade('west')) }
  const flat = new T.MeshStandardMaterial({ roughness: 0.78 })
  materials.push(flat)
  const doors = new Map<string, T.Mesh<T.BoxGeometry>>()
  function project(block: Block, source: unknown, material: string, finish?: number) {
    const paint = walls[block.wing]
    paint.color.set(material === 'v2' ? 0x9dd9cd : 0xffffff)
    flat.color.set(finish === 0.75 ? 0xbfbfbf : 0x404040)
    let door = doors.get(block.id)
    if (!door) {
      door = new T.Mesh(new T.BoxGeometry(), paint)
      scene.add(door)
      doors.set(block.id, door)
      register(door, [
        { id: 'passage.' + block.id, label: block.wing === 'east' ? '동관 문틀' : '서관 문틀' },
      ])
    }
    door.material = finish === undefined ? paint : flat
    if (door.userData.block === block) return
    assignUV(door.geometry, block)
    door.position.set(...block.center)
    door.scale.set(...block.size)
    door.userData.block = block
    door.userData.call = source
  }
  const shade = paint(128, 128)
  const falloff = shade.ctx.createRadialGradient(64, 64, 6, 64, 64, 64)
  falloff.addColorStop(0, '#13211cec')
  falloff.addColorStop(0.62, '#1120257c')
  falloff.addColorStop(1, '#17262700')
  shade.ctx.fillStyle = falloff
  shade.ctx.fillRect(0, 0, 128, 128)
  const shadowMap = new T.CanvasTexture(shade.canvas)
  const shadow = new T.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false })
  textures.push(shadowMap)
  materials.push(shadow)
  function contact(parent: T.Object3D, x: number, y: number, z: number, w: number, d: number) {
    const mesh = new T.Mesh(panel, shadow)
    mesh.position.set(x, y, z)
    mesh.rotation.x = -Math.PI / 2
    mesh.scale.set(w / 2.73, d / 1.485, 1)
    mesh.raycast = () => {}
    parent.add(mesh)
  }
  contact(cart, 0.08, -0.986, -0.12, 4.5, 2.2)
  contact(tree, 0.45, 0.013, -0.42, 3.5, 2.5)
  for (const x of Object.values(centers)) contact(scene, x + 0.3, 0.012, -0.65, 11, 3.5)
  return {
    cart,
    lamp,
    tree,
    project,
    dispose() {
      for (const mesh of instances) mesh.dispose()
      for (const mesh of doors.values()) mesh.geometry.dispose()
      for (const item of [...shapes, panel, ...materials, ...textures]) item.dispose()
    },
  }
}
