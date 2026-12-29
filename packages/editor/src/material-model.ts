import { z } from 'zod'
import {
  boxMesh,
  cylinderMesh,
  loadModelGltf,
  planeMesh,
  sphereMesh,
  type Mesh,
  type Vec3,
} from '@everlight/rendering/host'
import {
  createMaterialGraph,
  materialPrimitives,
  displaceMaterialMesh,
  exportMaterialGlb,
  materialMeshAttributes,
  materialSamples,
  materialVertexMask,
  materialMeshPaintMask,
  materialMeshBrush,
  restoreMaterial,
  staticMaterialMaps,
  type MaterialMeshStroke,
  type MaterialTile,
  type MaterialGraphFile,
  type MaterialLossApproval,
} from '@everlight/rendering/material'
import { grid, previewExtent, type Frame, type MaterialDesk } from './material-desk'
import type { MaterialLight } from './material-stage'

export const shapes = {
  sphere: '구',
  plane: '평면',
  cylinder: '원통',
  box: '상자',
  building: '건물 입면',
  custom: '사용자 메시',
}
export const mappings = { uv: 'UV', plane: '평면 XY', world: '월드 XZ', triplanar: '삼면 투영' }
type MeshShape = keyof typeof shapes
type Mapping = keyof typeof mappings
type Sky = { name: string; width: number; height: number; rgb: Float32Array }
export type ModelHit = { part: number; face: number; point: Vec3 }
type Slot = {
  path: string
  file: MaterialGraphFile
  as: string
  frame: Frame
  inputs?: Readonly<Record<string, number>>
}
export type ModelPreview = {
  shape: MeshShape
  meshes: readonly Mesh[]
  custom?: readonly Mesh[]
  light: MaterialLight
  sky?: Sky
  yaw: number
  pitch: number
  distance: number
  exposure: number
  azimuth: number
  mapping: Mapping
  scale: number
  depth: number
  pick?: ModelHit
  slots: Map<string, Slot>
  strokes: Map<number, MaterialMeshStroke[]>
  brush: boolean
  radius: number
  erase: boolean
  hardware: boolean
}
const sessions = new WeakMap<MaterialDesk, ModelPreview>()
export function materialModel(desk: MaterialDesk) {
  let model = sessions.get(desk)
  if (!model) {
    model = {
      shape: 'sphere',
      meshes: [],
      light: 'studio',
      yaw: 0,
      pitch: 0.15,
      distance: 2,
      exposure: 0,
      azimuth: 0.7,
      mapping: 'uv',
      scale: 1,
      depth: 0,
      slots: new Map(),
      strokes: new Map(),
      radius: 0.09,
      brush: false,
      erase: false,
      hardware: true,
    }
    setModelShape(model, 'sphere')
    model.hardware = true
    sessions.set(desk, model)
  }
  return model
}
const byShape = new WeakMap<
  ModelPreview,
  Map<MeshShape, Pick<ModelPreview, 'slots' | 'pick' | 'strokes' | 'meshes'>>
>()

// Every facade component has its own UV chart and a permanent part name.
function facade() {
  const parts: Mesh[] = []
  function block(name: string, size: Vec3, center: Vec3) {
    const box = boxMesh(name, size)
    parts.push({ ...box, positions: box.positions.map((v, i) => v + center[i % 3]) })
  }
  block('외벽', [0.98, 0.93, 0.54], [0, 0, 0])
  block('기단', [1, 0.075, 0.59], [0, -0.447, 0])
  block('처마', [1.065, 0.048, 0.635], [0, 0.465, 0])
  block('층간 띠', [1, 0.035, 0.59], [0, -0.02, 0])
  block('현관', [0.198, 0.36, 0.037], [0, -0.23, 0.29])
  block('차양', [0.28, 0.036, 0.18], [0, -0.048, 0.325])
  for (const z of [-1, 1])
    for (const y of [-1, 1])
      for (const x of [-1, 0, 1]) {
        if (z === 1 && y === -1 && x === 0) continue
        const name = (z === 1 ? '전면' : '후면') + ' ' + (y === 1 ? '2층' : '1층') + ' ' + (x + 2)
        const cx = x * 0.31,
          cy = y === 1 ? 0.217 : -0.195
        block(name + ' 창틀', [0.21, 0.25, 0.035], [cx, cy, z * 0.28])
        block(name + ' 창', [0.176, 0.213, 0.02], [cx, cy, z * 0.305])
        block(name + ' 창턱', [0.234, 0.022, 0.078], [cx, cy - 0.133, z * 0.296])
      }
  return parts
}
/** Only fill unassigned facade details. These are ordinary graph files, so
 * picking a trim or window opens an editable material just like the wall. */
export function furnishFacade(desk: MaterialDesk, model: ModelPreview) {
  if (model.shape !== 'building') throw Error('건물 입면을 먼저 선택하세요.')
  const definitions = [
    ['창', [0.031, 0.09, 0.14], 0.13, 0.63],
    ['창틀', [0.12, 0.13, 0.125], 0.32, 0.65],
    ['현관', [0.105, 0.055, 0.029], 0.58, 0],
    ['석재', [0.41, 0.37, 0.32], 0.84, 0],
  ] as const
  const slots = definitions.map(([name, color, roughness, metallic]) => {
    const graph = createMaterialGraph({ functions: { 'surface@1': materialPrimitives['surface@1'] } })
    const start = performance.now()
    const result = graph.apply({
      op: 'add',
      as: 'finish',
      use: 'surface@1',
      options: { color: [...color], roughness, metallic },
    })
    if (!result.ok || !result.value.valid) throw Error('기본 표면을 만들 수 없습니다.')
    const baked = graph.inspect('finish', 'value', { width: 16, height: 16, extentM: [1, 1] })
    if (!baked.ok) throw Error(baked.error.message)
    const { digest, finish } = result.value
    return {
      path: '건물/' + name,
      as: 'finish',
      file: graph.save(),
      inputs: { ...desk.inputs },
      frame: { tile: baked.value, report: { digest }, finish, digest, ms: performance.now() - start },
    }
  })
  model.meshes.forEach(({ id }, i) => {
    if (id === '외벽' || model.slots.has(String(i))) return
    model.slots.set(
      String(i),
      slots[id.endsWith(' 창') ? 0 : id.endsWith(' 창틀') ? 1 : id === '현관' ? 2 : 3],
    )
  })
}
export function setModelShape(model: ModelPreview, shape: MeshShape) {
  const meshes =
    shape === 'sphere'
      ? [sphereMesh('sphere', { segments: 48 })]
      : shape === 'plane'
        ? [planeMesh('plane', { segments: 28 })]
        : shape === 'box'
          ? [boxMesh('box')]
          : shape === 'building'
            ? facade()
            : shape === 'cylinder'
              ? [cylinderMesh('cylinder', { segments: 64 })]
              : model.custom
  if (!meshes?.length) throw Error('먼저 GLB 메시를 불러오세요.')
  const cache = byShape.get(model) ?? new Map()
  byShape.set(model, cache)
  if (model.meshes.length)
    cache.set(model.shape, {
      slots: model.slots,
      strokes: model.strokes,
      pick: model.pick,
      meshes: model.meshes,
    })
  const saved = cache.get(shape)
  const state = shape === 'custom' && saved?.meshes !== meshes ? undefined : saved
  model.shape = shape
  model.meshes = meshes
  model.pick = state?.pick
  model.hardware = false
  model.slots = state?.slots ?? new Map()
  model.strokes = state?.strokes ?? new Map()
  model.yaw = shape === 'building' ? 0.32 : 0
  model.pitch = shape === 'plane' ? 1.35 : 0.24
}

const xyz = (data: ArrayLike<number>, i: number): Vec3 => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]
const normalize = (x: number, y: number, z: number): Vec3 => {
  const n = Math.hypot(x, y, z) || 1
  return [x / n, y / n, z / n]
}
const mod = (x: number) => x - Math.floor(x)
const clamp = (x: number) => Math.max(0, Math.min(1, x))
const key = (part: number, face?: number) => (face === undefined ? String(part) : part + '/' + face)
export function assigned(model: ModelPreview, part: number, face: number) {
  return model.slots.get(key(part, face)) ?? model.slots.get(key(part)) ?? model.slots.get('*')
}
export function assignModel(
  desk: MaterialDesk,
  model: ModelPreview,
  scope: 'object' | 'part' | 'face',
  clear = false,
) {
  const { pick } = model
  if (!pick && scope !== 'object') throw Error('적용할 면을 먼저 선택하세요.')
  const id = scope === 'object' ? '*' : key(pick!.part, scope === 'face' ? pick!.face : undefined)
  if (clear) {
    model.slots.delete(id)
    return
  }
  const { current, state } = desk
  if (desk.busy || !current || !state.out || !state.valid || current.digest !== state.digest)
    throw Error('현재 선언을 먼저 베이크하세요.')
  model.slots.set(id, {
    frame: current,
    path: desk.path,
    file: desk.graph.save(),
    as: state.out.ref,
    inputs: { ...desk.inputs },
  })
}

export async function loadMaterialMeshes(file: File) {
  const answer = await loadModelGltf(await file.arrayBuffer(), { revision: 1 })
  if (!answer.ok) throw Error(answer.error.message ?? answer.error.code)
  const { instances } = answer.value.artifact
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  const meshes = instances.map(({ mesh, matrix: m, part, id }): Mesh => {
    const positions = mesh.positions.slice(),
      normals = mesh.normals.slice()
    const a = [m[0], m[1], m[2]],
      b = [m[3], m[4], m[5]],
      c = [m[6], m[7], m[8]]
    const cross = (x: number[], y: number[]) => [
      x[1] * y[2] - x[2] * y[1],
      x[2] * y[0] - x[0] * y[2],
      x[0] * y[1] - x[1] * y[0],
    ]
    const na = cross(b, c),
      nb = cross(c, a),
      nc = cross(a, b)
    const sign = Math.sign(a[0] * na[0] + a[1] * na[1] + a[2] * na[2])
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i],
        y = positions[i + 1],
        z = positions[i + 2]
      const n = normals.slice(i, i + 3)
      for (let k = 0; k < 3; k++) {
        const v = a[k] * x + b[k] * y + c[k] * z + m[9 + k]
        positions[i + k] = v
        lo[k] = Math.min(lo[k], v)
        hi[k] = Math.max(hi[k], v)
        normals[i + k] = sign * (na[k] * n[0] + nb[k] * n[1] + nc[k] * n[2])
      }
      normals.set(normalize(normals[i], normals[i + 1], normals[i + 2]), i)
    }
    return { id: part + '/' + id, positions, normals, indices: mesh.indices, uvs: mesh.uvs }
  })
  const size = Math.max(...hi.map((x, i) => x - lo[i]))
  if (!Number.isFinite(size) || size <= 0) throw Error('면적이 있는 메시가 필요합니다.')
  for (const mesh of meshes)
    for (let i = 0; i < mesh.positions.length; i++) {
      const k = i % 3
      mesh.positions[i] = (mesh.positions[i] - (lo[k] + hi[k]) * 0.5) / size
    }
  return meshes
}

/** Decode a standard north-up, left-to-right Radiance RGBE equirectangular probe.
 * Reject truncated or repeated runs instead of reading beyond a user-supplied image. */
export function decodeMaterialSky(bytes: Uint8Array, name: string): Sky {
  let index = 0
  const invalid = () => {
    throw Error('지원하는 HDR 형식은 Radiance RGBE -Y +X입니다.')
  }
  const line = () => {
    const end = bytes.indexOf(10, index)
    if (end < index || end - index > 4096) invalid()
    const s = new TextDecoder().decode(bytes.subarray(index, end)).trim()
    index = end + 1
    return s
  }
  if (!line().match(/^#\?(RADIANCE|RGBE)$/)) invalid()
  while (line()) {}
  const match = /^-Y (\d+) \+X (\d+)$/.exec(line())
  if (!match) return invalid()
  const h = Number(match[1]),
    w = Number(match[2])
  if (!w || !h || w * h > 16777216) invalid()
  const rgb = new Float32Array(w * h * 3)
  const read = () => (index < bytes.length ? bytes[index++] : invalid())
  const row = new Uint8Array(w * 4)
  for (let y = 0; y < h; y++) {
    if (
      w >= 8 &&
      w <= 32767 &&
      bytes[index] === 2 &&
      bytes[index + 1] === 2 &&
      (bytes[index + 2] & 128) === 0
    ) {
      index += 2
      if (read() * 256 + read() !== w) invalid()
      for (let c = 0; c < 4; c++)
        for (let x = 0; x < w;) {
          const code = read(),
            n = code > 128 ? code - 128 : code
          if (!n || x + n > w) invalid()
          const v = code > 128 ? read() : 0
          for (let k = 0; k < n; k++) row[4 * x++ + c] = code > 128 ? v : read()
        }
    } else for (let i = 0; i < row.length; i++) row[i] = read()
    for (let x = 0; x < w; x++) {
      const e = row[4 * x + 3],
        scale = e ? 2 ** (e - 136) : 0
      for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = (row[x * 4 + c] + 0.5) * scale
    }
  }
  return { width: w, height: h, rgb, name }
}

function planeCoordinates(mapping: Mapping, p: Vec3, n: Vec3, uv: readonly number[], scale: number) {
  if (mapping === 'uv') return [[uv[0] * scale, uv[1] * scale, 1]]
  const [x, y, z] = p.map((v) => v * scale)
  if (mapping === 'plane') return [[x + 0.5, 0.5 - y, 1]]
  if (mapping === 'world') return [[x + 0.5, z + 0.5, 1]]
  const [a, b, c] = n.map((v) => v ** 4),
    s = a + b + c || 1
  return [
    [z + 0.5, 0.5 - y, a / s],
    [x + 0.5, z + 0.5, b / s],
    [x + 0.5, 0.5 - y, c / s],
  ]
}
const tileIndex = (t: MaterialTile, u: number, v: number) =>
  Math.floor(mod(v) * t.height) * t.width + Math.floor(mod(u) * t.width)
export function modelGeometry(model: ModelPreview, frame: Frame) {
  return model.meshes.map((mesh, part) => {
    if (!model.depth) return mesh
    const values = new Float32Array(mesh.positions.length / 3)
    const weights = new Uint32Array(values.length)
    for (let k = 0; k < mesh.indices.length; k++) {
      const i = mesh.indices[k],
        p = xyz(mesh.positions, i),
        n = xyz(mesh.normals, i)
      const uv = mesh.uvs?.subarray(i * 2, i * 2 + 2) ?? [p[0] + 0.5, 0.5 - p[1]]
      const t = assigned(model, part, Math.floor(k / 3))?.frame.tile ?? frame.tile
      for (const [u, v, w] of planeCoordinates(model.mapping, p, n, Array.from(uv), model.scale)) {
        const sample = restoreMaterial(t, tileIndex(t, u, v))
        values[i] += clamp(sample.relief) * w
      }
      weights[i]++
    }
    return displaceMaterialMesh(
      mesh,
      values.map((n, i) => clamp(n / (weights[i] || 1))),
      model.depth,
    )
  })
}
export const attributes = {
  height: '높이',
  slope: '경사',
  aspect: '방향',
  curvature: '곡률',
  thickness: '두께',
  edge: '모서리 마모',
  cavity: '홈 오염',
  contact: '지면 접촉',
  boundary: '경계',
  occlusion: '근접 차폐',
  paint: '3D 브러시',
}
export function meshMask(model: ModelPreview, attribute: keyof typeof attributes, frame: Frame) {
  const part = model.pick?.part ?? 0
  const geometry = modelGeometry(model, frame)
  const mesh = geometry[part]
  const ground = planeMesh('ground', { width: 4, depth: 4 })
  const floor = geometry.reduce(
    (min, part) => part.positions.reduce((base, n, i) => (i % 3 === 1 ? Math.min(base, n) : base), min),
    Infinity,
  )
  const contact = { ...ground, positions: ground.positions.map((v, i) => (i % 3 === 1 ? floor : v)) }
  if (attribute === 'paint')
    return Array.from(materialMeshPaintMask(mesh, model.strokes.get(part) ?? [], 64, 64))
  const attr = materialMeshAttributes(mesh, { contact, contactRangeM: 0.1 })[attribute]
  return Array.from(materialVertexMask(mesh, attr, 64, 64))
}

/** Perspective-correct software preview. A pixel stores its winning triangle and position so a
 * click always refers to the geometry which actually generated that pixel. */
export function renderMaterialModel(
  model: ModelPreview,
  frame: Frame,
  size: number,
  uvView = false,
  distance = model.distance,
) {
  const pixels = new Uint8ClampedArray(size * size * 4)
  const depth = new Float32Array(size * size).fill(Infinity)
  const parts = new Int32Array(depth.length).fill(-1),
    faces = new Int32Array(depth.length),
    positions = new Float32Array(depth.length * 3)
  const { light, sky, azimuth, exposure, yaw, pitch } = model
  const ca = Math.cos(yaw),
    sa = Math.sin(yaw),
    cb = Math.cos(pitch),
    sb = Math.sin(pitch)
  const view = (x: number, y: number, z: number): Vec3 => [
    x * ca - z * sa,
    y * cb - (x * sa + z * ca) * sb,
    y * sb + (x * sa + z * ca) * cb,
  ]
  const lightVector = normalize(Math.cos(azimuth), light === 'side' ? 0.1 : 0.65, Math.sin(azimuth))
  const intensity = 2 ** exposure
  const encode = (n: number) =>
    Math.round((1 - Math.exp(-Math.max(0, n) * intensity)) ** (1 / 2.2) * 255)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const v = 26 + 23 * (1 - y / size)
      pixels[i] = v
      pixels[i + 1] = v + 3
      pixels[i + 2] = v + 8
      pixels[i + 3] = 255
    }
  modelGeometry(model, frame).forEach((mesh, part) => {
    const points = Array.from({ length: mesh.positions.length / 3 }, (_, i) => {
      const p = xyz(mesh.positions, i),
        normal = xyz(mesh.normals, i)
      const [vx, vy, vz] = view(...p)
      const u = mesh.uvs?.[i * 2] ?? p[0] + 0.5,
        v = mesh.uvs?.[i * 2 + 1] ?? 0.5 - p[1]
      const z = uvView ? 1 : distance - vz
      return {
        p,
        normal,
        u,
        v,
        x: size * (uvView ? u : 0.5 + (vx * 1.48) / z),
        y: size * (uvView ? v : 0.5 - (vy * 1.48) / z),
        z,
      }
    })
    const strokes = model.strokes.get(part)
    const paint = strokes?.length ? materialMeshBrush(strokes) : undefined
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const face = i / 3,
        ia = mesh.indices[i],
        ib = mesh.indices[i + 1],
        ic = mesh.indices[i + 2]
      const a = points[ia],
        b = points[ib],
        c = points[ic]
      const dx = b.x - a.x,
        dy = b.y - a.y,
        ex = c.x - a.x,
        ey = c.y - a.y,
        det = dx * ey - dy * ex
      if (Math.abs(det) < 1e-9 || Math.min(a.z, b.z, c.z) <= 0) continue
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))),
        x1 = Math.min(size - 1, Math.floor(Math.max(a.x, b.x, c.x)))
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))),
        y1 = Math.min(size - 1, Math.floor(Math.max(a.y, b.y, c.y)))
      const tile = assigned(model, part, face)?.frame.tile ?? frame.tile
      const selected = model.pick?.part === part && model.pick.face === face
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const s = ((x + 0.5 - a.x) * ey - (y + 0.5 - a.y) * ex) / det
          const t = ((y + 0.5 - a.y) * dx - (x + 0.5 - a.x) * dy) / det
          if (s < 0 || t < 0 || s + t > 1) continue
          const z = 1 / ((1 - s - t) / a.z + s / b.z + t / c.z),
            index = y * size + x
          if (z >= depth[index]) continue
          const l = (s * z) / b.z,
            r = (t * z) / c.z
          const mix = (a: number, b: number, c: number) => a + (b - a) * l + (c - a) * r
          const mix3 = (a: Vec3, b: Vec3, c: Vec3): Vec3 => [
            mix(a[0], b[0], c[0]),
            mix(a[1], b[1], c[1]),
            mix(a[2], b[2], c[2]),
          ]
          const p = mix3(a.p, b.p, c.p),
            n = normalize(...mix3(a.normal, b.normal, c.normal))
          const uv = [mix(a.u, b.u, c.u), mix(a.v, b.v, c.v)]
          const rgb = [0, 0, 0],
            emission = [0, 0, 0]
          let rough = 0,
            metal = 0,
            ao = 0,
            sx = 0,
            sy = 0
          const coords = uvView
            ? [[uv[0], uv[1], 1]]
            : planeCoordinates(model.mapping, p, n, uv, model.scale)
          for (const [u, v, w] of coords) {
            const k = tileIndex(tile, u, v) * 4
            const [color, props, shape, emit] = tile.planes
            for (let j = 0; j < 3; j++) {
              rgb[j] += w * color[k + j]
              emission[j] += w * emit[k + j]
            }
            rough += w * props[k] ** 0.25
            metal += w * props[k + 1]
            ao += w * props[k + 2]
            sx += w * shape[k]
            sy += w * shape[k + 1]
          }
          const [nx, ny, nz] = view(...n)
          const [tx, ty, tz] = normalize(nx - sx, ny - sy, nz)
          const direct = Math.max(0, tx * lightVector[0] + ty * lightVector[1] + tz * lightVector[2])
          const highlight = Math.max(0, 2 * direct * tz - lightVector[2]) ** (2 + 100 * (1 - rough) ** 2)
          const env = sky
            ? 3 *
              (Math.floor(mod(0.5 + (Math.atan2(tz, tx) + azimuth) / (Math.PI * 2)) * sky.width) +
                Math.min(
                  sky.height - 1,
                  Math.floor((Math.acos(Math.max(-1, Math.min(1, ty))) / Math.PI) * sky.height),
                ) *
                  sky.width)
            : 0
          const painted = paint?.(p) ?? 0
          for (let j = 0; j < 3; j++) {
            const ambient = sky ? sky.rgb[env + j] : light === 'sky' ? 0.68 + 0.35 * ty : 0.22 + 0.1 * ty
            const diffuse = ambient * ao + (light === 'sky' ? 0 : direct * 1.7)
            const specular = highlight * (0.15 + metal * 0.85) * (1 - rough)
            const value = uvView
              ? rgb[j]
              : rgb[j] * diffuse * (1 - metal * 0.55) + specular + emission[j]
            const line = uvView && Math.min(s, t, 1 - s - t) * Math.sqrt(Math.abs(det)) < 0.45
            pixels[index * 4 + j] = line
              ? [61, 175, 177][j]
              : selected && !model.brush
                ? [255, 181, 50][j]
                : encode(value * (1 - 0.6 * painted) + painted * [0.06, 0.9, 0.65][j])
          }
          depth[index] = z
          parts[index] = part
          faces[index] = face
          positions.set(p, index * 3)
        }
    }
  })
  return {
    pixels,
    hit: (x: number, y: number): ModelHit | undefined => {
      if (x < 0 || x >= size || y < 0 || y >= size) return undefined
      const i = Math.floor(y) * size + Math.floor(x)
      return parts[i] < 0 ? undefined : { part: parts[i], face: faces[i], point: xyz(positions, i) }
    },
  }
}

/** Build one static GLB primitive per assigned material region. All positions have already been
 * evaluated in preview space. UV charts are preserved, including corner duplication. */
export function exportModelPreview(model: ModelPreview, frame: Frame) {
  if (model.mapping !== 'uv') throw Error('정적 GLB에는 UV 매핑이 필요합니다. 매핑에서 UV를 선택하세요.')
  type Artifact = Parameters<typeof exportMaterialGlb>[0]
  const instances: Artifact['instances'][number][] = []
  const maps = new Map<Frame, ReturnType<typeof staticMaterialMaps>>()
  const paints = new Map<string, ReturnType<typeof staticMaterialMaps>['paint']>()
  modelGeometry(model, frame).forEach((mesh, part) => {
    if (!mesh.uvs) throw Error('UV 좌표가 없는 메시는 정적 PBR로 내보낼 수 없습니다.')
    const groups = new Map<Frame, number[]>()
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const material = assigned(model, part, i / 3)?.frame ?? frame
      const indices = groups.get(material) ?? []
      indices.push(mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2])
      groups.set(material, indices)
    }
    for (const [material, indices] of groups) {
      const id = 'region' + instances.length
      const name = 'part' + part
      const chart: Artifact['meshes'][number] = {
        id,
        positions: mesh.positions,
        normals: mesh.normals,
        uvs: mesh.uvs.map((v) => v * model.scale),
        indices: Uint32Array.from(indices),
        vertices: Array.from({ length: mesh.positions.length / 3 }, (_, i) => [
          name,
          'vertex',
          String(i),
        ]),
        faces: Array.from({ length: indices.length / 3 }, (_, i) => [id, 'face', String(i)]),
      }
      instances.push({
        id,
        part: name,
        mesh: chart,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
        tint: [1, 1, 1, 1],
        material: id,
      })
      let table = maps.get(material)
      if (!table) {
        const tile = material.tile
        const samples = materialSamples(tile, material.extentM ?? grid.extentM)
        const ao = Float32Array.from(
          { length: tile.width * tile.height },
          (_, i) => tile.planes[1][i * 4 + 2],
        )
        const emit = Float32Array.from(
          { length: tile.width * tile.height * 3 },
          (_, i) => tile.planes[3][4 * Math.floor(i / 3) + (i % 3)],
        )
        table = staticMaterialMaps(
          'finish' + maps.size,
          samples,
          ao,
          emit.some((n) => n > 0) ? emit : undefined,
        )
        maps.set(material, table)
      }
      paints.set(id, table.paint)
    }
  })
  const document = 'material-preview',
    sourceDigest = JSON.stringify([...maps.keys()].map((m) => m.digest)),
    outputRevision = 1
  const losses: readonly [MaterialLossApproval['kind'], string][] = [
    ['calls', 'triangles'],
    ['history', 'none'],
    ['selection', 'none'],
    ['polygons', 'triangles'],
    ['corners', 'vertex attributes'],
    ['pattern', 'texture'],
    ['environment', 'none'],
  ]
  const approvals = losses.map(([kind, replacement]) => ({
    kind,
    replacement,
    sourceDigest,
    outputRevision,
    path: [document],
  }))
  const file = exportMaterialGlb(
    { revision: 1, meshes: instances.map((i) => i.mesh), instances, losses: [] },
    {
      document,
      sourceDigest,
      outputRevision,
      time: 0,
      approvals,
      sourceFeatures: [
        { item: 'pattern', path: [] },
        { item: 'environment', path: [] },
      ],
      textures: [...maps.values()].flatMap((m) => m.textures),
      paint: (item) => paints.get(item.id)!,
      finish: () => ({}),
    },
  )
  if (!file.ok) throw Error(file.error.message ?? file.error.code)
  return file.value
}

const triple = z.tuple([z.number(), z.number(), z.number()])
const index = z.int().nonnegative()
const shapeSchema = z.enum(['sphere', 'plane', 'box', 'cylinder', 'building', 'custom'])
const previewFile = z.strictObject({
  kind: z.literal('material.model'),
  version: z.literal(1),
  shape: shapeSchema,
  mapping: z.enum(['uv', 'plane', 'world', 'triplanar']),
  scale: z.number().min(0.25).max(8),
  depth: z.number().min(-0.2).max(0.2),
  yaw: z.number().min(-3.15).max(3.15),
  pitch: z.number().min(-1.57).max(1.57),
  distance: z.number().min(1.4).max(6),
  light: z.enum(['studio', 'side', 'sky']),
  azimuth: z.number().min(-3.15).max(3.15),
  exposure: z.number().min(-6).max(6),
  pick: z.strictObject({ part: index, face: index, point: triple }).optional(),
  custom: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        positions: z.array(z.number()),
        normals: z.array(z.number()),
        uvs: z.array(z.number()).optional(),
        indices: z.array(index),
      }),
    )
    .min(1)
    .max(1024)
    .optional(),
  strokes: z.array(
    z.tuple([
      index,
      z
        .array(
          z.strictObject({
            center: triple,
            radiusM: z.number().positive(),
            value: z.number().min(0).max(1),
            mode: z.enum(['paint', 'erase', 'max', 'add']).optional(),
            opacity: z.number().min(0).max(1).optional(),
            hardness: z.number().min(0).max(1).optional(),
          }),
        )
        .max(65536),
    ]),
  ),
  slots: z.array(z.tuple([z.string().regex(/^(?:\*|\d+(?:\/\d+)?)$/), index])),
  sources: z
    .array(
      z.strictObject({ path: z.string(), file: z.json(), inputs: z.record(z.string(), z.number()) }),
    )
    .max(128),
})

/** Portable scene declaration. Framebuffers, compiled programs and display caches are deliberately
 * regenerated. Mesh vertices are embedded only for imported shapes. */
export function saveMaterialPreview(model: ModelPreview, desk?: MaterialDesk) {
  const { shape, mapping, scale, depth, pitch, yaw, distance, light, azimuth, exposure, pick } = model
  const saved = new Map(model.slots)
  if (desk && !saved.has('*')) {
    if (desk.busy || !desk.current || desk.current.digest !== desk.state.digest || !desk.state.out)
      throw Error('유효한 표면을 먼저 베이크하세요.')
    saved.set('*', {
      path: desk.path,
      file: desk.graph.save(),
      inputs: desk.inputs,
      as: desk.state.out.ref,
      frame: desk.current,
    })
  }
  const sources: unknown[] = []
  const known = new Map<string, number>()
  const slots = [...saved].map(([address, { file, path, inputs = {} }]) => {
    const key = JSON.stringify([path, file, inputs])
    if (!known.has(key)) known.set(key, sources.push({ file, path, inputs }) - 1)
    return [address, known.get(key)]
  })
  const custom =
    shape === 'custom'
      ? model.meshes.map((m) => ({
          id: m.id,
          positions: [...m.positions],
          normals: [...m.normals],
          indices: [...m.indices],
          ...(m.uvs && { uvs: [...m.uvs] }),
        }))
      : undefined
  return previewFile.parse({
    kind: 'material.model',
    version: 1,
    shape,
    mapping,
    scale,
    depth,
    pitch,
    yaw,
    distance,
    light,
    azimuth,
    exposure,
    pick,
    ...(custom && { custom }),
    strokes: [...model.strokes],
    slots,
    sources,
  })
}

/** Revalidate every graph, part and selected face and rebake all assignments before publishing
 * any UI changes. A bad file cannot partially replace the displayed model. */
export async function openMaterialPreview(model: ModelPreview, value: unknown) {
  const source = previewFile.parse(value)
  const candidate = { ...model, meshes: [], slots: new Map(), strokes: new Map() } as ModelPreview
  if (source.shape === 'custom') {
    if (!source.custom) throw Error('저장 파일에 메시가 없습니다.')
    candidate.custom = source.custom.map(({ id, positions, normals, indices, uvs }) => {
      const size = positions.length / 3
      if (
        !Number.isInteger(size) ||
        !size ||
        positions.length !== normals.length ||
        !indices.length ||
        indices.length % 3 ||
        indices.some((i) => i >= size) ||
        (uvs && uvs.length !== 2 * size) ||
        [...positions, ...normals, ...(uvs ?? [])].some((n) => !Number.isFinite(Math.fround(n)))
      )
        throw Error('사용자 메시의 정점과 면을 확인하세요.')
      return {
        id,
        positions: Float32Array.from(positions),
        normals: Float32Array.from(normals),
        indices: Uint32Array.from(indices),
        ...(uvs && { uvs: Float32Array.from(uvs) }),
      }
    })
  }
  setModelShape(candidate, source.shape)
  const { scale, mapping, depth, pitch, yaw, distance, light, azimuth, exposure, pick } = source
  Object.assign(candidate, {
    scale,
    mapping,
    depth,
    pitch,
    yaw,
    distance,
    light,
    azimuth,
    exposure,
    pick,
    sky: undefined,
    brush: false,
    hardware: false,
  })
  const check = (part: number, face?: number) => {
    if (
      !candidate.meshes[part] ||
      (face !== undefined && face >= candidate.meshes[part].indices.length / 3)
    )
      throw Error('저장 파일이 없는 파트 또는 면을 참조합니다.')
  }
  if (pick) check(pick.part, pick.face)
  for (const [part, strokes] of source.strokes) {
    check(part)
    candidate.strokes.set(part, strokes)
  }
  const sources: Slot[] = []
  const { functions, functionPalette } = await import('../../../examples/rendering/materials/recipes')
  const { materialTool } = await import('../../../examples/rendering/materials/tool')
  for (const { file, path, inputs } of source.sources) {
    const graph = createMaterialGraph({ source: file, functions, palette: functionPalette })
    const { finish, digest, out, valid } = graph.read()
    const extentM = previewExtent(graph.read())
    if (!valid || !out || !extentM) throw Error('할당한 함수 그래프를 다시 검증할 수 없습니다.')
    const result = await materialTool({
      source: graph.save(),
      extentM,
      finish,
      action: 'bake',
      call: [],
      resolution: 112,
      inputs,
    })
    if (!result.ok) throw Error(result.error.message ?? result.error.code)
    const report = result.value
    if (!report.preview || !report.planes) throw Error('저장한 표면을 베이크할 수 없습니다.')
    const tile = {
      x: 0,
      y: 0,
      width: report.preview.width,
      height: report.preview.height,
      planes: report.planes.map((p) => Float32Array.from(p)),
    }
    sources.push({
      path,
      file: graph.save(),
      inputs,
      as: out.ref,
      frame: { tile, report, finish, digest, extentM, ms: 0 },
    })
  }
  for (const [address, i] of source.slots) {
    if (!sources[i] || candidate.slots.has(address)) throw Error('표면 할당 정보를 확인하세요.')
    if (address !== '*') {
      const [part, face] = address.split('/').map(Number)
      check(part, face)
    }
    candidate.slots.set(address, sources[i])
  }
  Object.assign(model, candidate)
  byShape.delete(model)
}
