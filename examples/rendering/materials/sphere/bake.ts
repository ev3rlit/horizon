import {
  createGraphEvaluator,
  createMaterialGraph,
  materialInputDefaults,
  materialSource,
  materialPalette,
  materialPrimitives,
  restoreMaterial,
  type MaterialGraphFile,
  type MaterialTile,
  type materialDetailWindow,
} from '@everlight/rendering/material'

export type BakeBackend = 'webgpu' | 'webgl2' | 'cpu'
type Extent = readonly [number, number]
type Rows = Readonly<{ y: number; height: number }>

export type DetailWindow = NonNullable<ReturnType<typeof materialDetailWindow>>
export type SphereDetail = Readonly<{ window: DetailWindow; maps: SphereMaps }>
export type SphereBakeRequest = Readonly<{
  source: MaterialGraphFile
  detail?: DetailWindow
  size: number
  inputs?: Readonly<Record<string, number>>
  spanM?: Extent
  rows?: Rows
  device?: Exclude<BakeBackend, 'cpu'>
}>

/** Square RGBA8 textures, top row first. Only the color texture uses sRGB. */
export type SphereMaps = Readonly<{
  size: number
  backend?: BakeBackend
  extentM: Extent
  color: Uint8Array<ArrayBuffer>
  normal: Uint8Array<ArrayBuffer>
  orm: Uint8Array<ArrayBuffer>
  height: Uint8Array<ArrayBuffer>
  rangeM: readonly [number, number]
  /** Only strips carry exact elevations, so independently packed bands join without quantization seams. */
  rows?: Rows
  elevationM?: Float32Array<ArrayBuffer>
}>

export type SphereBakeResult = { ok: true; maps: SphereMaps } | { ok: false; error: string }

const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255)
const colorByte = (x: number) => byte(x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)

function checkExtent(extentM?: Extent | null): asserts extentM is Extent {
  if (!extentM || extentM.length !== 2 || !extentM.every((m) => m >= 1e-6 && m <= 1e6))
    throw Error('실물 크기를 확인할 수 없는 재질입니다.')
}

/** Convert a square engine bake without re-differentiating the sampled slopes.
 * Height bytes encode metres between the two endpoints in rangeM. */
export function mapsFromTile(tile: MaterialTile, extentM: Extent): SphereMaps {
  return pack(tile, extentM)
}

const heightByte = (value: number, low: number, high: number) =>
  high > low ? byte((value - low) / (high - low)) : 128

/** Display projection from materialPreviewBake. Keep the absolute elevation until the
 * global range is known. Never reinterpret an integer colour word as a JS float. */
export function mapsFromPacked(words: Uint32Array, size: number, extentM: Extent): SphereMaps {
  checkExtent(extentM)
  if (!Number.isSafeInteger(size) || size < 1 || words.length !== size * size * 4)
    throw Error('미리보기 채널의 크기가 일치하지 않습니다.')
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length)
  const n = size * size
  const color = new Uint8Array(4 * n),
    normal = new Uint8Array(4 * n),
    orm = new Uint8Array(4 * n),
    height = new Uint8Array(4 * n)
  const c = new Uint32Array(color.buffer),
    p = new Uint32Array(normal.buffer),
    r = new Uint32Array(orm.buffer),
    h = new Uint32Array(height.buffer)
  const little = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1
  const native = (v: number) =>
    little ? v : ((v & 255) << 24) | ((v & 65280) << 8) | ((v >>> 8) & 65280) | (v >>> 24)
  let lo = Infinity,
    hi = -Infinity
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    c[i] = native(words[j])
    p[i] = native(words[j + 1])
    r[i] = native(words[j + 2])
    lo = Math.min(lo, floats[j + 3])
    hi = Math.max(hi, floats[j + 3])
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw Error('시편 높이가 유효하지 않습니다.')
  for (let i = 0; i < n; i++)
    h[i] = native(0xff000000 | (heightByte(floats[4 * i + 3], lo, hi) * 0x010101))
  return { size, extentM, color, normal, orm, height, rangeM: [lo, hi] }
}

function pack(tile: MaterialTile, extentM: Extent, rows?: Rows): SphereMaps {
  checkExtent(extentM)
  const size = tile.width
  const n = size * tile.height
  if (
    (rows?.height ?? size) !== tile.height ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    tile.planes.length !== 4 ||
    tile.planes.some((plane) => plane.length !== 4 * n)
  )
    throw Error('정사각형 표면의 네 채널 묶음이 필요합니다.')

  for (const plane of tile.planes)
    for (let i = 0; i < plane.length; i++)
      if (!Number.isFinite(plane[i])) throw Error('시편 계산 결과에 유효하지 않은 값이 있습니다.')

  const color = new Uint8Array(4 * n)
  const normal = new Uint8Array(4 * n)
  const orm = new Uint8Array(4 * n)
  const height = new Uint8Array(4 * n)
  const elevationM = rows ? new Float32Array(n) : undefined
  const elevations = tile.planes[2]
  let low = Infinity,
    high = -Infinity
  for (let j = 3; j < elevations.length; j += 4) {
    low = Math.min(low, elevations[j])
    high = Math.max(high, elevations[j])
  }
  for (let i = 0; i < n; i++) {
    const s = restoreMaterial(tile, i)
    const j = 4 * i
    for (let k = 0; k < 3; k++) {
      color[j + k] = colorByte(s.color[k])
      normal[j + k] = byte(0.5 + 0.5 * s.normal[k])
    }
    color[j + 3] = byte(s.alpha)
    orm[j] = byte(s.occlusion)
    orm[j + 1] = byte(s.displayRoughness)
    orm[j + 2] = byte(s.metallic)
    if (elevationM) elevationM[i] = s.heightM
    const h = heightByte(s.heightM, low, high)
    height[j] = height[j + 1] = height[j + 2] = h
    normal[j + 3] = orm[j + 3] = height[j + 3] = 255
  }
  return {
    size,
    extentM,
    color,
    normal,
    orm,
    height,
    rangeM: [low, high],
    ...(rows && { rows, elevationM }),
  }
}

/** A worker owns one library. Changing the graph envelope or any definition always
 * re-enters full graph validation. Rebinding inputs still passes through resolve(). */
export function sphereSession() {
  const evaluator = createGraphEvaluator()
  let last: { signature: string; library: ReturnType<typeof materialSource> } | undefined
  function prepare({ source, spanM }: SphereBakeRequest) {
    const { compose } = source.source.program
    const finish =
      compose.length === 2 &&
      compose[0].use === 'room@1' &&
      compose[1].use === 'finish@1' &&
      compose[1].options.id === source.finish
        ? compose[1]
        : undefined
    const signature = finish
      ? JSON.stringify(source, (_key, v) => {
          if (v === finish) return { use: finish.use }
          if (typeof v === 'number' && !Number.isFinite(v))
            throw Error('시편 설정에 유한한 숫자를 입력하세요.')
          return v
        })
      : undefined
    const resolve = () => {
      if (signature && finish && last?.signature === signature) {
        const next = last.library.resolve(finish.options)
        if (!next.ok) throw Error(next.error.message ?? next.error.code)
        return next.value
      }
      const state = createMaterialGraph({
        source,
        functions: materialPrimitives,
        palette: materialPalette,
      }).read()
      if (!state.valid || !state.plan)
        throw Error(state.issues[0]?.message ?? '재질 함수와 출력을 확인하세요.')
      last = signature
        ? {
            signature,
            library: materialSource({ functions: materialPrimitives, definitions: state.definitions }),
          }
        : undefined
      evaluator.clear()
      return state.plan
    }
    if (source.catalog) checkExtent(source.catalog.extentM)
    const extentM = spanM ?? source.catalog?.extentM
    checkExtent(extentM)
    return { plan: resolve(), extentM }
  }
  return { prepare, evaluator }
}
export type SphereSession = ReturnType<typeof sphereSession>
export function prepareSphere(request: SphereBakeRequest, session = sphereSession()) {
  return session.prepare(request)
}
export function bakeSphereMaps(request: SphereBakeRequest, session = sphereSession()): SphereMaps {
  const { inputs, size, rows, detail } = request
  const { plan, extentM } = session.prepare(request)
  if (detail && (rows || detail.region.width !== size || detail.region.height !== size))
    throw Error('확대 영역과 시편 크기가 일치하지 않습니다.')
  const tile = session.evaluator.sample(plan, {
    width: detail?.resolution ?? size,
    height: detail?.resolution ?? size,
    ...(detail && { region: detail.region, samples: 4 as const }),
    ...(rows && { region: { x: 0, y: rows.y, width: size, height: rows.height } }),
    extentM,
    inputs: { ...materialInputDefaults, ...inputs },
  })
  return pack(tile, extentM, rows)
}

/** Join out-of-order strips from the same request with one physical height scale. */
export function mergeSphereRows(parts: readonly SphereMaps[]): SphereMaps {
  if (!parts.length) throw Error('합칠 표면이 없습니다.')
  const ordered = [...parts].sort((a, b) => (a.rows?.y ?? 0) - (b.rows?.y ?? 0))
  const { size, extentM } = ordered[0]
  let next = 0,
    low = Infinity,
    high = -Infinity
  for (const part of ordered) {
    const { rows, elevationM } = part
    if (
      !rows ||
      rows.y !== next ||
      !Number.isSafeInteger(rows.height) ||
      rows.height <= 0 ||
      part.size !== size ||
      part.extentM[0] !== extentM[0] ||
      part.extentM[1] !== extentM[1] ||
      elevationM?.length !== size * rows.height ||
      [part.color, part.normal, part.orm].some((p) => p.length !== 4 * size * rows.height)
    )
      throw Error('표면 조각의 크기 또는 위치가 일치하지 않습니다.')
    next += rows.height
    low = Math.min(low, part.rangeM[0])
    high = Math.max(high, part.rangeM[1])
  }
  if (next !== size) throw Error('표면의 일부가 누락되었습니다.')
  const length = 4 * size * size
  const color = new Uint8Array(length),
    normal = new Uint8Array(length),
    orm = new Uint8Array(length),
    height = new Uint8Array(length)
  let offset = 0
  for (const part of ordered) {
    color.set(part.color, offset)
    normal.set(part.normal, offset)
    orm.set(part.orm, offset)
    for (const m of part.elevationM!) {
      const h = heightByte(m, low, high)
      height[offset] = height[offset + 1] = height[offset + 2] = h
      height[offset + 3] = 255
      offset += 4
    }
  }
  return { size, extentM, color, normal, orm, height, rangeM: [low, high] }
}
