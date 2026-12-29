import * as T from 'three/webgpu'
import { dot, normalView, positionViewDirection, reflector, vec3 } from 'three/tsl'
import { plantAtrium } from './planting'
import type { Pose } from './tour'
import type { RegisterSurfaces, Surface } from './surfaces'

type Solid = { transform: T.Matrix4; target: Surface }

// Assign the architectural address before grouping instances for rendering.
function section(path: string, title: string) {
  return (key: string, name: string, number?: number): Surface => ({
    id: path + '.' + key + (number === undefined ? '' : '.' + number),
    label: (title ? title + ' ' : '') + name + (number === undefined ? '' : ' ' + number + '번'),
  })
}
const part = section('atrium', '')
const sideKey = (side: number) => (side < 0 ? 'west' : 'east')
const sideLabel = (side: number) => (side < 0 ? '서측' : '동측')

// Keep the old wall's unit box coordinates. Existing ink can cross the opening
// and attach to the lintel and both jambs with one saved surface address.
function lobbyWall() {
  const x = 6.3 / 19
  const y = 4.36 / 12 - 0.5
  const outline = new T.Shape()
  outline.moveTo(-0.5, -0.5)
  outline.lineTo(-x, -0.5)
  outline.lineTo(-x, y)
  outline.lineTo(x, y)
  outline.lineTo(x, -0.5)
  outline.lineTo(0.5, -0.5)
  outline.lineTo(0.5, 0.5)
  outline.lineTo(-0.5, 0.5)
  outline.closePath()
  const wall = new T.ExtrudeGeometry(outline, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5)
  const { position, uv } = wall.attributes
  for (let i = 0; i < position.count; i++) uv.setXY(i, 0.5 - position.getX(i), position.getY(i) + 0.5)
  return wall
}

/** A fixed seed keeps the surface grain independent of the runtime's simulation stream. */
function grain(vertical = false) {
  let seed = vertical ? 153 : 71
  const sample = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const ctx = canvas.getContext('2d')!
  const pixels = ctx.createImageData(512, 512)
  const bands = Array.from({ length: 512 }, () => sample() * 12)
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const i = 4 * (y * 512 + x)
      const value = 215 + sample() * 35 + (vertical ? bands[x] - 6 : 0)
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = value
      pixels.data[i + 3] = 255
    }
  ctx.putImageData(pixels, 0, 0)
  for (let i = 0; i < 3800; i++) {
    const r = sample()
    ctx.fillStyle = r > 0.25 ? '#291b0811' : '#fffaee51'
    ctx.fillRect(sample() * 512, sample() * 512, r * 2, r * (vertical ? 65 : 2))
  }
  if (vertical)
    for (const x of [32, 480])
      for (const y of [42, 470]) {
        ctx.fillStyle = '#33312b70'
        ctx.beginPath()
        ctx.arc(x, y, 2.9, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#f2f0ea88'
        ctx.fillRect(x - 1.5, y + 2.6, 3, 1.7)
      }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** A planted, split-flight gallery. Distances are in metres, the upper floor is 3.74 m high. */
export function createAtrium(register: RegisterSurfaces) {
  const scene = new T.Scene(),
    root = new T.Group()
  scene.background = new T.Color(0xe4edf5)
  scene.fog = new T.FogExp2(0xbdd1d6, 0.011)
  scene.add(root)
  const sky = new T.HemisphereLight(0xeaf6ff, 0xffe6cc, 1.82)
  const sun = new T.DirectionalLight(0xfff1d3, 2.35)
  sun.position.set(-5.2, 15, 4.5)
  sun.target.position.set(2, 0, -3)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 14, bottom: -14, near: 0.3, far: 42 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.00018
  sun.shadow.normalBias = 0.014
  sun.shadow.radius = 3
  sun.shadow.autoUpdate = false
  sun.shadow.needsUpdate = true
  scene.add(sun, sun.target, sky)
  const grainMap = grain(),
    wallMap = grain(true)
  const cube = new T.BoxGeometry()
  const groups = new Map<T.Material, Solid[]>()
  const extras: T.BufferGeometry[] = []
  const materials: T.Material[] = []
  const solids: T.InstancedMesh[] = []
  function finish(color: number, map: T.Texture | null = null, metalness = 0) {
    const mat = new T.MeshStandardMaterial({ color, map, metalness, roughness: metalness ? 0.4 : 0.82 })
    materials.push(mat)
    return mat
  }
  function emit(color: number) {
    const mat = new T.MeshBasicMaterial({ color })
    materials.push(mat)
    return mat
  }
  const slab = finish(0xe1dcd0, grainMap),
    edge = finish(0xf3efe6, grainMap),
    concrete = finish(0xacafa8, wallMap)
  const stair = finish(0x989b95, grainMap),
    stone = finish(0xb1b2ad, grainMap),
    joint = finish(0x474943),
    iron = finish(0x343b39, null, 0.22)
  const oak = finish(0xa57850, grainMap),
    bronze = finish(0xb49768, null, 0.4),
    walnut = finish(0x61452e)
  const soil = finish(0x24271d),
    dark = finish(0x202827),
    glass = finish(0x324444, null, 0.35)
  const light = emit(0xffe3ad),
    daylight = emit(0xc3d5db)
  const block = (
    target: Surface,
    material: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) => {
    const list = groups.get(material) ?? []
    list.push({
      target,
      transform: new T.Matrix4().compose(
        new T.Vector3(x, y, z),
        new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)),
        new T.Vector3(w, h, d),
      ),
    })
    groups.set(material, list)
  }
  function tiled(zone: ReturnType<typeof section>, width: number, near: number, far: number, y: number) {
    block(zone('joints', '줄눈'), joint, 0, y - 0.085, (near + far) / 2, width, 0.14, near - far)
    const n = Math.ceil((near - far) / 1.65),
      depth = (near - far) / n
    for (let i = 0; i < n; i++)
      for (let x = -5; x < 5; x++) {
        block(
          zone('tile.' + (i + 1) + '.' + (x + 6), '바닥 ' + (i + 1) + '행 ' + (x + 6) + '열'),
          (i + x) % 4 ? stone : stair,
          ((x + 0.5) * width) / 10,
          y - 0.026,
          far + depth * (i + 0.5),
          width / 10 - 0.012,
          0.052,
          depth - 0.012,
        )
      }
  }
  tiled(section('atrium.floor.entry', '하부 로비'), 20, 15, 5.55, 0)
  tiled(section('atrium.floor.side', '계단 옆 통로'), 20, 5.55, -0.31, 0)
  tiled(section('atrium.floor.upper', '상부 전시실'), 19, -3.85, -16, 3.74)
  tiled(section('atrium.floor.landing', '계단참'), 9.1, 1.48, 0.22, 1.87)
  const slope = Math.atan2(0.17, 0.37)
  for (let flight = 0; flight < 2; flight++) {
    const near = flight === 0 ? 5.55 : 0.22
    for (let i = 0; i < 11; i++) {
      const n = flight * 11 + i + 1
      const part = section('atrium.stair.' + n, '계단 ' + n + '단')
      const y = n * 0.17,
        z = near - i * 0.37
      block(part('riser', '앞면'), stair, 0, y - 0.102, z - 0.188, 8.96, 0.18, 0.376)
      block(part('tread', '디딤판'), stone, 0, y - 0.021, z - 0.177, 8.98, 0.042, 0.405)
      block(part('joint', '앞면 줄눈'), joint, 0, y - 0.054, z + 0.002, 8.94, 0.021, 0.004)
      block(part('edge', '디딤판 모서리'), edge, 0, y - 0.015, z + 0.025, 8.96, 0.016, 0.003)
      for (const sign of [-1, 1])
        block(
          part(sideKey(sign) + '.inlay', sideLabel(sign) + ' 황동선'),
          bronze,
          sign * 4.26,
          y + 0.002,
          z - 0.175,
          0.019,
          0.004,
          0.354,
        )
    }
    const centre = near - 2.035
    for (const side of [-1, 1]) {
      const rail = section(
        'atrium.flight.' + (flight + 1) + '.' + sideKey(side),
        (flight ? '상부' : '하부') + ' 계단 ' + sideLabel(side),
      )
      const y = flight * 1.87 + 0.935
      block(rail('wall', '난간 벽'), concrete, side * 4.63, y - 0.1, centre, 0.46, 1.84, 4.56, slope)
      block(rail('cap', '난간 덮개'), edge, side * 4.63, y + 0.85, centre, 0.5, 0.115, 4.56, slope)
      block(rail('rail', '손잡이'), iron, side * 4.39, y + 0.76, centre, 0.055, 0.065, 4.55, slope)
      block(
        rail('stripe', '손잡이 조명'),
        light,
        side * 4.394,
        y + 0.718,
        centre,
        0.018,
        0.024,
        4.53,
        slope,
      )
      for (let i = 1; i < 11; i += 3) {
        const n = flight * 11 + i
        const t = flight * 1.87 + i * 0.17 + 0.24
        block(
          rail('frame.' + n, n + '단 유도등 테두리'),
          iron,
          side * 4.389,
          t,
          near - i * 0.37,
          0.025,
          0.082,
          0.18,
        )
        block(
          rail('light.' + n, n + '단 유도등'),
          light,
          side * 4.373,
          t,
          near - i * 0.37,
          0.011,
          0.026,
          0.133,
        )
      }
    }
  }
  for (const side of [-1, 1]) {
    const wing = section('atrium.stair.' + sideKey(side), sideLabel(side))
    const x = side * 4.63
    block(wing('landing.wall', '계단참 난간 벽'), concrete, x, 1.36, 0.85, 0.46, 2.64, 1.27)
    block(wing('landing.cap', '계단참 난간 덮개'), edge, x, 2.72, 0.85, 0.5, 0.11, 1.33)
    block(wing('landing.rail', '계단참 손잡이'), iron, side * 4.39, 2.63, 0.85, 0.055, 0.065, 1.34)
    block(wing('post', '계단 입구 기둥'), slab, x, 0.44, 5.88, 0.46, 0.9, 0.76)
    block(wing('post.cap', '계단 입구 기둥 덮개'), edge, x, 0.86, 5.88, 0.5, 0.11, 0.75)
    block(wing('terrace', '상부 단상'), concrete, side * 7.2, 1.68, -2.08, 4.74, 4.1, 3.53)
    block(wing('terrace.edge', '상부 단상 가장자리'), edge, side * 7.2, 3.77, -2.08, 4.76, 0.145, 3.56)
    block(wing('terrace.back', '단상 하부 벽'), dark, side * 7.2, 1.91, -0.29, 4.45, 2.82, 0.07)
    for (let i = 0; i < 26; i++)
      block(
        wing('terrace.slat', '단상 하부 목재 루버', i + 1),
        walnut,
        side * (4.92 + i * 0.177),
        1.91,
        -0.233,
        0.08,
        2.81,
        0.07,
      )
  }
  // Deep reveals and bronze jambs separate the warm timber alcove from the cool stair hall.
  block(part('gallery.back', '전시실 안쪽 벽'), dark, 0, 7.12, -15.3, 20, 11, 0.28)
  for (let i = 0; i < 54; i++) {
    block(
      part('gallery.panel', '전시실 목재 패널', i + 1),
      i % 5 ? oak : walnut,
      -9.25 + i * 0.352,
      6.63,
      -15.09,
      0.336,
      5.8,
      0.11,
    )
  }
  block(part('gallery.light', '전시실 간접 조명'), light, 0, 8.01, -14.96, 18, 0.055, 0.05)
  block(part('door.reveal', '상부 출입문 안쪽 벽'), iron, 4.03, 5.13, -10.95, 5.6, 2.8, 1.24)
  block(part('door.glass', '상부 유리 출입문'), glass, 4.03, 5.21, -10.29, 5, 2.83, 0.12)
  for (const [i, x] of [1.55, 4.03, 6.51].entries())
    block(part('door.jamb', '상부 출입문 문틀', i + 1), bronze, x, 5.2, -10.2, 0.047, 2.85, 0.06)
  block(part('door.light', '상부 출입문 조명'), light, 4.03, 6.46, -10.2, 5.03, 0.052, 0.055)
  // Recessed backing keeps the sky out of the joints without filling the doorway.
  block(part('north.top', '정면 상부 벽 줄눈'), joint, 0, 9.47, -9.86, 19, 5.25, 0.08)
  block(part('north.west', '정면 서측 벽 줄눈'), joint, -4.06, 5.25, -9.88, 10.85, 3.3, 0.08)
  block(part('north.east', '정면 동측 벽 줄눈'), joint, 8.24, 5.25, -9.88, 3.5, 3.3, 0.08)
  for (const [col, x] of [-8.58, -6.77, -4.96, -3.15, -1.34, 0.47, 7.39, 9.2].entries()) {
    for (let i = 0; i < 2; i++)
      block(
        part('north.' + (i ? 'upper' : 'lower'), i ? '정면 상부 벽 패널' : '정면 하부 벽 패널', col + 1),
        i ? concrete : slab,
        x,
        5.89 + 4.32 * i,
        -9.59,
        1.8,
        4.306,
        0.37,
      )
  }
  for (let i = 0; i < 6; i++) {
    const x = 1.82 + i * 0.83
    block(part('door.lintel', '출입문 위 벽 패널', i + 1), slab, x, 8.14, -9.59, 0.82, 2.31, 0.37)
    block(part('door.upper', '출입문 위 천장 패널', i + 1), concrete, x, 10.73, -9.59, 0.82, 2.84, 0.37)
  }
  block(part('door.beam', '상부 출입문 가로보'), iron, 3.98, 6.94, -9.9, 5.4, 0.1, 1.1)
  for (let i = 0; i < 35; i++)
    block(
      part('door.slat', '출입문 목재 차양', i + 1),
      oak,
      1.41 + i * 0.15,
      6.87,
      -9.87,
      0.065,
      0.15,
      1.21,
    )
  block(part('canopy.roof', '출입문 차양 지붕'), slab, 4.05, 6.96, -8.76, 6.0, 0.18, 1.72)
  block(part('canopy.light', '차양 하부 조명'), light, 4.05, 6.86, -8.03, 5.87, 0.035, 0.06)
  for (const [i, x] of [1.16, 6.93].entries())
    block(part('canopy.post', '차양 기둥', i + 1), iron, x, 5.33, -8.27, 0.16, 3.18, 0.18)
  for (let i = 0; i < 22; i++)
    block(
      part('north.screen', '정면 목재 루버', i + 1),
      oak,
      -8.91 + i * 0.144,
      7.7,
      -9.3,
      0.08,
      7.87,
      0.14,
    )
  for (let i = 0; i < 9; i++) {
    block(
      part('east.panel', '동측 벽 패널', i + 1),
      slab,
      8.94,
      5.32,
      -8.78 + i * 1.47,
      0.42,
      10.6,
      1.455,
    )
    block(
      part('west.panel', '서측 목재 벽 패널', i + 1),
      walnut,
      -9.19,
      5.82,
      -8.78 + i * 1.47,
      0.34,
      11.7,
      1.457,
    )
  }
  // Long gallery openings, clerestory, deep slab and skylight grid.
  for (let j = 0; j < 13; j++) {
    const z = -9 + j * 1.84
    block(part('east.clerestory', '동측 천장 벽 패널', j + 1), concrete, 9.12, 11.48, z, 0.57, 2.2, 1.83)
    block(part('roof.cross', '천창 가로 프레임', j + 1), slab, 0, 12.21, z, 19, 0.62, 0.29)
  }
  block(part('east.garden', '수직 정원 지지벽'), iron, 8.72, 5.71, -2.98, 0.09, 9.95, 13.39)
  block(part('west.glass', '서측 하부 유리창'), glass, -8.76, 2.35, -2.98, 0.09, 4.7, 13.39)
  block(part('west.window', '서측 상부 채광창'), daylight, -8.86, 7.7, -2.98, 0.06, 6.02, 13.39)
  for (let j = 0; j < 5; j++)
    block(
      part('west.mullion', '서측 창 세로틀', j + 1),
      iron,
      -8.78,
      7.67,
      -8.29 + j * 2.68,
      0.1,
      6.04,
      0.056,
    )
  for (const [i, y] of [4.71, 8.32].entries())
    block(part('west.transom', '서측 창 가로틀', i + 1), iron, -8.72, y, -2.98, 0.14, 0.11, 13.4)
  // Complete the lower lobby so a visitor can turn around on the upper landing.
  const entrance = new T.Mesh(lobbyWall(), concrete)
  entrance.position.set(0, 6, 14.7)
  entrance.scale.set(19, 12, 0.38)
  entrance.castShadow = entrance.receiveShadow = true
  root.add(entrance)
  extras.push(entrance.geometry)
  register(entrance, [part('lobby.wall', '로비 입구 벽')])
  block(part('lobby.ceiling', '로비 천장'), slab, 0, 11.48, 12.1, 19, 0.82, 5.2)
  // One reflected view for all six bays. The physical glazing transmits the
  // courtyard while the inner face reflects the stair hall at grazing angles.
  const reflection = reflector({ resolutionScale: 0.5, bounces: false })
  reflection.target.position.set(0, 2.18, 14.35)
  reflection.target.rotation.y = Math.PI
  root.add(reflection.target)
  const glazing = new T.MeshPhysicalNodeMaterial()
  glazing.ior = 1.52
  glazing.thickness = 0.018
  glazing.transmission = 1
  glazing.roughness = 0.045
  const grazing = dot(normalView, positionViewDirection).abs().clamp().oneMinus().pow(5)
  const reflectance = grazing.mul(0.82).add(0.18)
  glazing.colorNode = vec3(0.67, 0.87, 0.9).mul(reflectance.oneMinus())
  glazing.emissiveNode = reflection.rgb.mul(reflectance)
  materials.push(glazing)
  block(part('lobby.glass', '로비 유리 출입문'), glazing, 0, 2.18, 14.42, 12.6, 4.36, 0.14)
  block(part('lobby.sill', '로비 출입문 하부틀'), bronze, 0, 0.055, 14.29, 12.6, 0.11, 0.12)
  for (const side of [-1, 1]) {
    const pull = section('atrium.lobby.' + sideKey(side), '로비 ' + sideLabel(side))
    block(pull('pull', '문손잡이'), bronze, side * 0.19, 1.21, 14.17, 0.046, 1.28, 0.055)
    for (const [i, y] of [0.73, 1.69].entries())
      block(pull('bracket', '손잡이 지지대', i + 1), iron, side * 0.19, y, 14.26, 0.04, 0.04, 0.18)
  }
  block(part('lobby.canopy', '로비 출입문 차양'), slab, 0, 4.5, 13.74, 13.2, 0.25, 1.85)
  block(part('lobby.light', '로비 출입문 조명'), light, 0, 4.36, 12.88, 12.85, 0.035, 0.055)
  for (let i = -3; i <= 3; i++)
    block(
      part('lobby.frame', '로비 출입문 문틀', i + 4),
      bronze,
      i * 2.09,
      2.18,
      14.29,
      0.082,
      4.36,
      0.12,
    )
  for (const side of [-1, 1]) {
    const wing = section('atrium.gallery.' + sideKey(side), sideLabel(side))
    block(wing('ceiling', '천장 가장자리'), slab, side * 8.2, 11, 1.97, 2.24, 0.73, 25.4)
    block(wing('wall', '로비 벽'), concrete, side * 9.04, 5.63, 9.11, 0.43, 11.3, 10.96)
    for (let i = 0; i < 4; i++) {
      const z = 5.06 + 2.68 * i
      block(wing('column', '로비 기둥', i + 1), slab, side * 8.58, 5.46, z - 1.3, 0.52, 10.97, 0.23)
      block(wing('glass', '로비 채광창', i + 1), daylight, side * 8.8, 7.3, z, 0.035, 4.8, 2.38)
      block(wing('frame', '로비 창 세로틀', i + 1), iron, side * 8.68, 7.3, z, 0.09, 4.8, 0.055)
      block(wing('timber', '로비 목재 패널', i + 1), oak, side * 8.75, 2.28, z, 0.12, 4.56, 2.38)
    }
    for (let i = 0; i < 15; i++)
      block(
        wing('slat', '입구 목재 루버', i + 1),
        oak,
        side * (6.66 + 0.14 * i),
        5.5,
        14.34,
        0.085,
        11,
        0.22,
      )
    block(wing('soffit', '천장 돌림띠'), slab, side * 8.59, 9.99, -2.96, 0.45, 0.38, 13.5)
    for (let i = 0; i < 6; i++)
      block(
        wing('pier', '회랑 기둥', i + 1),
        slab,
        side * 8.56,
        5.66,
        -9.63 + i * 2.68,
        0.48,
        10.8,
        0.12,
      )
  }
  for (let i = -4; i <= 4; i++)
    block(part('roof.length', '천창 세로 프레임', i + 5), slab, i * 2.06, 12.22, 0.5, 0.27, 0.59, 21.3)
  for (const [i, z] of [-7.3, -2.4, 2.5, 7.4].entries())
    block(part('roof.beam', '천장 가로보', i + 1), concrete, 0, 11.58, z, 18.9, 0.73, 0.44)
  for (const [i, x] of [-7.9, -5.8, -3.7, -1.6, 0.5, 2.6, 4.7, 6.8].entries()) {
    block(part('north.seam', '정면 벽 가로 줄눈', i + 1), dark, x, 7.98, -9.33, 2.085, 0.023, 0.04)
  }
  // Inset circular gallery relief, cast as two concentric brass rings in front of recessed stone.
  const mount = (
    target: Surface,
    geometry: T.BufferGeometry,
    material: T.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    extras.push(geometry)
    const object = new T.Mesh(geometry, material)
    object.position.set(x, y, z)
    object.castShadow = object.receiveShadow = true
    root.add(object)
    register(object, [target])
  }
  mount(
    part('relief.mount', '원형 장식 받침'),
    new T.CylinderGeometry(1.59, 1.59, 0.11, 96).rotateX(Math.PI / 2),
    joint,
    -2.55,
    6.7,
    -9.3,
  )
  mount(
    part('relief.panel', '원형 장식 석판'),
    new T.CylinderGeometry(1.52, 1.52, 0.17, 96).rotateX(Math.PI / 2),
    concrete,
    -2.55,
    6.7,
    -9.24,
  )
  for (const [id, label, radius, tube] of [
    ['outer', '바깥 고리', 1.55, 0.026],
    ['inner', '안쪽 고리', 1.21, 0.038],
  ] as const)
    mount(
      part('relief.' + id, '원형 장식 ' + label),
      new T.TorusGeometry(radius, tube, 8, 96),
      bronze,
      -2.55,
      6.7,
      -9.12,
    )
  for (let i = 0; i <= 12; i++) {
    const offset = (i - 6) * 0.165
    const h = 2 * Math.sqrt(1.2 ** 2 - offset ** 2)
    block(
      part('relief.strip', '원형 장식 세로살', i + 1),
      i % 3 === 0 ? bronze : walnut,
      -2.55 + offset,
      6.7,
      -9.08,
      0.092,
      h,
      0.08,
    )
  }
  function planter(
    bed: ReturnType<typeof section>,
    x: number,
    y: number,
    z: number,
    w: number,
    d: number,
    h: number,
  ) {
    block(bed('base', '화단 벽'), slab, x, y + h / 2, z, w, h, d)
    block(bed('rim', '화단 테두리'), edge, x, y + h - 0.036, z, w + 0.045, 0.075, d + 0.045)
    block(bed('soil', '화단 흙'), soil, x, y + h + 0.004, z, w - 0.19, 0.016, d - 0.19)
  }
  planter(section('atrium.planter.east', '동측'), 6.85, 0, 5.3, 3.1, 2.2, 0.8)
  planter(section('atrium.planter.west', '서측'), -7.05, 3.75, -4.2, 3.1, 1.6, 0.9)
  // The courtyard is part of the same scene so its depth follows the viewer.
  tiled(section('atrium.court.floor', '중정'), 30, 29, 15, 0)
  block(part('court.wall', '중정 담장'), slab, 0, 1.24, 28.7, 30, 2.48, 0.24)
  for (const side of [-1, 1]) {
    const court = section('atrium.court.' + sideKey(side), '중정 ' + sideLabel(side))
    planter(court, side * 5.25, 0, 20, 5.8, 3.6, 0.48)
    block(court('wall', '담장'), concrete, side * 12.4, 1.6, 21.8, 0.3, 3.2, 14)
    for (let i = 0; i < 34; i++)
      block(court('slat', '목재 루버', i + 1), oak, side * (3.6 + i * 0.26), 1.86, 26, 0.13, 3.72, 0.23)
  }
  for (const [mat, transforms] of groups) {
    const mesh = new T.InstancedMesh(cube, mat, transforms.length)
    transforms.forEach(({ transform }, i) => mesh.setMatrixAt(i, transform))
    register(
      mesh,
      transforms.map(({ target }) => target),
    )
    mesh.castShadow = mesh.receiveShadow = mat !== glazing && !(mat instanceof T.MeshBasicMaterial)
    root.add(mesh)
    solids.push(mesh)
  }
  const release = plantAtrium(root, register)
  // The reflector caches its render target per camera.
  const eye = new T.PerspectiveCamera(55, 16 / 9, 0.075, 90)
  function camera(pose: Pose) {
    if (eye.fov !== pose.fov) {
      eye.fov = pose.fov
      eye.updateProjectionMatrix()
    }
    eye.position.set(pose.x, pose.y, pose.z)
    const a = (pose.yaw * Math.PI) / 180,
      b = (pose.pitch * Math.PI) / 180
    eye.lookAt(
      pose.x + Math.sin(a) * Math.cos(b),
      pose.y + Math.sin(b),
      pose.z - Math.cos(a) * Math.cos(b),
    )
    eye.updateMatrixWorld()
    return eye
  }
  return {
    scene,
    camera,
    dispose() {
      release()
      reflection.dispose()
      sun.shadow.dispose()
      for (const mesh of solids) mesh.dispose()
      for (const material of materials) material.dispose()
      for (const geometry of extras) geometry.dispose()
      cube.dispose()
      grainMap.dispose()
      wallMap.dispose()
    },
  }
}
