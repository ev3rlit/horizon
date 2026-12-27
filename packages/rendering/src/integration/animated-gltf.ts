/** CPU-only glTF input. Regrouping by material or expanding a seam here would
 * discard the correspondence needed by skin binding and by later edits. */
import { err, ok, type Result } from '../engine'
import { asFault, fault, type FaultPath } from '../ir/fault'
import { accessorReader, fetchUri, parse, type Gltf, type GltfOptions } from '../scene/gltf'
import { compose, multiply } from '../scene/math'
import type { Vec3, Quaternion } from '../scene/types'

export type AnimatedGltfSelection = Readonly<{
  asset?: string
  revision: string | number
  scene: number
  meshNode: number
  primitive: number
  /** null selects the authored rest values, even if clips exist. */
  clip: number | null
}>
type Attribute = number[][]
type Channel = {
  node: number
  path: 'rotation' | 'scale' | 'translation' | 'weights'
  interpolation: 'STEP' | 'LINEAR'
  times: number[]
  values: Attribute
}
type Node = {
  index: number
  key: string
  name?: string
  parent: number | null
  matrix?: readonly number[]
  translation: Vec3
  rotation: Quaternion
  scale: Vec3
}
export type DecodedAsset = Readonly<{
  selection: AnimatedGltfSelection
  nodes: readonly Node[]
  channels: readonly Channel[]
  geometry: {
    key: string
    revision: string | number
    topology: string | number
    space: string
    pointKeys: string[]
    positions: Attribute
    corners: number[]
    normals?: Attribute
    tangents?: Attribute
    uv?: Attribute
  }
  jointKeys: string[]
  inverseBind: Attribute
  rows: { vertexKey: string; jointKey: string; weight: number }[]
  targets: { key: string; positions?: Attribute; normals?: Attribute; tangents?: Attribute }[]
  weights: number[]
  losses: { path: FaultPath; action: 'dropped' | 'rebuilt' | 'normalized'; reason: string }[]
}>

const key = (index: number) => 'node:' + index
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0
function requireValue(condition: unknown, path: FaultPath, message: string): asserts condition {
  if (!condition) throw fault('gltfAnimation', path, message)
}
function at<T>(items: readonly T[] | undefined, i: number, path: FaultPath): T {
  requireValue(
    Array.isArray(items) && integer(i) && items[i] != null,
    path,
    'Missing entry at index ' + i,
  )
  return items[i]
}
function vector(values: readonly number[], width: number, path: FaultPath) {
  requireValue(
    Array.isArray(values) && values.length === width && values.every(Number.isFinite),
    path,
    'Invalid vector or non-finite component.',
  )
  return values
}
function affine(m: readonly number[], path: FaultPath) {
  vector(m, 16, path)
  requireValue(
    m[3] === 0 && m[7] === 0 && m[11] === 0 && m[15] === 1,
    path,
    'Expected a column-major affine matrix.',
  )
  return [...m]
}
function quaternion(q: readonly number[], path: FaultPath, losses: DecodedAsset['losses']): Quaternion {
  const norm = Math.hypot(...vector(q, 4, path))
  requireValue(Math.abs(norm - 1) <= 1e-5, path, 'Rotation must have unit length.')
  if (norm !== 1) losses.push({ path, action: 'normalized', reason: 'Quaternion length ' + norm })
  return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm]
}
function hierarchy(g: Gltf, scene: number, losses: DecodedAsset['losses']) {
  const nodes = g.nodes ?? []
  const parents = new Map<number, number>()
  nodes.forEach((node, i) => {
    for (const child of node.children ?? []) {
      const path = ['nodes', i, 'children']
      at(nodes, child, path)
      requireValue(!parents.has(child), path, 'A node has multiple parents or is listed twice.')
      parents.set(child, i)
    }
  })
  // Validate disconnected subtrees too, without recursive descent.
  const done = new Set<number>()
  for (let i = 0; i < nodes.length; i++) {
    const chain = new Set<number>()
    for (let p: number | undefined = i; p !== undefined && !done.has(p); p = parents.get(p)) {
      requireValue(!chain.has(p), ['nodes', p, 'children'], 'Cycle in node hierarchy.')
      chain.add(p)
    }
    for (const index of chain) done.add(index)
  }
  const roots = at(g.scenes, scene, ['scenes', scene]).nodes ?? []
  const order = [...roots]
  const rootOf = new Map<number, number>()
  const records: Node[] = []
  for (const index of order) {
    const path = ['nodes', index]
    const n = at(nodes, index, path),
      parent = parents.get(index) ?? null
    requireValue(
      !rootOf.has(index) && (parent === null || rootOf.has(parent)),
      path,
      'Scene must start at distinct roots.',
    )
    rootOf.set(index, parent === null ? index : rootOf.get(parent)!)
    if (n.matrix !== undefined) {
      requireValue(
        n.rotation === undefined && n.scale === undefined && n.translation === undefined,
        path,
        'Matrix and TRS cannot coexist.',
      )
      affine(n.matrix, [...path, 'matrix'])
    }
    const translation = n.translation ?? [0, 0, 0],
      scale = n.scale ?? [1, 1, 1]
    vector(translation, 3, [...path, 'translation'])
    vector(scale, 3, [...path, 'scale'])
    records.push({
      index,
      key: key(index),
      name: n.name,
      parent,
      matrix: n.matrix,
      translation,
      scale,
      rotation: quaternion(n.rotation ?? [0, 0, 0, 1], [...path, 'rotation'], losses),
    })
    for (const child of n.children ?? []) order.push(child)
  }
  return { rootOf, parents, nodes: records }
}

async function decode(
  data: ArrayBuffer | Uint8Array | string,
  s: AnimatedGltfSelection,
  load?: GltfOptions['load'],
): Promise<DecodedAsset> {
  const { gltf: g, binary } = parse(data)
  requireValue(
    g.asset?.version === '2.0' && (g.asset.minVersion ?? '2.0') === '2.0',
    ['asset', 'version'],
    'Expected glTF 2.0.',
  )
  requireValue(
    !g.extensionsRequired?.length,
    ['extensionsRequired'],
    'Required extensions are unsupported for animated assets.',
  )
  requireValue(
    typeof s.revision === 'number'
      ? integer(s.revision)
      : typeof s.revision === 'string' && s.revision.length > 0,
    ['selection', 'revision'],
    'Specify an asset revision.',
  )
  const buffers: Uint8Array[] = []
  let remaining = 256 * 1024 * 1024
  for (const [i, b] of (g.buffers ?? []).entries()) {
    const path = ['buffers', i]
    requireValue(
      integer(b.byteLength) && b.byteLength > 0 && (remaining -= b.byteLength) >= 0,
      path,
      'Invalid buffer length or input exceeds 256 MiB.',
    )
    const bytes =
      b.uri === undefined ? (i === 0 ? binary : null) : await fetchUri(b.uri, [...path, 'uri'], { load })
    requireValue(bytes && bytes.byteLength >= b.byteLength, path, 'Missing or truncated buffer.')
    buffers.push(bytes.subarray(0, b.byteLength))
  }
  for (const [i, v] of (g.bufferViews ?? []).entries()) {
    const path = ['bufferViews', i]
    const bytes = at(buffers, v.buffer, path)
    requireValue(
      integer(v.byteLength) &&
        v.byteLength > 0 &&
        integer(v.byteOffset ?? 0) &&
        (v.byteOffset ?? 0) + v.byteLength <= bytes.byteLength,
      path,
      'Invalid buffer view range.',
    )
    requireValue(!v.extensions?.EXT_meshopt_compression, path, 'Compressed buffer view is unsupported.')
  }
  const read = accessorReader(g, buffers, true)
  const attribute = (
    index: number,
    type: string,
    components = [5126],
    count?: number,
    normalized = false,
  ) => {
    const path = ['accessors', index]
    const a = at(g.accessors, index, path)
    requireValue(
      components.includes(a.componentType) &&
        (a.normalized ?? false) === normalized &&
        (count === undefined || a.count === count),
      path,
      'Unexpected encoding or element count.',
    )
    const flat = read(index, [type], path)
    const width = flat.length / a.count
    return Array.from({ length: a.count }, (_, i) =>
      Array.from(flat.subarray(width * i, width * i + width)),
    )
  }
  const losses: DecodedAsset['losses'] = []
  const { nodes, parents, rootOf } = hierarchy(g, s.scene, losses)
  const node = at(g.nodes, s.meshNode, ['selection', 'meshNode'])
  requireValue(
    rootOf.has(s.meshNode) && node.mesh !== undefined,
    ['nodes', s.meshNode],
    'Choose a mesh node in the selected scene.',
  )
  const mesh = at(g.meshes, node.mesh, ['nodes', s.meshNode, 'mesh'])
  const path = ['meshes', node.mesh, 'primitives', s.primitive]
  const primitive = at(mesh.primitives, s.primitive, path)
  requireValue(
    (primitive.mode ?? 4) === 4 && !primitive.extensions?.KHR_draco_mesh_compression,
    path,
    'Expected uncompressed TRIANGLES.',
  )
  const attrs = primitive.attributes
  const positions = attribute(attrs.POSITION, 'VEC3')
  const count = positions.length
  const corners =
    primitive.indices === undefined
      ? positions.map((_, i) => i)
      : attribute(primitive.indices, 'SCALAR', [5121, 5123, 5125]).flat()
  requireValue(
    corners.length % 3 === 0 && corners.every((i) => i < count),
    [...path, 'indices'],
    'Invalid triangle list.',
  )
  const expand = (values: Attribute) => corners.map((i) => values[i])
  const perCorner = (id: number | undefined, type: string) =>
    id === undefined ? undefined : expand(attribute(id, type, [5126], count))
  const normals = perCorner(attrs.NORMAL, 'VEC3')
  let tangents = perCorner(attrs.TANGENT, 'VEC4')
  if (!normals) {
    losses.push({
      path,
      action: 'rebuilt',
      reason: 'Face normals must be generated from the final triangle corners.',
    })
    if (tangents) losses.push({ path, action: 'dropped', reason: 'Tangents without authored normals.' })
    tangents = undefined
  }
  let uv: Attribute | undefined
  if (attrs.TEXCOORD_0 !== undefined) {
    const id = attrs.TEXCOORD_0,
      t = at(g.accessors, id, path).componentType
    const div = t === 5121 ? 255 : t === 5123 ? 65535 : 1
    uv = expand(
      attribute(id, 'VEC2', [5121, 5123, 5126], count, div !== 1).map((row) => row.map((x) => x / div)),
    )
  }
  for (const name of Object.keys(attrs)) {
    if (!/^(POSITION|NORMAL|TANGENT|TEXCOORD_0|JOINTS_\d+|WEIGHTS_\d+)$/.test(name))
      losses.push({
        path: [...path, 'attributes', name],
        action: 'dropped',
        reason: 'Outside the selected deformation attributes.',
      })
  }
  const pointKeys = positions.map((_, i) => 'vertex:' + i)
  const geometry = {
    key: (s.asset ?? 'gltf') + '/mesh/' + node.mesh + '/' + s.primitive,
    revision: s.revision,
    topology: s.revision,
    space: 'bind',
    positions,
    pointKeys,
    corners,
    normals,
    tangents,
    uv,
  }
  const targets = (primitive.targets ?? []).map((target, i) => {
    const here = [...path, 'targets', i]
    for (const name of Object.keys(target))
      requireValue(
        ['POSITION', 'NORMAL', 'TANGENT'].includes(name) && attrs[name] !== undefined,
        [...here, name],
        'Missing base attribute or unsupported morph.',
      )
    const delta = (name: string) =>
      target[name] === undefined ? undefined : attribute(target[name], 'VEC3', [5126], count)
    const n = delta('NORMAL'),
      t = delta('TANGENT')
    return {
      key: 'target:' + i,
      positions: delta('POSITION'),
      normals: n && expand(n),
      tangents: t && tangents && expand(t),
    }
  })
  requireValue(
    mesh.primitives.every((p) => (p.targets?.length ?? 0) === targets.length),
    path,
    'Inconsistent target count.',
  )
  const weights = [
    ...vector(node.weights ?? mesh.weights ?? Array(targets.length).fill(0), targets.length, [
      ...path,
      'weights',
    ]),
  ]
  const rows: DecodedAsset['rows'] = [],
    jointKeys: string[] = [],
    inverseBind: Attribute = []
  const names = Object.keys(attrs).filter((name) => /^(JOINTS|WEIGHTS)_/.test(name))
  if (node.skin === undefined) requireValue(!names.length, path, 'Joint attributes need a skin.')
  else {
    const skinPath = ['skins', node.skin]
    const skin = at(g.skins, node.skin, skinPath)
    requireValue(
      Array.isArray(skin.joints) &&
        skin.joints.length > 0 &&
        new Set(skin.joints).size === skin.joints.length,
      skinPath,
      'Expected unique joints.',
    )
    const root = rootOf.get(skin.joints[0])
    for (const joint of skin.joints) {
      requireValue(
        root !== undefined && rootOf.get(joint) === root,
        [...skinPath, 'joints'],
        'Joints need a common root in the scene.',
      )
      if (skin.skeleton !== undefined) {
        let p: number | undefined = joint
        while (p !== undefined && p !== skin.skeleton) p = parents.get(p)
        requireValue(
          p !== undefined,
          [...skinPath, 'skeleton'],
          'Skeleton must be an ancestor of every joint.',
        )
      }
      jointKeys.push(key(joint))
    }
    const matrices =
      skin.inverseBindMatrices === undefined
        ? jointKeys.map(() => compose([0, 0, 0]))
        : attribute(skin.inverseBindMatrices, 'MAT4')
    requireValue(matrices.length >= jointKeys.length, skinPath, 'Too few inverse bind matrices.')
    if (matrices.length > jointKeys.length)
      losses.push({
        path: skinPath,
        action: 'dropped',
        reason: 'Only the first ' + jointKeys.length + ' inverse bind matrices are used.',
      })
    jointKeys.forEach((_, i) =>
      inverseBind.push(affine(matrices[i], [...skinPath, 'inverseBindMatrices', i])),
    )
    requireValue(names.length > 0 && names.length % 2 === 0, path, 'Expected paired skin attributes.')
    const encoding = at(g.accessors, attrs.WEIGHTS_0, path).componentType
    requireValue([5121, 5123, 5126].includes(encoding), path, 'Unsupported skin weights.')
    const divisor = encoding === 5121 ? 255 : encoding === 5123 ? 65535 : 1
    const sets = Array.from({ length: names.length / 2 }, (_, i) => ({
      joints: attribute(attrs['JOINTS_' + i], 'VEC4', [5121, 5123], count),
      weights: attribute(attrs['WEIGHTS_' + i], 'VEC4', [encoding], count, divisor !== 1),
    }))
    for (let i = 0; i < count; i++) {
      let total = 0
      const seen = new Set<number>()
      for (const set of sets)
        for (let c = 0; c < 4; c++) {
          const j = set.joints[i][c],
            w = set.weights[i][c]
          requireValue(
            j < jointKeys.length && w >= 0 && (!w || !seen.has(j)),
            [...path, 'attributes', i, c],
            'Invalid palette index, negative or duplicate positive weight.',
          )
          total += w
          if (w) seen.add(j)
          rows.push({ vertexKey: pointKeys[i], jointKey: jointKeys[j], weight: w / divisor })
        }
      requireValue(
        divisor === 1 ? Math.abs(total - 1) <= 1e-6 : total === divisor,
        [...path, 'attributes', i],
        'Invalid raw weight sum.',
      )
    }
  }
  const channels: Channel[] = []
  if (s.clip !== null) {
    const clip = at(g.animations, s.clip, ['animations', s.clip])
    const seen = new Set<string>()
    for (const [i, ch] of clip.channels.entries()) {
      const here = ['animations', s.clip, 'channels', i]
      const { node: id, path: prop } = ch.target
      const n = at(g.nodes, id, here)
      requireValue(
        prop === 'translation' || prop === 'rotation' || prop === 'scale' || prop === 'weights',
        here,
        'Unsupported channel path.',
      )
      requireValue(!n.matrix || prop === 'weights', here, 'A matrix node cannot have TRS channels.')
      requireValue(!seen.has(id + '/' + prop), here, 'Duplicate channel.')
      seen.add(id + '/' + prop)
      const samplerPath = ['animations', s.clip, 'samplers', ch.sampler]
      const sampler = at(clip.samplers, ch.sampler, samplerPath)
      const interpolation = sampler.interpolation ?? 'LINEAR'
      requireValue(
        interpolation === 'LINEAR' || interpolation === 'STEP',
        [...samplerPath, 'interpolation'],
        'Unsupported interpolation.',
      )
      const times = attribute(sampler.input, 'SCALAR').flat()
      requireValue(
        times.every((t, i) => t >= 0 && (!i || t > times[i - 1])),
        [...samplerPath, 'input'],
        'Key times must be increasing and non-negative.',
      )
      let values: Attribute
      if (prop === 'weights') {
        const width = at(g.meshes, n.mesh!, here).primitives[0].targets?.length ?? 0
        requireValue(width > 0, here, 'Weight channel without morph targets.')
        const v = attribute(sampler.output, 'SCALAR', [5126], width * times.length).flat()
        values = times.map((_, i) => v.slice(i * width, (i + 1) * width))
      } else {
        values = attribute(sampler.output, prop === 'rotation' ? 'VEC4' : 'VEC3', [5126], times.length)
        if (prop === 'rotation')
          values = values.map((q, i) => [...quaternion(q, [...samplerPath, 'output', i], losses)])
      }
      channels.push({ node: id, path: prop, interpolation, times, values })
    }
  }
  return {
    selection: { ...s },
    nodes,
    channels,
    geometry,
    jointKeys,
    rows,
    inverseBind,
    weights,
    targets,
    losses,
  }
}

/** Decode a selected glTF or GLB triangle primitive with its skin, morphs and optional clip.
 * External buffers require a caller-supplied resolver. */
export async function decodeAnimatedGltf(
  data: ArrayBuffer | Uint8Array | string,
  selection: AnimatedGltfSelection,
  resolver?: GltfOptions['load'],
): Promise<Result<DecodedAsset>> {
  try {
    return ok(await decode(data, selection, resolver))
  } catch (error) {
    return err(asFault(error, 'gltfAnimation').data)
  }
}

function sample(channel: Channel, time: number): number[] {
  const { times, values } = channel
  let low = 0,
    high = times.length
  while (low < high) {
    const i = (low + high) >>> 1
    if (times[i] <= time) low = i + 1
    else high = i
  }
  const a = values[Math.max(low - 1, 0)]
  if (!low || low === times.length || channel.interpolation === 'STEP') return [...a]
  const b = values[low],
    t = (time - times[low - 1]) / (times[low] - times[low - 1])
  if (channel.path !== 'rotation') return a.map((x, i) => x + (b[i] - x) * t)
  const dot = a.reduce((s, x, i) => s + x * b[i], 0),
    theta = Math.acos(Math.min(1, Math.abs(dot)))
  const mix = (u: number) => (theta < 1e-8 ? u : Math.sin(theta * u) / Math.sin(theta))
  const q = a.map((x, i) => x * mix(1 - t) + (dot < 0 ? -1 : 1) * b[i] * mix(t)),
    len = Math.hypot(...q)
  return q.map((x) => x / len)
}

/** Sample global node matrices and morph weights at a finite time in seconds.
 * Joint matrices include non-joint ancestors, so skinned instances must not reapply meshWorld. */
export function sampleAnimatedGltf(asset: DecodedAsset, time: number) {
  requireValue(Number.isFinite(time), ['time'], 'Expected a finite time.')
  const locals = new Map(asset.nodes.map((n) => [n.index, { ...n }]))
  let weights = [...asset.weights]
  for (const channel of asset.channels) {
    const local = locals.get(channel.node)
    if (!local) continue
    const value = sample(channel, time)
    if (channel.path === 'weights') {
      if (channel.node === asset.selection.meshNode) weights = value
    } else if (channel.path === 'rotation') local.rotation = value as [number, number, number, number]
    else local[channel.path] = value as [number, number, number]
  }
  const globals: Record<string, readonly number[]> = {}
  for (const n of locals.values()) {
    const m = n.matrix ?? compose(n.translation, n.rotation, n.scale)
    globals[n.key] = n.parent === null ? m : multiply(globals[key(n.parent)], m)
  }
  return { globals, weights, meshWorld: globals[key(asset.selection.meshNode)] }
}
