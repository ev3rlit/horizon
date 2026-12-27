import { digest, snapshot } from 'everlight-engine/cinematic/data'
import { ok, fail, type Result } from 'everlight-engine/cinematic/data'

export type Pair = readonly [number, number]
export type TakeHeader = {
  id: string
  revision: number
  scene: readonly [string, number]
  scope: readonly [string, number]
  grant: string
  clock: { rate: Pair; origin: Pair }
  seed: number
  roles: readonly (readonly [string, string, number])[]
}
export type TakeChunk = {
  role: string
  ticks: Pair
  birth: number
  space: string
  originRevision: number
  encoding: string
  gaps: readonly Pair[]
  dependencies: Readonly<Record<string, string>>
  samples: readonly unknown[]
  events: readonly { tick: number; sequence: number; kind: string; payload: unknown }[]
}
export type SealedChunk = { value: TakeChunk; digest: string; bytes: number }
export type Take = TakeHeader & {
  schema: 'cinematic.take.1'
  chunks: readonly SealedChunk[]
  digest: string
}
export type TakeGrant = (
  header: TakeHeader,
  role: string,
  action: 'read' | 'record' | 'publish',
) => boolean
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
const pair = (a: Pair) => Array.isArray(a) && a.length === 2 && a.every(natural) && a[0] < a[1]

function validHeader(input: TakeHeader) {
  const name = (s: string) => typeof s === 'string' && s.trim().length > 0
  return Boolean(
    input &&
    name(input.id) &&
    name(input.grant) &&
    Array.isArray(input.scene) &&
    input.scene.length === 2 &&
    name(input.scene[0]) &&
    Array.isArray(input.scope) &&
    input.scope.length === 2 &&
    name(input.scope[0]) &&
    natural(input.scene[1]) &&
    natural(input.scope[1]) &&
    natural(input.revision) &&
    natural(input.seed) &&
    input.clock?.rate.length === 2 &&
    input.clock.rate.every((x) => natural(x) && x > 0) &&
    input.clock.origin.length === 2 &&
    Number.isSafeInteger(input.clock.origin[0]) &&
    natural(input.clock.origin[1]) &&
    input.clock.origin[1] > 0 &&
    Array.isArray(input.roles) &&
    input.roles.length &&
    input.roles.every(
      (r) => Array.isArray(r) && r.length === 3 && name(r[0]) && name(r[1]) && natural(r[2]),
    ) &&
    new Set(input.roles.map(([id]) => id)).size === input.roles.length,
  )
}
function validChunk(chunk: TakeChunk) {
  if (
    !pair(chunk.ticks) ||
    !natural(chunk.birth) ||
    !chunk.space ||
    !chunk.encoding ||
    !natural(chunk.originRevision)
  )
    return false
  const [start, end] = chunk.ticks
  let through = start,
    missing = 0
  for (const gap of chunk.gaps) {
    if (!pair(gap) || gap[0] < through || gap[1] > end) return false
    through = gap[1]
    missing += gap[1] - gap[0]
  }
  return (
    chunk.samples.length === end - start - missing &&
    chunk.dependencies &&
    Object.values(chunk.dependencies).every((x) => typeof x === 'string' && x.length > 0) &&
    chunk.events.every(
      ({ tick, sequence }, i) =>
        natural(tick) &&
        tick >= start &&
        tick < end &&
        natural(sequence) &&
        (!i || sequence > chunk.events[i - 1]!.sequence) &&
        !chunk.gaps.some(([a, b]) => tick >= a && tick < b),
    )
  )
}
export type Recorder = {
  append(input: TakeChunk): Result<SealedChunk>
  stop(): Result<Take>
  cancel(): void
}

/** Capture only authorized immutable chunks. No writer or game handle is stored in a take. */
export function record(input: TakeHeader, grant: TakeGrant): Result<Recorder> {
  try {
    const header = snapshot(input)
    if (!validHeader(header)) return fail('schema', ['take'])
    const permitted = (role: string) =>
      header.roles.some((r) => r[0] === role) && grant(header, role, 'record')
    if (!header.roles.every((r) => permitted(r[0]))) return fail('authority')
    const chunks: SealedChunk[] = []
    const last = new Map<string, number>()
    let closed = false
    return ok({
      append(input: TakeChunk): Result<SealedChunk> {
        if (closed) return fail('stale')
        try {
          const chunk = snapshot(input)
          if (!permitted(chunk.role)) return fail('authority')
          if (!validChunk(chunk)) return fail('schema', ['chunk'])
          const previous = last.get(chunk.role)
          if (previous !== undefined && previous !== chunk.ticks[0])
            return fail('range', ['chunk', 'ticks'], { through: previous })
          const sealed = snapshot({
            value: chunk,
            digest: digest(chunk),
            bytes: new TextEncoder().encode(JSON.stringify(chunk)).length,
          })
          chunks.push(sealed)
          last.set(chunk.role, chunk.ticks[1])
          return ok(sealed)
        } catch {
          return fail('schema', ['chunk'])
        }
      },
      cancel() {
        closed = true
        chunks.length = 0
      },
      stop(): Result<Take> {
        if (closed) return fail('stale')
        if (!header.roles.every(([id]) => permitted(id))) return fail('authority')
        if (last.size !== header.roles.length) return fail('missing', ['chunks'])
        closed = true
        const value = { ...header, schema: 'cinematic.take.1' as const, chunks }
        return ok(snapshot({ ...value, digest: digest(value) }))
      },
    })
  } catch {
    return fail('schema', ['take'])
  }
}

/** Revalidate both permission and all content hashes when crossing a file or session boundary. */
export function openTake(
  input: unknown,
  grant: TakeGrant,
  action: 'read' | 'publish' = 'read',
): Result<Take> {
  try {
    const take = snapshot(input) as Take
    const { digest: fingerprint, chunks, schema, ...header } = take
    if (schema !== 'cinematic.take.1') return fail('version', ['schema'])
    if (!validHeader(header)) return fail('corrupt', ['header'])
    if (header.roles.some(([role]) => !grant(header, role, action))) return fail('authority')
    const recorder = record(header, () => true)
    if (!recorder.ok) return fail('corrupt', ['header'])
    for (const [i, c] of chunks.entries()) {
      const item = recorder.value.append(c.value)
      if (!item.ok || digest(item.value) !== digest(c)) return fail('corrupt', ['chunks', i])
    }
    const sealed = recorder.value.stop()
    if (!sealed.ok || fingerprint !== sealed.value.digest) return fail('corrupt', ['digest'])
    return sealed
  } catch {
    return fail('corrupt', ['take'])
  }
}

/** Resolve an exact observation; a missing sample retains its rational timestamp. */
export function readTake(take: Take, role: string, tick: number, grant: TakeGrant): Result<unknown> {
  if (!take.roles.some((r) => r[0] === role)) return fail('binding', ['role', role])
  if (!grant(take, role, 'read')) return fail('authority')
  const c = take.chunks.find(
    ({ value: v }) => v.role === role && tick >= v.ticks[0] && tick < v.ticks[1],
  )?.value
  if (!c || !Number.isSafeInteger(tick)) return fail('range', ['tick'])
  let i = tick - c.ticks[0]
  for (const [a, b] of c.gaps) {
    if (tick < a) break
    if (tick < b)
      return fail('missing', ['tick'], {
        at: [tick * take.clock.rate[1], take.clock.rate[0]],
        origin: take.clock.origin,
      })
    i -= b - a
  }
  return ok(c.samples[i])
}

/** A continuous set prepared independently from recorded game ticks. */
export type Stage = TakeHeader & {
  schema: 'cinematic.stage.1'
  ticks: Pair
  tracks: readonly {
    role: string
    space: string
    originRevision: number
    dependencies: Readonly<Record<string, string>>
    samples: readonly unknown[]
  }[]
}
export type ProductionSource = {
  header: TakeHeader
  digest: string
  authorize(role: string, action: 'read' | 'publish'): boolean
  read(role: string, tick: number): Result<unknown>
}

/** Bind a sampled set or a verified recording to one read-only role interface. */
export function openSource(
  input: unknown,
  grant: TakeGrant,
  action: 'read' | 'publish' = 'read',
): Result<ProductionSource> {
  try {
    const file = snapshot(input) as Take | Stage
    if (file.schema === 'cinematic.take.1') {
      const r = openTake(file, grant, action)
      if (!r.ok) return r
      const { schema: _schema, chunks: _chunks, digest: fingerprint, ...rest } = r.value
      const header = snapshot(rest)
      return ok({
        header,
        digest: fingerprint,
        authorize: (role, verb) => header.roles.some((r) => r[0] === role) && grant(header, role, verb),
        read: (role, tick) => readTake(r.value, role, tick, grant),
      })
    }
    if (file.schema !== 'cinematic.stage.1') return fail('version', ['schema'])
    const { tracks, ticks, schema: _schema, ...rest } = file
    const header = snapshot(rest)
    if (
      !validHeader(header) ||
      !pair(ticks) ||
      !Array.isArray(tracks) ||
      tracks.length !== header.roles.length
    )
      return fail('schema', ['stage'])
    const byRole = new Map(tracks.map((t) => [t.role, t]))
    const authorize: ProductionSource['authorize'] = (role, verb) =>
      byRole.has(role) && grant(header, role, verb)
    for (const [role] of header.roles) {
      const t = byRole.get(role)
      if (
        !t ||
        !t.space ||
        !natural(t.originRevision) ||
        !t.dependencies ||
        !Object.values(t.dependencies).every((v) => typeof v === 'string' && v.length > 0) ||
        !Array.isArray(t.samples) ||
        t.samples.length !== ticks[1] - ticks[0]
      )
        return fail('binding', ['tracks', role])
      if (!authorize(role, action)) return fail('authority', ['tracks', role])
    }
    return ok({
      header,
      digest: digest(file),
      authorize,
      read(role, tick) {
        if (!authorize(role, 'read')) return fail('authority', ['role', role])
        if (!natural(tick) || tick < ticks[0] || tick >= ticks[1]) return fail('range', ['tick'])
        return ok(byRole.get(role)!.samples[tick - ticks[0]])
      },
    })
  } catch {
    return fail('schema', ['source'])
  }
}

type Transform = readonly number[]
function product(a: Transform, b: Transform) {
  return Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce((s, j) => s + a[(i % 4) + j * 4]! * b[Math.floor(i / 4) * 4 + j]!, 0),
  )
}
/** Map two calibrated device times and column-major rigid poses into the set. */
export function tracker(calibration: {
  sync: readonly [Pair, Pair]
  setFromTracker: Transform
  sensorFromLens: Transform
  generation: number
  revision: number
}) {
  let last = -Infinity
  let stopped = false
  return (
    time: number,
    pose: Transform,
    generation: number,
  ): Result<{ seconds: number; setFromLens: number[]; revision: number }> => {
    const { sync, setFromTracker, sensorFromLens, revision } = calibration
    if (stopped) return fail('stale')
    if (
      !sync ||
      !natural(revision) ||
      ![setFromTracker, pose, sensorFromLens].every((m) => m?.length === 16 && m.every(Number.isFinite))
    )
      return fail('missing', ['calibration'])
    const [[x, y], [xx, yy]] = sync
    if (![x, y, xx, yy, time].every(Number.isFinite) || xx <= x || yy <= y) return fail('clock')
    if (
      generation !== calibration.generation ||
      time <= last ||
      (Number.isFinite(last) && time - last > 0.0500000001)
    ) {
      stopped = true
      return fail('discontinuity', ['time'], { time })
    }
    last = time
    return ok({
      seconds: y + ((time - x) * (yy - y)) / (xx - x),
      setFromLens: product(product(setFromTracker, pose), sensorFromLens),
      revision,
    })
  }
}
