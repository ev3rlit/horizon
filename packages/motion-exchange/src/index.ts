/** Neutral interchange. No renderer, device, network or filesystem dependency. @module */
import {
  geometry,
  reject,
  type GeometryInput,
  type Geometry,
  type Vectors,
} from 'everlight-engine/geometry'
import { transform, quat, type Mat4, type TRS, type Vec3 } from 'everlight-engine/spatial'
import { skin, type Rows, type Globals, type Binding } from '@everlight/skinning'
import { deform, morph, type Deltas, type Target } from '@everlight/deformation'

/** Structural subset of the dynamic glTF decoder, also usable by offline importers. */
export type SkinAsset = Readonly<{
  geometry: GeometryInput
  jointKeys: readonly string[]
  inverseBind: readonly Mat4[]
  rows: Rows
  weights: readonly number[]
  targets: readonly (Deltas & { key: string })[]
  losses?: readonly { path: readonly (string | number)[]; action: string; reason: string }[]
}>
export type SkinSample = { globals: Globals; weights?: readonly number[]; meshWorld?: Mat4 }
export type BoundSkinAsset = Readonly<{
  source: Geometry
  binding: Binding | undefined
  targets: readonly Target[]
  losses: NonNullable<SkinAsset['losses']>
  /** Evaluate morphs before linear blend skinning. Only unskinned geometry uses the mesh node placement. */
  sample(input: SkinSample): {
    sample: Geometry
    vertex: {
      positions: Vectors
      normals?: Vectors
      tangents?: Vectors
      palette: readonly Mat4[]
      table: Pick<Binding['table'], 'joints' | 'values' | 'offsets'>
      morphs: readonly { positions?: Vectors; weight: number }[]
    }
    placement: Mat4
  }
}>
function bind(asset: SkinAsset): BoundSkinAsset {
  const source = geometry.create(asset.geometry)
  const targets = asset.targets.map((t) => morph.target(t.key, source, t))
  if (targets.length !== asset.weights.length) reject('exchange.targets')
  if (!asset.jointKeys.length && (asset.rows.length || asset.inverseBind.length))
    reject('exchange.binding')
  const binding = asset.jointKeys.length
    ? skin.bind(source, asset.jointKeys, asset.rows, {
        inverseBind: asset.inverseBind,
        revision: source.revision,
      })
    : undefined
  const losses = asset.losses ?? []
  return {
    source,
    binding,
    targets,
    losses,
    /** Produce a CPU surface, vertex operands and placement from the same joint and morph sample. */
    sample(input: SkinSample) {
      const weights = input.weights ?? asset.weights
      const rest = deform.morph(targets, weights, source)
      const shaped = binding ? skin.apply(binding, input.globals, 'lbs', rest) : rest
      const sample = shaped.normals ? shaped : geometry.directions(shaped)
      const palette = binding ? skin.palette(binding, input.globals) : [transform.identity()]
      const table = binding
        ? binding.table
        : {
            offsets: Array.from({ length: source.positions.length + 1 }, (_, i) => i),
            joints: source.positions.map(() => 0),
            values: source.positions.map(() => 1),
          }
      const vertex = {
        positions: source.positions,
        normals: rest.normals,
        tangents: rest.tangents,
        palette,
        table,
        morphs: targets.map((target, i) => ({ positions: target.deltas.positions, weight: weights[i] })),
      }
      // In glTF the mesh node transform applies to an unskinned shape only.
      return {
        sample,
        vertex,
        placement: binding ? transform.identity() : (input.meshWorld ?? transform.identity()),
      }
    },
  }
}
export type MotionJoint = { key: string; parent: string | null; rest: TRS }
export type MotionFrame = { at: number; local: Record<string, Mat4> }
export type MotionAsset = {
  version: 1
  joints: MotionJoint[]
  frames: MotionFrame[]
  channels: Record<string, string[]>
  losses: { path: string; action: 'unsupported' | 'baked' | 'dropped'; reason: string }[]
}
export type UsdSkelTable = {
  joints: readonly MotionJoint[]
  frames: readonly { at: number; local: Readonly<Record<string, Partial<TRS>>> }[]
  unsupported?: readonly string[]
}
type Basis = { metersPerUnit: number; axis: Mat4 }
export type InputProfile = ({ format: 'bvh' | 'usdSkel' } & Basis) | { format: 'json' }
export type OutputProfile = {
  format: 'json' | 'baked'
  allow?: readonly ('baked' | 'dropped' | 'unsupported')[]
  required?: readonly string[]
}
function basis(p: Basis) {
  if (!p.axis || !(p.metersPerUnit > 0) || !Number.isFinite(p.metersPerUnit)) reject('exchange.basis')
  const m = p.axis,
    inv = transform.inverse(m)
  if (
    m[12] ||
    m[13] ||
    m[14] ||
    [0, 1, 2].some((i) => [0, 1, 2].some((j) => Math.abs(m[4 * i + j] - inv[4 * j + i]) > 1e-8))
  )
    reject('exchange.basis')
  return (local: Mat4) => {
    const out = [...transform.compose(m, transform.compose(local, inv))]
    for (const i of [12, 13, 14]) out[i] *= p.metersPerUnit
    return out
  }
}
const trs = (t: TRS) => transform.trs(t.translation, t.rotation, t.scale)
function verified(asset: MotionAsset) {
  if (
    asset.version !== 1 ||
    !Array.isArray(asset.frames) ||
    !asset.joints.length ||
    !Array.isArray(asset.losses)
  )
    reject('exchange.format')
  const known = new Set<string>()
  for (const j of asset.joints) {
    if (!j.key || known.has(j.key) || (j.parent !== null && !known.has(j.parent)))
      reject('exchange.joint', j.key)
    known.add(j.key)
    trs(j.rest)
    if (!Array.isArray(asset.channels[j.key])) reject('exchange.channels', j.key)
  }
  let prior = -Infinity
  for (const f of asset.frames) {
    if (!Number.isFinite(f.at) || f.at <= prior) reject('exchange.time')
    prior = f.at
    if (Object.keys(f.local).length !== known.size) reject('exchange.frame')
    for (const j of known) {
      if (!Object.hasOwn(f.local, j)) reject('exchange.joint', j)
      transform.inverse(f.local[j])
    }
  }
  return asset
}
function usdSkel(input: UsdSkelTable, profile: Basis): MotionAsset {
  const convert = basis(profile)
  const channels: Record<string, string[]> = Object.create(null)
  const joints = input.joints.map((j) => {
    channels[j.key] = []
    return { ...j, rest: transform.local(convert(trs(j.rest))) }
  })
  const frames = input.frames.map((f) => {
    const local: Record<string, Mat4> = Object.create(null)
    for (const key of Object.keys(f.local)) {
      if (!Object.hasOwn(channels, key)) reject('exchange.joint', key)
      for (const c of Object.keys(f.local[key])) {
        if (!['translation', 'rotation', 'scale'].includes(c)) reject('exchange.channel', key, c)
        if (!channels[key].includes(c)) channels[key].push(c)
      }
    }
    for (const j of input.joints) {
      const data = Object.hasOwn(f.local, j.key) ? f.local[j.key] : {}
      local[j.key] = convert(trs({ ...j.rest, ...data }))
    }
    return { at: f.at, local }
  })
  return verified({
    version: 1,
    joints,
    channels,
    frames,
    losses: (input.unsupported ?? []).map((path) => ({
      path,
      action: 'unsupported',
      reason: 'Source-specific constraint',
    })),
  })
}

/** BVH channels are evaluated in the file's order, including the root translation. */
function bvh(text: string, profile: Basis): MotionAsset {
  const convert = basis(profile)
  const tokens = text.match(/[^\s{}:]+|[{}:]/g) ?? []
  let index = 0
  const next = () => tokens[index++] ?? reject('exchange.truncated', index)
  const expect = (word: string) => {
    if (next() !== word) reject('exchange.syntax', index - 1)
  }
  const number = () => {
    const v = Number(next())
    if (!Number.isFinite(v)) reject('exchange.number', index - 1)
    return v
  }
  const xyz = (): Vec3 => [number(), number(), number()]
  const joints: MotionJoint[] = [],
    offsets: Mat4[] = [],
    frames: MotionFrame[] = []
  const channels: Record<string, string[]> = Object.create(null)
  function joint(parent: string | null, depth: number) {
    if (depth > 512) reject('exchange.depth')
    const name = next()
    if (Object.hasOwn(channels, name)) reject('exchange.joint', name)
    expect('{')
    expect('OFFSET')
    const offset = transform.translation(xyz())
    offsets.push(offset)
    joints.push({ key: name, parent, rest: transform.local(convert(offset)) })
    expect('CHANNELS')
    const count = number()
    if (!Number.isInteger(count) || count < 1 || count > 6) reject('exchange.channel', name)
    const list = Array.from({ length: count }, next)
    if (
      new Set(list).size !== count ||
      list.some(
        (c) => !/^[XYZ](rotation|position)$/.test(c) || (parent !== null && c.endsWith('position')),
      )
    )
      reject('exchange.channel', name)
    channels[name] = list
    while (tokens[index] !== '}') {
      if (tokens[index] === 'End') {
        expect('End')
        expect('Site')
        expect('{')
        expect('OFFSET')
        const end = name + '/End'
        if (Object.hasOwn(channels, end)) reject('exchange.joint', end)
        const m = transform.translation(xyz())
        offsets.push(m)
        channels[end] = []
        joints.push({ key: end, parent: name, rest: transform.local(convert(m)) })
        expect('}')
      } else {
        expect('JOINT')
        joint(name, depth + 1)
      }
    }
    expect('}')
  }
  expect('HIERARCHY')
  expect('ROOT')
  joint(null, 0)
  expect('MOTION')
  expect('Frames')
  expect(':')
  const count = number()
  expect('Frame')
  expect('Time')
  expect(':')
  const step = number(),
    width = Object.values(channels).reduce((s, c) => s + c.length, 0)
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count * width !== tokens.length - index ||
    !(step > 0)
  )
    reject('exchange.frames')
  for (let i = 0; i < count; i++) {
    const local: Record<string, Mat4> = Object.create(null)
    joints.forEach(({ key }, j) => {
      let m = offsets[j]
      for (const c of channels[key]) {
        const axis: Vec3 = c[0] === 'X' ? [1, 0, 0] : c[0] === 'Y' ? [0, 1, 0] : [0, 0, 1]
        const v = number()
        const op = c.endsWith('rotation')
          ? transform.rotation(quat.fromAxisAngle(axis, (v * Math.PI) / 180))
          : transform.translation([axis[0] * v, axis[1] * v, axis[2] * v])
        m = transform.compose(m, op)
      }
      local[key] = convert(m)
    })
    frames.push({ at: i * step, local })
  }
  return verified({ version: 1, joints, frames, channels, losses: [] })
}
function decode(input: Uint8Array | string | UsdSkelTable, profile: InputProfile): MotionAsset {
  if (profile.format === 'usdSkel') {
    if (typeof input === 'string' || input instanceof Uint8Array) reject('exchange.format')
    return usdSkel(input, profile)
  }
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) reject('exchange.format')
  const text = typeof input === 'string' ? input : new TextDecoder('utf8', { fatal: true }).decode(input)
  if (profile.format === 'bvh') return bvh(text, profile)
  if (profile.format !== 'json') reject('exchange.format')
  return verified(JSON.parse(text))
}
function encode(asset: MotionAsset, profile: OutputProfile) {
  verified(asset)
  const losses = [...asset.losses]
  if (profile.format === 'baked')
    losses.push({
      path: 'channels',
      action: 'baked',
      reason: 'Only sampled local transforms are retained.',
    })
  else if (profile.format !== 'json') reject('exchange.format')
  for (const loss of losses)
    if (!profile.allow?.includes(loss.action) || profile.required?.includes(loss.path))
      reject('animation.loss', loss.path)
  const channels =
    profile.format === 'baked'
      ? Object.fromEntries(asset.joints.map((j) => [j.key, ['localMatrix']]))
      : asset.channels
  return { bytes: new TextEncoder().encode(JSON.stringify({ ...asset, channels, losses })), losses }
}
function diff(before: MotionAsset, after: MotionAsset) {
  verified(before)
  verified(after)
  const changes: string[] = []
  function compare(a: unknown, b: unknown, path: string) {
    if (a === b) return
    if (
      a &&
      b &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      Array.isArray(a) === Array.isArray(b)
    ) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
        compare((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path + '/' + k)
    } else changes.push(path)
  }
  compare(before, after, '')
  return { equal: !changes.length, changes, losses: after.losses }
}
export type EvaluatedSurface = Geometry
export const exchange = {
  /** Prepare reusable geometry, morph targets and optional skin weights. Default weights must match the target count. */
  bind,
  /** Decode UTF-8 BVH, neutral JSON or a host-provided UsdSkel table. BVH and UsdSkel require an explicit axis basis and unit scale. */
  decode,
  /** Serialize motion as UTF-8 JSON with original channels or baked local matrices. Every loss must be allowed and must spare required paths. */
  encode,
  /** List exact structural differences between validated assets and report the destination losses. */
  diff,
  /** Import BVH text in declared channel order. The axis basis must be orthogonal and the scale positive. */
  bvh,
  /** Convert a host-provided UsdSkel table to local joint matrices. Missing TRS components inherit rest values. */
  usdSkel,
}
