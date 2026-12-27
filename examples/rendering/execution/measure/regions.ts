import assert from 'node:assert/strict'

type Size = { width: number; height: number }
type Config = Size & { views: number; hz: number; parts: number; probeSize?: number }

/** Return the single changed setting. Unrelated settings cannot be traded against each other. */
export function settingChange(a: Config, b: Config) {
  assert.equal(a.hz, 60)
  assert.equal(a.parts, 1)
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  assert.equal(a.views, b.views)
  const changed = (['hz', 'parts', 'probeSize'] as const).filter((k) => a[k] !== b[k])
  assert.equal(changed.length, 1, 'Expected one changed setting, got ' + changed.join(', '))
  return changed[0]
}

/** RGB histogram of a signed residual or its signed difference between frames. */
export function errors(width: number) {
  const bins = new Uint32Array(511)
  let sum = 0,
    n = 0
  const location = (frame: number, j: number, error: number) => ({
    frame,
    x: (j >> 2) % width,
    y: Math.floor((j >> 2) / width),
    channel: j % 4,
    error,
  })
  let first: ReturnType<typeof location> | null = null
  let peak: ReturnType<typeof location> | null = null
  return {
    push(value: number, frame: number, j: number) {
      const error = Math.abs(value)
      if (!Number.isInteger(error) || error > 510) throw Error('Invalid RGB residual')
      bins[error]++
      n++
      sum += error
      if (!peak || error > peak.error) peak = location(frame, j, error)
      if (error && !first) first = location(frame, j, error)
    },
    summary() {
      if (!n) return null
      let p99 = 0,
        total = bins[0]
      while (total < Math.ceil(n * 0.99)) total += bins[++p99]
      const above = (limit: number) => bins.subarray(limit + 1).reduce((a, b) => a + b, 0)
      return {
        n,
        mean: sum / n,
        p99,
        max: peak!.error,
        first,
        peak,
        changed: n - bins[0],
        aboveOne: above(1),
        aboveEight: above(8),
        above32: above(32),
      }
    },
  }
}

// The input points are pixel centres in the 320 x 180 reference, with top-left origin.
export function neighborhoods({ width, height }: Size) {
  return [
    [113, 148],
    [263, 140],
  ].map(([x, y]) => {
    const cx = Math.floor(((x + 0.5) * width) / 320)
    const cy = Math.floor(((y + 0.5) * height) / 180)
    assert.ok(cx > 0 && cy > 0 && cx + 1 < width && cy + 1 < height)
    const pixels = Array.from(
      { length: 9 },
      (_, i) => (cy - 1 + Math.floor(i / 3)) * width + cx - 1 + (i % 3),
    )
    return { id: x + ',' + y, center: [cx, cy], pixels }
  })
}

/** Two 4-connected pixel layers on each side of the visible reference silhouette.
 * The image border itself is not an object edge. */
export function boundary({ width, height }: Size, visible: ReadonlySet<number>) {
  function neighbors(p: number) {
    const out = []
    if (p % width) out.push(p - 1)
    if ((p % width) + 1 < width) out.push(p + 1)
    if (p >= width) out.push(p - width)
    if (p < width * (height - 1)) out.push(p + width)
    return out
  }
  const edge = new Set<number>()
  for (const p of visible)
    for (const q of neighbors(p))
      if (!visible.has(q)) {
        edge.add(p)
        edge.add(q)
      }
  const band = new Set(edge)
  for (const p of edge) for (const q of neighbors(p)) band.add(q)
  return [...band].sort((a, b) => a - b)
}

const roles = ['shore', 'rock', 'wheel'] as const
type Role = (typeof roles)[number]
type Target = {
  id: string
  /** First reaction in producer revision space, null until observed. */
  firstRevision: number | null
  /** [x, y, depth, visible] after projection and occlusion, in native pixels. */
  projection: Iterable<readonly [number, number, number, boolean]>
}
/** Sidecar at <capture.json>.regions.json. Null means absent from the reference
 * scene. A missing frame or field is never evidence of absence. */
export type RegionTape = Size & {
  key: { run: string; session: string; generation: number }
  frames: readonly {
    seq: number
    through: number
    targets: Record<Role, Target | null>
  }[]
}

function visible(size: Size, target: Target) {
  assert.ok(target.id.length > 0)
  assert.ok(
    target.firstRevision === null ||
      (Number.isSafeInteger(target.firstRevision) && target.firstRevision >= 0),
  )
  const projected = new Set<number>()
  const result = new Set<number>()
  for (const [x, y, depth, shown] of target.projection) {
    assert.ok(Number.isInteger(x) && x >= 0 && x < size.width)
    assert.ok(Number.isInteger(y) && y >= 0 && y < size.height)
    assert.ok(Number.isFinite(depth) && depth > 0 && typeof shown === 'boolean')
    const p = y * size.width + x
    assert.ok(!projected.has(p), 'Duplicate projected pixel')
    projected.add(p)
    if (shown) result.add(p)
  }
  return result
}

/** Compare each frame on the reference's masks, including locations the candidate lost. */
export function regions(size: Size, staticEnd: number, reference?: RegionTape, candidate?: RegionTape) {
  const fixed = neighborhoods(size)
  for (const tape of [reference, candidate])
    if (tape) {
      assert.equal(tape.width, size.width)
      assert.equal(tape.height, size.height)
    }
  const make = () => ({ all: errors(size.width), still: errors(size.width), motion: errors(size.width) })
  const samples = new Map([...fixed.map((p) => p.id), ...roles].map((id) => [id, make()] as const))
  const missing: { frame: number; role: Role; reason: string; pixels: number }[] = []
  const absent = new Set<Role>()
  const observed = new Set<Role>()
  const timeline: {
    seq: number
    id: string
    pixels: number
    absolute: ReturnType<ReturnType<typeof errors>['summary']>
    /** Row-major signed RGB differences in the 3x3 window. */
    rgb?: number[]
  }[] = []
  return {
    frame(seq: number, through: number, diff: Int16Array, previous?: Int16Array) {
      assert.equal(diff.length, size.width * size.height * 4)
      if (seq > staticEnd) assert.equal(previous?.length, diff.length)
      const collect = (id: string, pixels: readonly number[], retain = false) => {
        const group = samples.get(id)!
        const local = errors(size.width)
        for (const p of pixels)
          for (let j = p * 4; j < p * 4 + 3; j++) {
            group.all.push(diff[j], seq, j)
            local.push(diff[j], seq, j)
            if (seq <= staticEnd) group.still.push(diff[j], seq, j)
            else group.motion.push(diff[j] - previous![j], seq, j)
          }
        timeline.push({
          seq,
          id,
          pixels: pixels.length,
          absolute: local.summary(),
          ...(retain && { rgb: pixels.flatMap((p) => [diff[p * 4], diff[p * 4 + 1], diff[p * 4 + 2]]) }),
        })
      }
      for (const p of fixed) collect(p.id, p.pixels, true)
      const frame = (tape?: RegionTape) => {
        const row = tape?.frames[seq]
        if (row) {
          assert.equal(row.seq, seq)
          assert.equal(row.through, through)
        }
        return row?.targets
      }
      const a = frame(reference),
        b = frame(candidate)
      for (const role of roles) {
        const fail = (reason: string, pixels = 0) => missing.push({ frame: seq, role, reason, pixels })
        const source = a?.[role],
          result = b?.[role]
        // The archived physical/wide yard has no vehicle. Its RGB files alone
        // cannot establish which rocks or parts of the stream bank were visible.
        if (!reference && !candidate && role === 'wheel') {
          absent.add(role)
          continue
        }
        if (source === undefined) {
          fail('reference')
          continue
        }
        if (source === null && role !== 'rock') {
          absent.add(role)
          if (result !== null) fail('absence')
          continue
        }
        if (!source) {
          fail('reference')
          continue
        }
        const frozen = visible(size, source)
        observed.add(role)
        collect(role, boundary(size, frozen))
        if (!result || result.id !== source.id) {
          fail('target', frozen.size)
          continue
        }
        if (source.firstRevision !== result.firstRevision) fail('revision')
        const seen = visible(size, result)
        let lost = 0
        for (const p of frozen) if (!seen.has(p)) lost++
        if (lost) fail('visibility', lost)
      }
    },
    summary() {
      for (const role of absent) assert.ok(!observed.has(role), 'Only absent scene targets can be null')
      const empty = [...observed].filter((role) => !samples.get(role)!.all.summary())
      return {
        fixed: fixed.map(({ id, center }) => ({ id, center })),
        absent: [...absent],
        missing: [...missing, ...empty.map((role) => ({ frame: 0, role, reason: 'empty', pixels: 0 }))],
        groups: Object.fromEntries(
          [...samples].map(([id, stats]) => [
            id,
            {
              all: stats.all.summary(),
              still: stats.still.summary(),
              motion: stats.motion.summary(),
            },
          ]),
        ),
        timeline,
      }
    },
  }
}
