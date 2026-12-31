import { z } from 'zod'
import { observation } from '../engine'
import { farLimits, farPageDigest } from '../far/session/pages'
import { same } from '../ir/data'
import { fail } from '../ir/fault'
import type { Mesh } from '../scene/types'
import { decodeGeometryPage, encodeGeometryPage, pageHash } from '../virtual/codec'
import { points, statistics, voxel } from './domains'
import type { Residency, ResidencyPage } from './residency'

export type Asset =
  | Readonly<{ kind: 'mesh'; value: Mesh }>
  | Readonly<{ kind: 'voxel'; value: voxel.Block }>
  | Readonly<{ kind: 'points'; value: points.Block }>
  | Readonly<{ kind: 'statistics'; value: statistics.Tile }>

const common = {
  version: z.literal(1),
  bytes: z.int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
}
export const schema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...common,
    kind: z.literal('mesh'),
    id: z.string().min(1),
    triangles: z.int().positive(),
  }),
  z.strictObject({ ...common, kind: z.literal('voxel') }),
  z.strictObject({ ...common, kind: z.literal('points') }),
  z.strictObject({ ...common, kind: z.literal('statistics') }),
])
export type Entry = Readonly<z.output<typeof schema>>
export type Reader = (field: string, entry: Entry, signal: AbortSignal) => Promise<Uint8Array>
export type Loaded = Asset & Readonly<{ page: ResidencyPage; revision: number; valid(): boolean }>
type Limits = Pick<typeof farLimits, 'encodedBytes' | 'flightBytes' | 'reads'>

/** The authority stores entry in its projection. Bytes can be read or regenerated
 * using any provider, including a remote read or a deterministic CPU job. */
export async function pack(input: Asset): Promise<{ entry: Entry; data: Uint8Array }> {
  const { kind, value } = input
  const raw =
    kind === 'mesh'
      ? encodeGeometryPage(value)
      : kind === 'voxel'
        ? voxel.encode(value)
        : kind === 'points'
          ? points.encode(value)
          : statistics.encode(value)
  const metadata = kind === 'mesh' ? { id: value.id, triangles: value.indices.length / 3 } : {}
  const entry = Object.freeze(
    schema.parse({ version: 1, kind, ...metadata, bytes: raw.length, digest: await farPageDigest(raw) }),
  )
  return { entry, data: raw }
}

/** Mesh page IDs refer to the original mesh. Its independent page does not
 * depend on a parent LOD, another archive, or a pre-existing renderer. */
function decode(e: Entry, data: Uint8Array): Asset {
  switch (e.kind) {
    case 'mesh':
      return {
        kind: e.kind,
        value: decodeGeometryPage(
          {
            id: e.id,
            hash: pageHash(data),
            bytes: e.bytes,
            triangles: e.triangles,
            center: [0, 0, 0],
            radius: 0,
            error: 0,
            children: [],
          },
          data.slice(),
        ),
      }
    case 'voxel':
      return { kind: e.kind, value: voxel.decode(data) }
    case 'statistics':
      return { kind: e.kind, value: statistics.decode(data) }
    case 'points':
      return { kind: e.kind, value: points.decode(data) }
  }
}

const reject = (reason: string, message: string) =>
  fail(reason, ['representation', 'archive'], message, {}, 'runtime')

/** Validate promises that can be checked against the decoded native format. External
 * semantics and accuracy certificates still belong to the registered provider. */
export function verify(asset: Asset, supply: observation.Supply) {
  const needs = (key: string) => supply.provides.includes(key)
  const mismatch = () =>
    reject('representationConditions', 'The decoded asset does not satisfy the source declaration.')
  if (
    (needs('mesh') && asset.kind !== 'mesh') ||
    ((needs('points') || needs('sampleId')) && asset.kind !== 'points') ||
    (needs('density') && (asset.kind !== 'voxel' || !asset.value.hasDensity)) ||
    (needs('tile') && asset.kind !== 'statistics')
  )
    mismatch()
  if (
    asset.kind === 'points' &&
    asset.value.samples.some((p) => (needs('frame') && !p.normal) || (needs('sourceId') && !p.sourceId))
  )
    mismatch()
  if (asset.kind === 'statistics') {
    const tile = asset.value
    if (
      (needs('coverage') && !tile.area.mass) ||
      (tile.area.covered > 0 &&
        ((needs('slope') && !tile.moments) || (needs('color') && !tile.hasColor))) ||
      needs('sourceId') ||
      needs('surfaceHit')
    )
      mismatch()
    for (const [key, value] of Object.entries({
      measure: tile.measure,
      basis: tile.basis,
      band: tile.band,
      direction: tile.direction.join(','),
      epoch: tile.epoch,
    })) {
      if (supply.conditions?.[key] !== undefined && supply.conditions[key] !== value) mismatch()
    }
  }
}
type Job = { abort: AbortController; result: Promise<{ data: Uint8Array; first?: Asset }> }

/** One reader for one scope and generation. The caller owns the observation.
 * Cache only checked encoded bytes; returned copies, decoded values and device
 * leases belong to the consumer. Charge unresolved reads until the port settles,
 * even if it ignores cancellation. */
export function open(initial: observation.Observation, fetch: Reader, options: Partial<Limits> = {}) {
  const { encodedBytes, flightBytes, reads } = { ...farLimits, ...options }
  if (![encodedBytes, flightBytes, reads].every((n) => Number.isSafeInteger(n) && n > 0))
    reject('executionBudget', 'Expected finite positive read and byte limits.')
  const cache = new Map<string, Uint8Array>()
  const jobs = new Map<string, Job>()
  let retained = 0,
    pending = 0,
    flight = 0,
    started = 0,
    closed = false
  let source = initial
  function check(read: observation.Observation, field?: string) {
    if (
      closed ||
      !observation.valid(read) ||
      read.quality !== 'exact' ||
      (field !== undefined && !read.permittedFields.includes(field))
    )
      reject('farOwnership', 'An exact, authorized observation is required.')
  }
  check(initial)
  function evict(field: string) {
    const job = jobs.get(field)
    jobs.delete(field)
    const bytes = cache.get(field)
    if (bytes) retained -= bytes.length
    cache.delete(field)
    job?.abort.abort()
  }
  function retain(field: string, data: Uint8Array) {
    while (retained + data.length > encodedBytes && cache.size) evict(cache.keys().next().value!)
    cache.set(field, data)
    retained += data.length
  }
  function request(field: string, entry: Entry, read: observation.Observation) {
    const existing = jobs.get(field)
    if (existing) return existing
    if (entry.bytes > encodedBytes || entry.bytes > flightBytes - flight || pending >= reads)
      return reject('executionBudget', 'A page or pending read exceeds archive limits.')
    const abort = new AbortController()
    pending++
    flight += entry.bytes
    started++
    const valid = () => !abort.signal.aborted && read === source && observation.valid(read) && !closed
    const result = Promise.resolve()
      .then(async () => {
        if (!valid()) return reject('farOwnership', 'Read expired before dispatch.')
        const bytes = await fetch(field, entry, abort.signal)
        if (!valid()) return reject('farOwnership', 'Read expired during dispatch.')
        if (!(bytes instanceof Uint8Array) || bytes.length !== entry.bytes)
          return reject('farPage', 'Page length differs from the manifest.')
        const data = new Uint8Array(bytes)
        if ((await farPageDigest(data)) !== entry.digest)
          return reject('farPage', 'Page content differs from the manifest.')
        if (!valid()) return reject('farOwnership', 'Read expired during validation.')
        // Reject unsupported, damaged or cross-format bodies before admission.
        const first = decode(entry, data)
        retain(field, data)
        return { data, first }
      })
      .finally(() => {
        flight -= entry.bytes
        pending--
        if (jobs.get(field)?.abort === abort) jobs.delete(field)
      })
    const job = { abort, result }
    jobs.set(field, job)
    return job
  }
  async function load(field: string): Promise<Loaded> {
    const read = source
    check(read, field)
    const entry = Object.freeze(schema.parse(read.values[field]))
    let asset: Asset | undefined
    let data = cache.get(field)
    if (data) {
      cache.delete(field)
      cache.set(field, data)
    } else {
      const job = request(field, entry, read)
      const delivery = await job.result
      data = delivery.data
      asset = delivery.first
      delete delivery.first
      if (job.abort.signal.aborted) return reject('farOwnership', 'Read was cancelled.')
    }
    const valid = () => !closed && source === read && observation.valid(read)
    if (!valid()) return reject('farOwnership', 'Read expired before delivery.')
    const page: ResidencyPage = {
      read,
      id: field,
      output: field,
      scope: read.scope,
      generation: read.generation,
      at: read.at,
      quality: entry.kind + '@' + entry.version,
      digest: entry.digest,
      data: data.slice(),
    }
    return { ...(asset ?? decode(entry, data)), page, revision: read.revision, valid }
  }
  function invalidate(prior?: observation.Observation) {
    const previous = [...jobs.values()]
    jobs.clear()
    for (const [field, data] of cache) {
      // Only the manifest of the new authorized observation permits reuse.
      if (
        prior &&
        source.permittedFields.includes(field) &&
        same(source.values[field], prior.values[field])
      )
        continue
      cache.delete(field)
      retained -= data.length
    }
    for (const job of previous) job.abort.abort()
  }
  function replace(next: observation.Observation) {
    check(next)
    if (
      next.scope !== source.scope ||
      next.generation !== source.generation ||
      next.source !== source.source ||
      next.revision <= source.revision ||
      next.at < source.at ||
      next.frameOfReference !== source.frameOfReference ||
      next.producerClock !== source.producerClock
    )
      reject('farOwnership', 'Replacement needs a later revision from the same authority.')
    const prior = source
    source = next
    invalidate(prior)
  }
  return Object.freeze({
    load,
    evict,
    replace,
    close() {
      closed = true
      invalidate()
    },
    stats: () => ({ encodedBytes: retained, flightBytes: flight, pending, started }),
  })
}

/** Submit encoded bytes for consumers that understand this page format.
 * Render-specific packing is a separate transform and must have its own digest. */
export async function reserve(owner: Residency, loaded: Loaded, grant: observation.Grant) {
  if (!loaded.valid()) return reject('farOwnership', 'Expired page.')
  const lease = await owner.reserve(loaded.page, grant)
  if (!loaded.valid()) {
    owner.release(lease)
    return reject('farOwnership', 'Page changed while reserving.')
  }
  return lease
}
