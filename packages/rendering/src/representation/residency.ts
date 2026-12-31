import { observation } from '../engine'
import type { Device, DeviceBuffer } from '../device/types'
import { farPageDigest } from './residency-digest'
import { fail } from '../ir/fault'
import { retainedTableBytes } from '../host/deformation-retention'

/** An authorized, decoded output, not necessarily its source file or encoded byte length. */
export type ResidencyPage = Readonly<{
  /** Preserve the exact issued projection for routes bound to one revision. */
  read?: observation.Observation
  id: string
  output: string
  quality: string
  scope: string
  generation: number
  at: number
  data: Uint8Array
  /** If present, checked against the decoded bytes before reserving anything. */
  digest?: string
}>
export type ResidencyChunk = Readonly<{
  slot: number
  generation: number
  offset: number
  validBytes: number
  digest: string
  data: Uint8Array
}>
export type ResidencyOptions = Readonly<{
  device: string
  bytes: number
  uploadBytes: number
  /** Resolve only after the inactive range is usable. Rejection quarantines the transfer. */
  write(chunk: ResidencyChunk): Promise<void>
  reclaim?(slot: number): void
  /** Binding limit, independent of the per-boundary transfer limit. */
  chunkBytes?: number
}>
export type ResidencyLease = Readonly<{
  read?: observation.Observation
  id: string
  output: string
  scope: string
  at: number
  sourceGeneration: number
  digest: string
  bytes: number
  generation: number
}>
type State = {
  grant: observation.Grant
  published: boolean
  parts: observation.Lease[]
}
type Part = {
  chunk: ResidencyChunk
  state: 'reserved' | 'pending' | 'ready' | 'unknown'
  completed: number
}
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0
const reject = (message: string, reason = 'farCoverage'): never =>
  fail(reason, ['residency'], message, {}, 'runtime')

/** Check against the source's declared access domain, never just the cache key. */
export function checkResidencyGrant(
  page: Pick<ResidencyPage, 'scope' | 'generation' | 'at' | 'output' | 'read'>,
  grant: observation.Grant,
) {
  if (
    !observation.authorized(grant) ||
    (page.read !== undefined &&
      (!observation.valid(page.read) ||
        page.read.scope !== page.scope ||
        page.read.generation !== page.generation ||
        page.read.at !== page.at ||
        !page.read.permittedFields.includes(page.output))) ||
    grant.scope !== page.scope ||
    grant.generation !== page.generation ||
    !grant.fields.includes(page.output) ||
    !valid(page.at) ||
    page.at < grant.span[0] ||
    page.at >= grant.span[1]
  )
    reject('The page is not readable in this observation.', 'farOwnership')
}

/** One device generation and one shared transfer allowance for pages and immediate writes.
 * The host supplies the real write and completion ports. No page can be published by polling CPU progress.
 */
export function createResidency(options: ResidencyOptions) {
  return makeOwner(options, 4, (bytes) => bytes)
}
function makeOwner(options: ResidencyOptions, align: number, allocation: (bytes: number) => number) {
  const { device, uploadBytes, bytes, write, reclaim } = options
  const cap = Math.min(uploadBytes, options.chunkBytes ?? uploadBytes)
  const step = cap - (cap % align)
  if (!device || !valid(bytes) || !bytes || !valid(uploadBytes) || !valid(cap) || !step)
    reject('A whole aligned upload unit must fit.', 'executionBudget')
  if (typeof write !== 'function') reject('A device writer is required.')
  const parts = new Map<number, Part>()
  const readers = new WeakMap<ResidencyLease, State>()
  const jobs = new Set<Promise<void>>()
  function track(task: Promise<void>) {
    jobs.add(task)
    const done = () => jobs.delete(task)
    void task.then(done, done)
  }
  const pool = observation.pagePool(device, bytes, (slot) => {
    parts.delete(slot)
    reclaim?.(slot)
  })
  let sequence = -1,
    sent = 0,
    direct = 0,
    transferred = 0,
    generation = 1
  // The last GL texel and the final texture row both count against capacity.
  function reservationSize(length: number) {
    if (!valid(length)) return reject('Invalid decoded byte length.', 'farPage')
    const tail = length % step
    return (
      Math.floor(length / step) * allocation(step) +
      (tail ? allocation(Math.ceil(tail / align) * align) : 0)
    )
  }
  let invalidated = false
  function begin(next: number) {
    if (!valid(next) || next < sequence) reject('A transfer boundary must be monotone.')
    invalidated = false
    if (sequence !== next) {
      sequence = next
      sent = direct = 0
    }
  }
  function charge(n: number, immediate = true) {
    if (sequence < 0 || !valid(n) || n > uploadBytes - sent)
      fail(
        'executionBudget',
        ['residency', 'uploadBytes'],
        'Upload exceeds the remaining group budget.',
        { sequence, bytes: n, remaining: uploadBytes - sent },
        'runtime',
      )
    sent += n
    transferred += n
    if (immediate) direct += n
  }
  function read(lease: ResidencyLease) {
    const state = readers.get(lease)
    if (!state || lease.generation !== generation)
      return reject('The lease has expired.', 'farOwnership')
    checkResidencyGrant({ ...lease, generation: lease.sourceGeneration }, state.grant)
    return state
  }
  async function reserve(page: ResidencyPage, grant: observation.Grant) {
    checkResidencyGrant(page, grant)
    if (
      !page.id ||
      !page.output ||
      !page.quality ||
      !(page.data instanceof Uint8Array) ||
      !page.data.length
    )
      return reject('Invalid representation page.', 'farPage')
    if (reservationSize(page.data.length) > bytes)
      return reject('Page exceeds device capacity.', 'executionBudget')
    // Capture metadata and bytes before handing control to an asynchronous digest.
    const input = { ...page, data: new Uint8Array(page.data) }
    invalidated = false
    const epoch = generation
    const digest = await farPageDigest(input.data)
    if (input.digest !== undefined && input.digest !== digest)
      return reject('The declared page digest is incorrect.', 'farPage')
    const chunks: Omit<ResidencyChunk, 'slot'>[] = []
    for (let offset = 0; offset < input.data.length; offset += step) {
      const validBytes = Math.min(step, input.data.length - offset)
      const data = new Uint8Array(Math.ceil(validBytes / align) * align)
      data.set(input.data.subarray(offset, offset + validBytes))
      chunks.push({ generation: epoch, offset, validBytes, data, digest: await farPageDigest(data) })
    }
    checkResidencyGrant(input, grant)
    if (generation !== epoch) return reject('The device changed while preparing the page.')
    const state: State = { grant, parts: [], published: false }
    try {
      for (const chunk of chunks) {
        const r = pool.reserve(
          {
            grantClass: grant.id,
            artifactDigest: chunk.digest,
            output: input.output,
            quality: input.quality,
            page: JSON.stringify([input.id, digest, chunk.offset]),
            bytes: chunk.data.length,
            metadata: allocation(chunk.data.length) - chunk.data.length,
          },
          grant,
        )
        if (!r.ok)
          return reject(r.error.code, r.error.code === 'cine.budget' ? 'executionBudget' : 'farPage')
        const ref = r.value
        state.parts.push(ref)
        if (!parts.has(ref.slot))
          parts.set(ref.slot, {
            chunk: { ...chunk, slot: ref.slot },
            state: 'reserved',
            completed: -1,
          })
      }
    } catch (error) {
      for (const ref of state.parts) pool.release(ref)
      throw error
    }
    const lease = Object.freeze({
      id: input.id,
      ...(input.read && { read: input.read }),
      output: input.output,
      scope: input.scope,
      at: input.at,
      sourceGeneration: input.generation,
      digest,
      bytes: input.data.length,
      generation: epoch,
    })
    readers.set(lease, state)
    return lease
  }
  function advance(lease: ResidencyLease) {
    const state = read(lease)
    if (sequence < 0) return reject('Start a transfer boundary first.')
    let issued = 0
    for (const ref of state.parts) {
      const part = parts.get(ref.slot)!
      if (part.state === 'unknown') return reject('Missing completion evidence.')
      if (part.state !== 'reserved') continue
      const { chunk } = part
      if (chunk.data.length > uploadBytes - sent) break
      const r = pool.begin(ref, uploadBytes - sent)
      if (!r.ok) return reject(r.error.code)
      const { ticket, bytes } = r.value
      charge(bytes, false)
      part.state = 'pending'
      issued += bytes
      // The transfer owns the slot while outstanding, even if every requesting view exits.
      const task = (async () => {
        const data = chunk.data.slice()
        const completion = write({ ...chunk, data })
        if (!completion || typeof completion.then !== 'function')
          return reject('Missing completion evidence.')
        await completion
        const actual = await farPageDigest(data)
        if (ticket.generation !== generation) return
        const done = pool.ready(ticket, actual)
        if (!done.ok) {
          if (parts.has(ref.slot)) part.state = 'reserved'
          return
        }
        part.chunk = { ...chunk, data: new Uint8Array(0) }
        part.state = 'ready'
        part.completed = sequence
      })().catch(() => {
        // The host cannot prove whether a rejected submission is still in flight.
        // Only confirmed loss may retire this slot.
        part.state = 'unknown'
      })
      track(task)
    }
    return issued
  }
  function refs(leases: readonly ResidencyLease[]) {
    return leases.flatMap((l) => read(l).parts)
  }
  function publish(leases: readonly ResidencyLease[], proof?: observation.Coverage) {
    const list = refs(leases)
    if (!list.length) return false
    if (
      proof &&
      (proof.children.length !== leases.length ||
        proof.material === false ||
        !observation.coverage(proof.parent, proof.children, proof.mips).ok)
    )
      return reject('The replacement does not cover the original parts.', 'farOwnership')
    for (const ref of list) {
      const part = parts.get(ref.slot)!
      if (part.state === 'unknown') return reject('Missing completion evidence.')
      if (part.state !== 'ready' || part.completed >= sequence) return false
    }
    if (!pool.publish(list).ok) return false
    for (const lease of leases) read(lease).published = true
    return true
  }
  function submit(leases: readonly ResidencyLease[]) {
    if (leases.some((lease) => !read(lease).published))
      return reject('Reader has not published this page.')
    const r = pool.submit(refs(leases))
    return r.ok ? r.value : reject('Submission needs a complete published group.')
  }
  function release(lease: ResidencyLease) {
    const state = readers.get(lease)
    if (!state) return
    readers.delete(lease)
    for (const ref of state.parts) pool.release(ref)
  }
  function slots(lease: ResidencyLease) {
    const state = read(lease)
    if (!state.published || state.parts.some((p) => parts.get(p.slot)?.state !== 'ready'))
      return reject('The page is not ready.')
    return state.parts.map((ref) => ref.slot)
  }
  function lose() {
    if (invalidated) return
    invalidated = true
    generation++
    sequence = -1
    direct = sent = 0
    pool.lose()
    jobs.clear()
  }
  return Object.freeze({
    begin,
    reserve,
    advance,
    publish,
    submit,
    release,
    lose,
    slots,
    reservationSize,
    accepts: (_target: Device): boolean => true,
    /** Completion of an already charged graph-owned inactive upload. */
    track,
    complete: pool.complete,
    charge: (bytes: number) => charge(bytes),
    remaining: () => uploadBytes - sent,
    flush: async () => {
      await Promise.all([...jobs])
    },
    stats: () => ({
      ...pool.stats(),
      sequence,
      uploadBytes,
      sent,
      direct,
      transferred,
      unknown: [...parts.values()].filter((part) => part.state === 'unknown').length,
    }),
  })
}
export type Residency = ReturnType<typeof createResidency>

/** Storage buffers on an existing engine device. WebGL 2 reads complete RGBA32UI texels.
 * The allocation limit includes padding at the end of the last texture row. */
export function createBufferResidency(
  target: Device,
  options: Pick<ResidencyOptions, 'device' | 'bytes' | 'uploadBytes' | 'chunkBytes'>,
) {
  const gl = target.language === 'glsl'
  const buffers = new Map<number, DeviceBuffer>()
  let lost = false
  const owner = makeOwner(
    {
      ...options,
      chunkBytes: Math.min(
        options.chunkBytes ?? options.uploadBytes,
        target.capabilities.limits.storageBytes,
      ),
      write({ slot, data }) {
        if (lost) return reject('The device has been lost.', 'deviceLost')
        let buffer = buffers.get(slot)
        if (!buffer) {
          buffer = target.createBuffer({
            label: 'representation.' + slot,
            bytes: data.length,
            words: 1,
            usage: ['storage'],
          })
          buffers.set(slot, buffer)
        }
        target.writeBuffer(buffer, 0, data)
        return target.idle()
      },
      reclaim(slot) {
        const buffer = buffers.get(slot)
        buffers.delete(slot)
        if (buffer && !lost) target.release(buffer)
      },
    },
    gl ? 16 : 4,
    (bytes) => retainedTableBytes(bytes, gl),
  )
  void target.lost.then(() => {
    lost = true
    owner.lose()
  })
  return Object.freeze({
    ...owner,
    accepts: (device: Device) => !lost && device === target,
    async reserve(page: ResidencyPage, grant: observation.Grant) {
      if (lost) return reject('The device has been lost.', 'deviceLost')
      return owner.reserve(page, grant)
    },
    buffers(lease: ResidencyLease) {
      return owner.slots(lease).map((slot) => buffers.get(slot)!)
    },
  })
}
