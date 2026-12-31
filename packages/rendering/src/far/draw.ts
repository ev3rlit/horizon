import { changedWords } from './space/patches'
import { packFrontier, readFrontier } from './session/selection'
import type { HostContext, HostModule } from '../host/types'
import type { Mesh, Vec3, ViewCamera } from '../scene/types'
import { dot, rotate } from '../scene/math'
import type { Draw, FarRead, Lookup } from './session/types'
import type { Brick } from './space/brick'
import { morton } from './space/brick'
import type { DepthTile } from './space/tile'
import { farOptions } from './declarations'
import { fail } from '../ir/fault'
import type { Roles } from './types'

export type FarAsset = Mesh | Brick | DepthTile
export type FarInstance = Readonly<{
  asset: FarAsset
  /** Exact source geometry when the eye leaves a depth tile's domain. */
  original?: Mesh
  position: Vec3
  previous?: Vec3
  scale?: number
  color: Vec3
  coverage?: number
  roughness?: number
  metallic?: number
  variance?: number
  /** Local identity within a multi-instance node. */
  key?: string
}>
export type FarPayload = (draw: Draw, context: HostContext, lookup: Lookup) => readonly FarInstance[]
type Packed = { words: Float32Array; vertices: number; center: Vec3; radius: number }
const packed = new WeakMap<FarAsset, Packed>()
/** Local coordinates only. Atlas offsets are word indices, including all depth layers. */
export function packFarAsset(asset: FarAsset): Packed {
  const found = packed.get(asset)
  if (found) return found
  let words: Float32Array,
    vertices = 6,
    center: Vec3,
    radius: number
  if ('depth' in asset) {
    const t = asset
    center = t.center
    radius = t.radius
    words = new Float32Array(20 + t.depth.length * 8)
    words.set([2, t.texels, t.layers, 0, ...center, radius, ...t.right, 0, ...t.up, 0, ...t.toward, 0])
    for (let j = 0; j < t.depth.length; j++) {
      if (!Number.isFinite(t.depth[j])) continue
      words.set(t.normal.subarray(3 * j, 3 * j + 3), 20 + j * 8)
      words[23 + j * 8] = t.depth[j]
      words.set(t.color.subarray(4 * j, 4 * j + 4), 24 + j * 8)
    }
  } else {
    const brick = 'mask' in asset ? asset : undefined
    const mesh = 'mask' in asset ? asset.mesh : asset
    const { positions, normals, indices } = mesh
    const n = brick?.size ?? 0,
      h = brick ? 3 + n ** 3 + brick.faces.length : 2
    if (!indices.length || indices.length % 3 || h + indices.length * 2 >= 16777216)
      fail('farAsset', [mesh.id], 'Split oversized or incomplete meshes before upload.')
    // A clipmap shares grid corners extensively. Store four indices per word
    // and a single position/normal pair per source vertex. Bricks keep their
    // face ranges directly addressable in the fragment shader.
    center = [0, 0, 0]
    radius = 0
    const indexWords = brick ? 0 : Math.ceil(indices.length / 4)
    const vertexCount = brick ? indices.length : positions.length / 3
    words = new Float32Array(4 * (h + indexWords) + vertexCount * 8)
    if (!brick) {
      words.set(indices, 4 * h)
      for (const i of indices) if (i >= vertexCount) fail('farAsset', [mesh.id], 'Missing vertex.')
    }
    for (let j = 0; j < vertexCount; j++) {
      const i = (brick ? indices[j] : j) * 3,
        a = (h + indexWords) * 4 + j * 8
      if (i + 2 >= positions.length || i + 2 >= normals.length)
        fail('farAsset', [mesh.id], 'Missing vertex data.')
      words[a] = positions[i]
      words[a + 1] = positions[i + 1]
      words[a + 2] = positions[i + 2]
      words[a + 4] = normals[i]
      words[a + 5] = normals[i + 1]
      words[a + 6] = normals[i + 2]
      radius = Math.max(radius, Math.hypot(positions[i], positions[i + 1], positions[i + 2]))
    }
    if (brick) {
      const half = (n * brick.step) / 2
      center = [brick.min[0] + half, brick.min[1] + half, brick.min[2] + half]
      radius = Math.sqrt(3) * half
      words.set([...brick.min, brick.step], 8)
      const offsets = new Uint32Array(n ** 3)
      let rank = 0
      for (let i = 0; i < n ** 3; i++) if (brick.mask[i >>> 5] & (1 << (i & 31))) offsets[i] = ++rank
      for (let i = 0; i < n ** 3; i++) {
        const k = offsets[morton(i % n, Math.floor(i / n) % n, Math.floor(i / n / n))]
        if (k) {
          words[12 + 4 * i] = 3 + n ** 3 + brick.offsets[k - 1]
          words[13 + 4 * i] = brick.offsets[k] - brick.offsets[k - 1]
        }
      }
      brick.faces.forEach((face, i) => (words[4 * (3 + n ** 3 + i)] = h + face * 6))
    } else vertices = indices.length
    words.set([brick ? 1 : 0, n, 0, h + indexWords, ...center, radius])
  }
  if (!Number.isFinite(radius) || radius <= 0 || !words.every(Number.isFinite))
    fail('farAsset', [], 'Invalid asset bounds or samples.')
  const result = { words, vertices, center, radius }
  packed.set(asset, result)
  return result
}
type Entry = { draw: Draw; instance: FarInstance; branch: number }
type Batch = { asset: Packed; items: Entry[] }
function token(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0 || 1
}
type History = { tokens: Map<number, string>; phase: number }
function build(ctx: HostContext, read: FarRead, payload: FarPayload, history: History) {
  const tokens = new Map<number, string>()
  const phase = ctx.historyValid ? (history.phase + 1) % 64 : 0
  const { choice, lookup, requireOutput } = read(ctx)
  const table = new Map<FarAsset, Entry[]>()
  const features = new Map(ctx.plan.document.features.map((f) => [f.id, f]))
  const policy = <K extends keyof Roles>(role: K, id: string) => {
    const f =
      features.get('far.' + role + '.' + id) ?? fail('farBinding', [role, id], 'Unknown draw owner.')
    return farOptions(f, role)
  }
  const policies = new Map<string, ReturnType<typeof bind>>()
  function bind(draw: Draw) {
    const group = draw.form === 'ring' ? policy('clipmap', draw.owner) : policy('group', draw.owner)
    const appearance = policy('appearance', group.appearance)
    const coverage =
      'coverage' in group ? policy('coverage', group.coverage) : { mode: 'opaque' as const }
    const samples = policy('sampling', 'samples' in coverage ? coverage.samples : appearance.samples)
    return { appearance, coverage, samples }
  }
  let total = 0,
    fallback = 0
  const eye: ViewCamera = ctx.camera as ViewCamera
  const forward = rotate(eye.rotation, [0, 0, -1])
  // Unlinked and reference plans must submit the sole CPU cover, even with a custom selector.
  const gpu = ctx.plan.passes.some((p) => p.pass.id === 'far.select')
  const cutting = packFrontier(gpu ? choice : { ...choice, frontier: undefined }, ctx.camera.position)
  for (const draw of cutting.draws) {
    const instances = payload(draw, ctx, lookup)
    if (!instances.length) fail('farPayload', [draw.node], 'Missing representation payload.')
    for (const instance of instances) {
      let asset = instance.asset
      let selected = draw
      if ('mask' in asset !== (draw.form === 'voxel') || 'depth' in asset !== (draw.form === 'impostor'))
        fail('farPayload', [draw.node], 'Representation disagrees with asset.')
      if ('mask' in asset || 'depth' in asset) {
        const { center, radius } = packFarAsset(asset)
        const scale = instance.scale ?? 1
        const offset: Vec3 = [
          instance.position[0] - eye.position[0] + scale * center[0],
          instance.position[1] - eye.position[1] + scale * center[1],
          instance.position[2] - eye.position[2] + scale * center[2],
        ]
        // The billboard requires a complete entry and exit. A ray through the
        // eye or the back of a depth sheet cannot guarantee either.
        if (
          eye.projection === 'orthographic' ||
          dot(offset, forward) <= eye.near + scale * radius ||
          ('depth' in asset && dot(offset, asset.toward) >= -scale * radius)
        ) {
          requireOutput?.('mesh')
          asset =
            'mask' in asset
              ? asset.mesh
              : (instance.original ??
                fail('farPayload', [draw.node], 'Missing original mesh for an invalid depth-tile view.'))
          selected = { ...draw, form: 'original' }
          fallback++
        }
      }
      const list = table.get(asset) ?? []
      // Look up the decision with the original frontier object even when the
      // raster representation had to change at the near plane.
      list.push({ draw: selected, instance, branch: cutting.codes.get(draw) ?? 0 })
      table.set(asset, list)
      total++
    }
  }
  const batches: Batch[] = [],
    assets: Packed[] = []
  let wordCount = 0
  // Ring offsets must not move when the number of object batches changes.
  const ordered = [...table].sort(
    ([, a], [, b]) => Number(b[0].draw.form === 'ring') - Number(a[0].draw.form === 'ring'),
  )
  for (const [asset, entries] of ordered) {
    const a = packFarAsset(asset)
    assets.push(a)
    wordCount += a.words.length / 4
    for (let i = 0; i < entries.length; i += 256)
      batches.push({ asset: a, items: entries.slice(i, i + 256) })
  }
  const count = Math.max(1, batches.length)
  if (count > 65535 * 64 || wordCount > 0xffffff || total > 0xffffff)
    fail('farBudget', [], 'Split this draw list into smaller domains.')
  const records = new Float32Array(24 * Math.max(total, 1))
  const bits = new Uint32Array(records.buffer)
  const groups = new Uint32Array(count * 4),
    args = new Uint32Array(count * 4)
  const visible = new Uint32Array(Math.max(total, 1))
  const links = gpu ? new Uint32Array(visible.length) : undefined
  const ids = new Map<number, OwnerRecord>()
  const tilePath = ctx.plan.passes.some((p) => p.pass.id === 'far.traceBricks')
  const jobs: number[] = []
  let start = 0,
    offset = 0
  batches.forEach(({ asset, items }, b) => {
    // Assign complete batches only. After compaction, a visible row may have
    // moved anywhere within this range. The hit cache never exceeds 1 MiB.
    const tiled = tilePath && asset.words[0] === 1 && jobs.length + items.length <= 4096
    const first = start
    groups.set([start, items.length, asset.vertices, offset], b * 4)
    args.set([asset.vertices, items.length, 0, 0], b * 4)
    if (asset !== batches[b + 1]?.asset) offset += asset.words.length / 4
    for (const { draw, instance: i, branch } of items) {
      const k = draw.form === 'ring' ? 'ring:' + draw.owner : 'group:' + draw.owner
      const p = policies.get(k) ?? bind(draw)
      policies.set(k, p)
      const { samples, appearance, coverage } = p
      const scale = i.scale ?? 1
      const origin = i.position.map((x, j) => x - ctx.camera.position[j])
      const a = start * 24
      let q = i.coverage ?? 1
      if (coverage.mode === 'opaque') q = 1
      if (coverage.mode === 'cutout') q = Number(q >= 0.5)
      const key = i.key ?? draw.node
      const identity = JSON.stringify([draw.owner, draw.node, key, draw.ref.generation, draw.form])
      let id = token(identity)
      // Never alias the previous accepted frame even when two stable IDs hash alike.
      while (
        (tokens.has(id) && tokens.get(id) !== identity) ||
        (history.tokens.has(id) && history.tokens.get(id) !== identity)
      )
        id = (id + 1) >>> 0 || 1
      tokens.set(id, identity)
      if (ids.has(id) || scale <= 0 || !(q >= 0 && q <= 1))
        fail('farPayload', [draw.node], 'Duplicate history token, invalid scale or area.')
      ids.set(id, {
        owner: draw.owner,
        node: draw.node,
        form: draw.form,
        key,
        generation: draw.ref.generation,
      })
      records.set(
        [
          ...origin,
          scale,
          ...asset.center.map((x, j) => origin[j] + scale * x),
          asset.radius * scale,
          ...i.color,
          q,
          i.roughness ?? 0.6,
          i.metallic ?? 0,
          i.variance ?? 0,
          appearance.glints ? 1 : 0,
        ],
        a,
      )
      records.set(
        [
          ...(i.previous ?? i.position).map((x, j) => x - ctx.camera.position[j]),
          draw.status === 'overLimit' ? 1 : 0,
        ],
        a + 20,
      )
      if (!records.subarray(a, a + 24).every(Number.isFinite))
        fail('farPayload', [draw.node], 'Invalid transform or material.')
      bits.set(
        [
          samples.seed,
          samples.temporal === 'stbn' ? 1 : 0,
          id,
          coverage.mode === 'hashed'
            ? 1
            : samples.spatial === 'blue'
              ? 2
              : samples.spatial === 'white'
                ? 3
                : 4,
        ],
        a + 16,
      )
      if (links) links[start] = branch
      if (tiled) {
        jobs.push(b * 256 + start - first)
        bits[a + 19] |= jobs.length << 8
      }
      visible[start] = start
      start++
    }
  })
  return {
    fallback,
    jobs: new Uint32Array(jobs.length ? jobs : [0xffffffff]),
    tileCount: jobs.length,
    assets,
    groups,
    records,
    visible,
    args,
    count,
    links,
    cutting,
    words: Math.max(1, wordCount),
    total,
    ids,
    tokens,
    phase,
  }
}
type OwnerRecord = Readonly<{
  owner: string
  node: string
  form: Draw['form']
  key: string
  generation: number
}>
export type OwnerTable = ReadonlyMap<number, OwnerRecord>
type PackedWarmup = {
  source: string
  assets: Packed[]
  records: Float32Array
  assetGeneration: number
  recordGeneration: number
  cursor: number
  status: 'filling' | 'waiting' | 'ready' | 'unknown'
  boundary: number
}
export function farDrawHost(payload: FarPayload, observe?: (view: string, table: OwnerTable) => void) {
  return (read: FarRead): HostModule => {
    const state = (c: HostContext) =>
      c.state('view', () => ({
        generation: null as number | null,
        warming: undefined as PackedWarmup | undefined,
        deferred: new Map<number, readonly (readonly import('./session/types').Page[])[]>(),
        assets: [] as Packed[],
        records: undefined as Float32Array | undefined,
        recordGeneration: null as number | null,
        tokens: new Map<number, string>(),
        phase: 0,
      }))
    const frames = new WeakMap<object, ReturnType<typeof build>>()
    const data = (c: HostContext) => {
      if (!c.display) return
      let d = frames.get(c.display)
      if (!d) {
        d = build(c, read, payload, state(c))
        frames.set(c.display, d)
      }
      return d
    }
    return {
      id: 'far.session',
      prefill(c, owner, storage) {
        const cache = state(c)
        if (cache.warming?.status === 'unknown')
          fail(
            'farCoverage',
            ['prefill'],
            'Unknown prefill completion. Rebind the lost device.',
            {},
            'runtime',
          )
        const packed = data(c)
        if (!packed?.assets.length) return
        const capacity = packed.words * 16 + packed.records.byteLength
        if (
          cache.generation !== null &&
          cache.generation === c.generation('far.assets') &&
          cache.recordGeneration === c.generation('far.instances') &&
          cache.records?.byteLength === packed.records.byteLength &&
          cache.assets.reduce((bytes, asset) => bytes + asset.words.byteLength, 0) === packed.words * 16
        )
          return
        if (owner.stats().uploadBytes < 16)
          fail('executionBudget', ['prefill'], 'A whole packed texel must fit.', {}, 'runtime')
        // Always prefill the first immutable atlas in strict mode. A new plan
        // is admitted by the graph allocator; a slot is never charged twice.
        const assets = storage('far.assets'),
          instances = storage('far.instances')
        if (cache.generation === assets.generation && cache.recordGeneration === instances.generation)
          return
        const publication = read(c).lease.request.publication
        const source = JSON.stringify([publication.world, publication.lineage, publication.sources])
        let warm = cache.warming
        if (
          !warm ||
          warm.source !== source ||
          warm.assetGeneration !== assets.generation ||
          warm.recordGeneration !== instances.generation
        ) {
          cache.generation = cache.recordGeneration = null
          cache.warming = warm = {
            source,
            assets: packed.assets,
            records: packed.records,
            assetGeneration: assets.generation,
            recordGeneration: instances.generation,
            cursor: 0,
            status: 'filling',
            boundary: -1,
          }
        }
        if (warm.status === 'ready' && warm.boundary < owner.stats().sequence) {
          // A newer choice with the same allocation size still passes the
          // normal byte-delta comparison before it can be drawn.
          cache.generation = warm.assetGeneration
          cache.recordGeneration = warm.recordGeneration
          cache.assets = warm.assets
          cache.records = warm.records
          cache.warming = undefined
          return
        }
        if (warm.status === 'filling') {
          let offset = 0
          const part = (target: typeof assets, data: Float32Array, start: number) => {
            const skip = Math.max(warm.cursor - offset, 0)
            const n = Math.min(Math.floor(owner.remaining() / 16) * 16, data.byteLength - skip)
            if (n > 0) {
              try {
                target.write(start + skip, new Uint8Array(data.buffer, data.byteOffset + skip, n))
                warm.cursor += n
              } catch (error) {
                warm.status = 'unknown'
                throw error
              }
            }
            offset += data.byteLength
          }
          for (const asset of warm.assets) part(assets, asset.words, offset)
          part(instances, warm.records, 0)
          if (warm.cursor === capacity) {
            warm.status = 'waiting'
            warm.boundary = owner.stats().sequence
            owner.track(
              Promise.resolve()
                .then(() => {
                  const completion = c.device.idle()
                  if (!completion || typeof completion.then !== 'function')
                    fail(
                      'farCoverage',
                      ['prefill'],
                      'Missing upload completion evidence.',
                      {},
                      'runtime',
                    )
                  return completion
                })
                .then(
                  () => {
                    warm.status = 'ready'
                  },
                  () => {
                    warm.status = 'unknown'
                  },
                ),
            )
          }
        }
        fail(
          'frameDropped',
          ['prefill'],
          'Packed geometry is still being prepared.',
          {
            uploaded: warm.cursor,
            required: capacity,
            nextBoundary: true,
          },
          'runtime',
        )
      },
      inputs: {
        'far.branchCount': (c) => Math.max(1, data(c)?.cutting.rows.length ?? 0),
        'far.decisionCount': (c) => 1 + Math.max(1, data(c)?.cutting.rows.length ?? 0),
        'far.branchGroups': (c) => Math.max(1, Math.ceil((data(c)?.cutting.rows.length ?? 0) / 64)),
        'far.capacity': (c) => Math.max(1, data(c)?.total ?? 0),
        'far.phase': (c) => data(c)?.phase ?? 0,
        'far.tileJobs': (c) => data(c)?.jobs.length ?? 1,
        'far.tileHits': (c) => (data(c)?.jobs.length ?? 1) * 64,
        'far.words': (c) => data(c)?.words ?? 1,
        'far.batches': (c) => data(c)?.count ?? 1,
        'far.dispatch': (c) => Math.ceil((data(c)?.count ?? 1) / 64),
      },
      operations: {
        'far.publishBranches': (c) => {
          const d = data(c) ?? fail('farDisplay', [], 'No display lease.')
          if (!d.links) fail('farDisplay', [], 'No resident level selection.')
          c.writeBuffer('far.links', 0, d.links)
          c.writeBuffer('far.branches', 0, d.cutting.nodes)
          c.measure('render.far.bytes', d.links.byteLength + d.cutting.nodes.byteLength)
          c.measure('render.far.branches', d.cutting.rows.length)
          const map = state(c).deferred
          const values = c.readback('far.decisions')?.pixels.data
          const epoch = (c.frame + 1) >>> 0
          const missing = d.cutting.rows.map((row) => row.missing)
          const feedback = read(c).feedback
          if (values instanceof Uint32Array) {
            const pending = map.get(values[0])
            const result = pending && readFrontier(values, values[0], pending)
            if (result) {
              c.measure('render.far.gpu.expanded', result.expanded)
              c.measure('render.far.gpu.requested', result.pages.length)
              const completed = values[0]
              c.afterSubmit(() => {
                map.delete(completed)
                feedback?.(result.pages)
              })
            }
          }
          c.afterSubmit(() => {
            map.set(epoch, missing)
            if (map.size > 8) map.delete(map.keys().next().value!)
          })
        },
        'far.upload': (c) => {
          const d = data(c) ?? fail('farDisplay', [], 'No display lease.')
          const cache = state(c)
          const generation = c.generation('far.assets')
          const reuse = generation !== null && cache.generation === generation
          let bytes = 0
          function send(id: string, values: Float32Array | Uint32Array, at = 0) {
            c.writeBuffer('far.' + id, at, values)
            bytes += values.byteLength
          }
          const recordGeneration = c.generation('far.instances')
          const reuseRecords = recordGeneration !== null && cache.recordGeneration === recordGeneration
          // A failed submission may still have written a prefix of a persistent buffer.
          // Invalidate the mirror before the first write and publish it only on acceptance.
          cache.generation = null
          cache.recordGeneration = null
          function delta(id: string, at: number, prior: Float32Array | undefined, next: Float32Array) {
            if (prior === next) return
            if (!prior || prior.length !== next.length) {
              send(id, next, at)
              return
            }
            const changes = changedWords(prior, next, id === 'assets' ? 64 : 32, 4)
            if (changes.length > 8192) {
              send(id, next, at)
              return
            }
            for (const { start, end } of changes) send(id, next.subarray(start, end), at + 4 * start)
          }
          let offset = 0,
            previousOffset = 0
          for (let i = 0; i < d.assets.length; i++) {
            const asset = d.assets[i]
            const prior = cache.assets[i]
            delta(
              'assets',
              offset,
              reuse && offset === previousOffset ? prior?.words : undefined,
              asset.words,
            )
            previousOffset += prior?.words.byteLength ?? 0
            offset += asset.words.byteLength
          }
          c.measure('render.far.assetBytes', bytes)
          send('batches', d.groups)
          if (c.running?.pass.writes?.some((w) => w.resource === 'far.tileJobs')) {
            send('tileJobs', d.jobs)
            c.measure('render.far.brickTiles', d.tileCount)
          }
          const start = bytes
          delta('instances', 0, reuseRecords ? cache.records : undefined, d.records)
          c.measure('render.far.instanceBytes', bytes - start)
          if (c.running?.pass.writes?.some((w) => w.resource === 'far.arguments')) {
            send('tileHits', new Uint32Array(1))
            send('arguments', d.args)
            send('visible', d.visible)
          }
          c.measure('render.far.instances', d.total)
          c.measure('render.far.rayFallbacks', d.fallback)
          c.measure('render.far.bytes', bytes)
          c.measure('render.far.batches', d.count)
          c.afterSubmit(() => {
            cache.assets = d.assets
            cache.generation = generation
            cache.records = d.records
            cache.recordGeneration = recordGeneration
            cache.tokens = d.tokens
            cache.phase = d.phase
            if (c.display) observe?.(c.display.view, d.ids)
          })
        },
      },
    }
  }
}
