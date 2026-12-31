import type { Pixels } from '../device/types'
import type { HostContext } from '../host/types'
import type { Vec3 } from '../scene/types'
import type { receiverDevice } from './receiver-page'
import {
  receive,
  receiverIndexBytes,
  type ReceiverCell,
  type ReceiverHit,
  type ReceiverOptions,
} from './receivers'

type DeviceState = ReturnType<typeof receiverDevice>
type Mapping = NonNullable<ReturnType<DeviceState['page']>>
type Proof = NonNullable<ReturnType<Mapping['resolve']>>
type Packet = { eye: Vec3; size: readonly number[]; page: Mapping; proof: Proof; pose: string }
const popcount = (x: number) => {
  x -= (x >>> 1) & 0x55555555
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

/** Decode the original submission, rejecting corrupt masks rather than
 * silently increasing a candidate's share of the visible surface. */
export function decodeReceivers(
  pixels: Pixels,
  eye: Vec3,
  size: readonly number[],
  indices: ReadonlyMap<number, number>,
  resume?: (tile: number, first: number, count: number) => void,
) {
  const hits: ReceiverHit[] = []
  const words = pixels.data
  if (
    !(words instanceof Uint32Array) ||
    pixels.width !== 64 ||
    pixels.height !== 64 ||
    pixels.channels !== 4 ||
    words.length !== 16384
  )
    return hits
  const floats = new Float32Array(words.buffer, words.byteOffset, words.length)
  const cols = Math.ceil(size[0] / 16)
  const seen = new Map<number, Uint32Array>()
  for (let k = 0; k < words.length; k += 16) {
    const token = words[k + 11]
    if (!token) continue
    const instance = indices.get(token - 1)
    const tile = words[k + 14] & 0xffffff,
      area = (words[k + 15] >>> 8) & 511,
      first = words[k + 15] & 255
    if (
      instance === undefined ||
      tile >= cols * Math.ceil(size[1] / 16) ||
      area < 1 ||
      area > 256 ||
      !(words[k + (first >>> 5)] & (1 << (first & 31)))
    )
      continue
    let count = 0
    const used = seen.get(tile) ?? new Uint32Array(8)
    for (let j = 0; j < 8; j++) {
      const b = words[k + j]
      if (used[j] & b) {
        count = -1
        break
      }
      if (
        b &&
        (tile % cols === cols - 1 || Math.floor(tile / cols) === Math.floor((size[1] - 1) / 16))
      ) {
        let tail = b
        while (tail) {
          const local = 32 * j + 31 - Math.clz32(tail & -tail)
          if (
            (tile % cols) * 16 + (local % 16) >= size[0] ||
            Math.floor(tile / cols) * 16 + Math.floor(local / 16) >= size[1]
          ) {
            count = -1
            break
          }
          tail &= tail - 1
        }
        if (count < 0) break
      }
      count += popcount(b)
    }
    if (count !== area) continue
    const x = floats[k + 8],
      y = floats[k + 9],
      z = floats[k + 10]
    const normal: Vec3 = [
      ((words[k + 12] << 16) >> 16) / 32767,
      (words[k + 12] >> 16) / 32767,
      floats[k + 13],
    ]
    if (
      !Number.isFinite(x + y + z) ||
      !(Math.abs(Math.hypot(...normal) - 1) < 0.003) ||
      !(x * normal[0] + y * normal[1] + z * normal[2] < 0)
    )
      continue
    for (let j = 0; j < 8; j++) used[j] |= words[k + j]
    seen.set(tile, used)
    if (((k >>> 4) & 3) === 3) resume?.(tile, (words[k + 15] >>> 17) & 255, words[k + 14] >>> 24)
    hits.push({
      instance,
      tile,
      area,
      group: (k >>> 4) & 3,
      position: [x + eye[0], y + eye[1], z + eye[2]],
      normal,
      depth: Math.hypot(x, y, z),
    })
  }
  return hits
}

// A completed bank remains useful across a sweep but cannot permanently own
// the entire inventory. Protect unfinished work and leave a turn for the
// highest-ranked incoming address, even if the preceding batch filled it.
export function mergeDemand<T extends { key: string }>(
  before: readonly T[],
  next: readonly T[],
  retain: readonly string[],
  pending: readonly string[],
  limit: number,
) {
  const kept = new Map(before.filter((c) => pending.includes(c.key)).map((c) => [c.key, c]))
  const stable = before.filter((c) => retain.includes(c.key) && !kept.has(c.key))
  const incoming = next.some((c) => !kept.has(c.key) && !retain.includes(c.key))
  for (const c of stable) {
    if (kept.size >= limit - Number(incoming)) break
    kept.set(c.key, c)
  }
  for (const c of next) {
    if (kept.has(c.key) || !retain.includes(c.key) || !incoming) kept.set(c.key, c)
  }
  return [...kept.values()].slice(0, limit)
}

/** Spread each readback across the image. The first remainder stripes
 * have one extra tile, so only they have a last round. A partial packet
 * wraps to the next sweep without duplicating a tile inside the packet.
 * Pack the stripe-relative tile and the pixel cursor into 24 exact bits. */
export function receiverSweep(tiles: number, phase: number, cursors: ReadonlyMap<number, number>) {
  if (!Number.isSafeInteger(tiles) || tiles < 1 || tiles > 0x1000000)
    throw new RangeError('receiver tile count')
  if (!Number.isSafeInteger(phase) || phase < 0) throw new RangeError('receiver phase')
  const n = Math.min(tiles, 256)
  const start = ((phase % tiles) * n) % tiles
  const size = Math.floor(tiles / 256)
  const extra = tiles % 256
  const cursor = new Float32Array(256)
  const consumed: number[] = []
  for (let i = 0; i < n; i++) {
    const visit = (start + i) % tiles
    const stripe = visit % 256
    const first = stripe * size + Math.min(stripe, extra)
    const length = size + Number(stripe < extra)
    const offset = (Math.floor(visit / 256) + stripe) % length
    const tile = first + offset
    const resume = cursors.get(tile)
    if (resume !== undefined) {
      if (!Number.isInteger(resume) || resume < 0 || resume > 255)
        throw new RangeError('receiver pixel cursor')
      consumed.push(tile)
    }
    cursor[i] = offset * 256 + (resume ?? 0)
  }
  return { start, cursor, consumed }
}

export function receiverView() {
  const packets = new Map<number, Packet>()
  const cursors = new Map<number, number>()
  let consumed = -1
  let phase = 0
  let cells: ReceiverCell[] = []
  let page: Mapping | undefined
  let pose = ''
  let demandPose = ''
  let heldSize = 0
  let release: (() => void) | undefined
  let serial = 0
  let last = -1
  const stats = {
    observed: 0,
    candidates: 0,
    requests: 0,
    rejected: 0,
    expired: 0,
    deferredPixels: 0,
    selection: null as string | null,
    ready: false,
    sharedBytes: 0,
    peakBytes: 0,
  }
  function close() {
    release?.()
    release = undefined
    heldSize = 0
    packets.clear()
    cursors.clear()
    page = undefined
    cells = []
    last = consumed = -1
    phase = 0
  }
  function read(
    c: HostContext,
    device: DeviceState,
    options: ReceiverOptions,
    history: boolean,
    retain: readonly string[],
    pending: readonly string[],
  ) {
    const current = device.page(c)
    const proof = current?.resolve(c)
    if (current !== page) {
      close()
      page = current
      serial++
    }
    const nextPose = JSON.stringify([c.camera, c.renderSize])
    if (nextPose !== pose || !c.historyValid) cursors.clear()
    const keep = history && c.historyValid && last === c.frame - 1 && nextPose === pose
    // Requests belong to the committed world. Do not abandon a six-face
    // capture on every camera step between asynchronous readbacks.
    if (!c.historyValid || last !== c.frame - 1) {
      stats.expired += packets.size
      packets.clear()
      cells = []
      phase = 0
      demandPose = ''
    }
    for (const id of packets.keys())
      if (c.frame - id > 8) {
        packets.delete(id)
        stats.expired++
      }
    const [width, height] = c.renderSize
    // One token, one geometric normal, staging and CPU readbacks, chart
    // scratch, the two atlas banks and the actual source acceleration index.
    const bytes = width * height * 12 + 65536 * 4 + 2 ** 22 + receiverIndexBytes(c.world)
    if (heldSize !== bytes) {
      const claim = device.budget.claim({}, bytes)
      release?.()
      release = claim
      heldSize = claim ? bytes : 0
    }
    stats.ready = !!proof && !!release
    stats.sharedBytes = device.owner.stats().used
    stats.peakBytes = device.budget.stats().peakBytes
    stats.selection = proof?.selection ?? null
    const reply = c.readback('lighting.receiverData')
    if (reply && reply.frame > consumed) {
      const packet = packets.get(reply.frame)
      consumed = reply.frame
      if (
        !packet ||
        packet.page !== page ||
        !packet.proof.valid() ||
        !proof ||
        !release ||
        packet.size[0] !== width ||
        packet.size[1] !== height
      )
        stats.expired++
      else {
        stats.deferredPixels = 0
        const hits = decodeReceivers(
          reply.pixels,
          packet.eye,
          packet.size,
          packet.proof.indices,
          (tile, first, count) => {
            stats.deferredPixels += count
            if (count && first && packet.pose === nextPose) cursors.set(tile, first)
          },
        )
        stats.observed = hits.reduce((a, h) => a + h.area, 0)
        // Delayed readback is a world-space request only. The current shader
        // checks the actual slot, depth and oriented chart again at each pixel.
        const before = cells
        const stable = demandPose === nextPose
        const held = stable ? retain : []
        const next = receive(c.world, hits, {
          ...options,
          reserved: before.filter((cell) => pending.includes(cell.key) || held.includes(cell.key)),
          read: packet.proof.read,
          tick: packet.proof.read.at,
          generation: packet.proof.read.generation,
          previous: keep && reply.frame === c.frame - 1 && packet.pose === nextPose ? before : [],
        })
        stats.candidates = next.length
        if (!next.length && hits.length) stats.rejected++
        demandPose = nextPose
        cells = mergeDemand(before, next, held, pending, options.limit ?? 16)
      }
      for (const id of packets.keys()) if (id <= consumed) packets.delete(id)
    }
    if (!stats.ready) cells = []
    stats.requests = cells.length
    // A readback is a batch of requests, not a frame attachment. Rate-limit
    // it independently of the native receiver and the visible lighting pass.
    const collect = stats.ready && packets.size < 2 && (phase === 0 || c.frame % 8 === 0)
    const tiles = Math.ceil(width / 16) * Math.ceil(height / 16)
    const sweep = collect ? receiverSweep(tiles, phase, cursors) : undefined
    const sequence = serial
    c.afterSubmit(() => {
      if (sequence !== serial) return
      if (sweep && proof && current && release) {
        for (const tile of sweep.consumed) cursors.delete(tile)
        packets.set(c.frame, {
          eye: c.camera.position,
          size: c.renderSize,
          page: current,
          proof,
          pose: nextPose,
        })
        if (packets.size > 8) packets.delete(packets.keys().next().value!)
        phase++
      }
      pose = nextPose
      last = c.frame
    })
    return {
      cells,
      proof,
      page: current,
      phase: sweep?.start ?? 0,
      stats,
      collect,
      cursor: sweep?.cursor ?? new Float32Array(256),
    }
  }
  return { read, close, stats }
}
