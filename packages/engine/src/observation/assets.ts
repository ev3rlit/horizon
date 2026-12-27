import { fail, ok, type Result } from '../cinematic/result.js'
import type { Span } from './index.js'

type Path = readonly (string | number)[]
export type AssetRef = Readonly<{
  logicalId: string
  ownerPath: Path
  kind: 'required' | 'conditional' | 'fallback' | 'edit' | 'input'
  output: string
  expectedType: string
  revision: number
  role: string
  span: Span
  condition?: Readonly<Record<string, string>>
  /** Project a source range into its parent frame grid, including reversed placements. */
  time?: { rate: number; offset: number }
  shutter?: readonly [before: number, after: number]
  feedback?: { reset?: number }
}>
export type Asset = Readonly<{
  id: string
  type: string
  revision: number
  uri: string
  digest: string
  reads?: readonly AssetRef[]
  unknown?: boolean
}>
export type AssetEdge = AssetRef &
  Readonly<{ resolvedUri: string; contentDigest: string; chain: readonly string[]; impact: Span }>
export type DependencyPlan = Readonly<{
  edges: readonly AssetEdge[]
  unknown: readonly Path[]
  duration: number
}>

const frame = (x: number) => Number.isSafeInteger(x) && x >= 0
function project(span: Span, edge: AssetRef, duration: number): Span {
  const { offset, rate } = edge.time ?? { offset: 0, rate: 1 }
  const a = offset + span[0] * rate,
    b = offset + span[1] * rate
  const low = Math.max(0, Math.floor(Math.min(a, b)) - (edge.shutter?.[0] ?? 0))
  const high = Math.ceil(Math.max(a, b)) + (edge.shutter?.[1] ?? 0)
  // A reset before the last changed sample leaves new writes in the accumulator.
  // Only a reset following the entire projected, shutter-expanded span bounds it.
  const reset = edge.feedback?.reset
  const through = !edge.feedback ? high : reset !== undefined && reset >= high ? reset : duration
  return [low, Math.min(duration, through)]
}

/** Select an asset subgraph before opening any byte source. References are resolved against their owner. */
export function dependencies(
  roots: readonly AssetRef[],
  assets: readonly Asset[],
  options: {
    base: string
    duration: number
    select?: Readonly<Record<string, string>>
    exact?: boolean
    includeEdit?: boolean
    fallbacks?: readonly string[]
  },
): Result<DependencyPlan> {
  const { duration } = options
  if (!frame(duration) || !duration) return fail('range')
  const index = new Map<string, Asset>()
  for (const a of assets) {
    if (index.has(a.id)) return fail('conflict', [a.id])
    index.set(a.id, a)
  }
  const edges: AssetEdge[] = [],
    unknown: Path[] = []
  const revisions = new Map<string, string>()
  function visit(edge: AssetRef, base: string, ancestors: readonly AssetRef[]): Result<void> {
    if (edge.kind === 'edit' && !options.includeEdit) return ok(undefined)
    if (edge.kind === 'fallback' && !options.fallbacks?.includes(edge.logicalId)) return ok(undefined)
    const conditions = Object.entries(edge.condition ?? {})
    if (edge.kind === 'conditional' && !conditions.length) return fail('missing', [...edge.ownerPath])
    if (
      conditions.some(
        ([k, v]) => !options.select || !Object.hasOwn(options.select, k) || options.select[k] !== v,
      )
    )
      return ok(undefined)
    const { logicalId: id, span } = edge
    const path = [...edge.ownerPath]
    const chain = [...ancestors.map((a) => a.logicalId), id]
    const where = { chain }
    if (ancestors.some((a) => a.logicalId === id)) return fail('cycle', path, where)
    if (ancestors.length >= 128 || edges.length >= 100000) return fail('budget', path)
    if (
      !span.every(frame) ||
      span[0] >= span[1] ||
      (edge.time &&
        (!Number.isFinite(edge.time.rate) || !Number.isFinite(edge.time.offset) || !edge.time.rate)) ||
      (edge.shutter && !edge.shutter.every(frame)) ||
      (edge.feedback?.reset !== undefined && !frame(edge.feedback.reset))
    )
      return fail('range', path)
    const a = index.get(id)
    if (!a || !a.digest) return fail('missing', path, where)
    if (a.type !== edge.expectedType || a.revision !== edge.revision)
      return fail('conflict', path, where)
    let uri: string
    try {
      uri = new URL(a.uri, base).href
    } catch {
      return fail('missing', path, where)
    }
    const key = JSON.stringify([uri, a.digest, a.revision])
    if (revisions.has(id) && revisions.get(id) !== key) return fail('conflict', path, where)
    revisions.set(id, key)
    if (a.unknown) {
      if (options.exact !== false) return fail('unsupported', path, where)
      unknown.push(path)
    }
    let impact = project(span, edge, ancestors.length ? Number.MAX_SAFE_INTEGER : duration)
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const parent = ancestors[i]
      const clipped: Span = [Math.max(parent.span[0], impact[0]), Math.min(parent.span[1], impact[1])]
      if (clipped[0] >= clipped[1]) return ok(undefined)
      impact = project(clipped, parent, i ? Number.MAX_SAFE_INTEGER : duration)
    }
    if (impact[0] >= impact[1]) return ok(undefined)
    edges.push({ ...structuredClone(edge), chain, impact, resolvedUri: uri, contentDigest: a.digest })
    for (const child of a.reads ?? []) {
      const next = visit(child, uri, [...ancestors, edge])
      if (!next.ok) return next
    }
    return ok(undefined)
  }
  for (const root of roots) {
    const visitRoot = visit(root, options.base, [])
    if (!visitRoot.ok) return visitRoot
  }
  return ok({ edges, unknown, duration })
}

/** Return a union of all placement, shutter and feedback intervals affected by a logical asset. */
export function affected(plan: DependencyPlan, change: string): Span[] {
  if (plan.unknown.length) return [[0, plan.duration]]
  const spans = plan.edges
    .filter((e) => e.logicalId === change)
    .map((e) => e.impact)
    .sort((a, b) => a[0] - b[0])
  const ranges: [number, number][] = []
  for (const [a, b] of spans) {
    const last = ranges.at(-1)
    if (last && last[1] >= a) last[1] = Math.max(last[1], b)
    else ranges.push([a, b])
  }
  return ranges
}

/** Build a transformation key from physical source content and compiler options only. */
export function transformKey(input: {
  digests: readonly string[]
  output: string
  unit: string
  compiler: string
  version: number
  format: string
  compression: string
  quality: string
}) {
  return JSON.stringify([
    input.digests,
    input.output,
    input.unit,
    input.compiler,
    input.version,
    input.format,
    input.compression,
    input.quality,
  ])
}

type Texture = { index: number }
type GLTF = {
  scene?: number
  scenes?: { nodes?: number[] }[]
  nodes?: { children?: number[]; mesh?: number; skin?: number }[]
  meshes?: {
    primitives: {
      attributes: Record<string, number>
      indices?: number
      material?: number
      targets?: Record<string, number>[]
    }[]
  }[]
  materials?: {
    pbrMetallicRoughness?: { baseColorTexture?: Texture; metallicRoughnessTexture?: Texture }
    normalTexture?: Texture
    occlusionTexture?: Texture
    emissiveTexture?: Texture
  }[]
  skins?: { joints: number[]; skeleton?: number; inverseBindMatrices?: number }[]
  textures?: { source?: number }[]
  images?: { bufferView?: number; uri?: string }[]
  accessors?: {
    bufferView?: number
    sparse?: { indices: { bufferView: number }; values: { bufferView: number } }
  }[]
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[]
  buffers?: { uri?: string; byteLength: number }[]
  extensionsUsed?: string[]
  extensionsRequired?: string[]
}
export type ByteSource = Readonly<{ path: Path; uri: string; offset: number; length?: number }>

/** List only selected core glTF geometry and material byte sources. Extended formats require explicit adapters. */
export function gltfSources(gltf: GLTF, base: string, scene = gltf.scene ?? 0): Result<ByteSource[]> {
  if (gltf.extensionsUsed?.length || gltf.extensionsRequired?.length)
    return fail('unsupported', ['extensionsUsed'])
  const nodes = new Set<number>(),
    active = new Set<number>(),
    views = new Set<number>(),
    images = new Set<number>()
  const sources: ByteSource[] = []
  let path: Path = ['scenes', scene],
    code = 'missing'
  function get<T>(name: string, items: T[] | undefined, index: number): T {
    path = [name, index]
    if (!items || !frame(index) || !items[index]) throw new Error(name)
    return items[index]
  }
  function accessor(id?: number) {
    if (id === undefined) return
    const a = get('accessors', gltf.accessors, id)
    if (a.bufferView !== undefined) views.add(a.bufferView)
    if (a.sparse) {
      views.add(a.sparse.indices.bufferView)
      views.add(a.sparse.values.bufferView)
    }
  }
  function material(id: number) {
    const m = get('materials', gltf.materials, id)
    const p = m.pbrMetallicRoughness
    for (const t of [
      p?.baseColorTexture,
      p?.metallicRoughnessTexture,
      m.normalTexture,
      m.occlusionTexture,
      m.emissiveTexture,
    ]) {
      if (!t) continue
      const texture = get('textures', gltf.textures, t.index)
      if (texture.source === undefined) throw new Error('texture')
      images.add(texture.source)
    }
  }
  function node(i: number) {
    if (active.has(i)) {
      path = ['nodes', i]
      code = 'cycle'
      throw new Error('cycle')
    }
    if (nodes.has(i)) return
    nodes.add(i)
    active.add(i)
    const n = get('nodes', gltf.nodes, i)
    if (n.mesh !== undefined)
      for (const p of get('meshes', gltf.meshes, n.mesh).primitives) {
        for (const id of Object.values(p.attributes)) accessor(id)
        accessor(p.indices)
        for (const morph of p.targets ?? []) for (const id of Object.values(morph)) accessor(id)
        if (p.material !== undefined) material(p.material)
      }
    if (n.skin !== undefined) {
      const skin = get('skins', gltf.skins, n.skin)
      accessor(skin.inverseBindMatrices)
      for (const j of skin.joints) get('nodes', gltf.nodes, j)
      if (skin.skeleton !== undefined) get('nodes', gltf.nodes, skin.skeleton)
    }
    for (const child of n.children ?? []) node(child)
    active.delete(i)
  }
  try {
    for (const n of get('scenes', gltf.scenes, scene).nodes ?? []) node(n)
    for (const i of images) {
      const image = get('images', gltf.images, i)
      if (image.bufferView !== undefined) views.add(image.bufferView)
      else if (image.uri) sources.push({ path, uri: new URL(image.uri, base).href, offset: 0 })
      else throw new Error('image')
    }
    for (const i of views) {
      const v = get('bufferViews', gltf.bufferViews, i)
      const b = get('buffers', gltf.buffers, v.buffer)
      const offset = v.byteOffset ?? 0
      if (
        !frame(offset) ||
        !frame(v.byteLength) ||
        !v.byteLength ||
        !frame(b.byteLength) ||
        offset + v.byteLength > b.byteLength
      ) {
        code = 'range'
        throw new Error('bounds')
      }
      sources.push({
        path: ['bufferViews', i],
        uri: b.uri === undefined ? base : new URL(b.uri, base).href,
        offset,
        length: v.byteLength,
      })
    }
    return ok(sources)
  } catch {
    return fail(code, [...path])
  }
}
