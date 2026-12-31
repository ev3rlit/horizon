import { digest, ok, fail, type Result } from 'everlight-engine/cinematic/data'
import type { Stamp } from './edit.js'

const fields = ['source', 'edit', 'plan', 'assets', 'renderer'] as const
/** Content identities supplied by the host for one immutable frame producer. */
export type OutputInputs = Readonly<Record<(typeof fields)[number], string>>

/** Fingerprint the published source, timeline, plan, dependencies and renderer build. Use null for an unedited source. */
export function outputInputs(declarations: Readonly<Record<keyof OutputInputs, unknown>>): OutputInputs {
  return Object.freeze({
    source: digest(declarations.source),
    edit: digest(declarations.edit),
    plan: digest(declarations.plan),
    assets: digest(declarations.assets),
    renderer: digest(declarations.renderer),
  })
}

/** Check every required content identity before opening output paths or reusing a receipt. */
export function validInputs(inputs: OutputInputs | undefined): inputs is OutputInputs {
  return (
    !!inputs &&
    Object.keys(inputs).length === fields.length &&
    fields.every((key) => typeof inputs[key] === 'string' && /^[0-9a-f]{64}$/.test(inputs[key]))
  )
}

/** A subexposure is a read-only point in timeline seconds. */
export type Exposure = { time: number; weight: number }
export interface OutputJob {
  schema: 'cinematic.job.1'
  destination: string
  scene: string
  source: string
  view: string
  api: string
  revision: string
  /** Optional expected timeline. A CLI delivery always fills this from the selected journal. */
  edit?: Stamp & { track: string }
  /** Optional expectation on submission. Required in a closed publication. */
  inputs?: OutputInputs
  frameRange: readonly [number, number]
  width: number
  height: number
  samples: 1 | 4
  cuts: readonly number[]
  auxiliary?: boolean
  mux?: boolean
  metadata?: Readonly<Record<string, unknown>>
}

export type OutputFrame = {
  rgb: Uint8Array
  pcm: Int16Array
  linear?: Float32Array
  depth?: Float32Array
  ids?: Uint32Array
}
type Awaitable<T> = T | Promise<T>
export type OutputPorts = {
  /** Identity of the actual bound producer, independent of any expected job identity. */
  readonly inputs: OutputInputs
  authorize(): boolean
  frame(frame: number, exposure: readonly Exposure[]): Awaitable<OutputFrame>
  warmup?(checkpoint: number, first: number): Awaitable<void>
  signal?: AbortSignal
}

/** Center a 180 degree shutter at 24 fps, trimming only hard cuts. */
export function shutter(frame: number, samples: 1 | 4, cuts: readonly number[]): Exposure[] {
  const offsets = samples === 1 ? [0] : frame === 0 || cuts.includes(frame) ? [1, 3] : [-3, -1, 1, 3]
  return offsets.map((t) => ({ time: (frame * 16 + t) / 384, weight: 1 / offsets.length }))
}

/** Return the last closed 24-frame checkpoint before the first exposure. */
export function warmupStart(frame: number, job: Pick<OutputJob, 'samples' | 'cuts'>): number {
  return 24 * Math.floor(shutter(frame, job.samples, job.cuts)[0]!.time)
}

/** Keep each output frame's lens offset constant through its entire exposure. */
export function lensDelta(
  frame: number,
  [start, end]: readonly [number, number],
  degrees: number,
): number {
  return start <= frame && frame < end
    ? degrees * Math.sin((Math.PI * (frame - start)) / (end - start)) ** 2
    : 0
}

/** Check the declared 24 fps SDR stereo profile before opening a device or any files. */
export function checkJob(job: OutputJob): Result<OutputJob> {
  if (!job || job.schema !== 'cinematic.job.1') return fail('version', ['schema'])
  const extra = Object.keys(job).find(
    (k) =>
      ![
        'schema',
        'scene',
        'source',
        'view',
        'api',
        'revision',
        'edit',
        'inputs',
        'destination',
        'frameRange',
        'width',
        'height',
        'samples',
        'cuts',
        'auxiliary',
        'mux',
        'metadata',
      ].includes(k),
  )
  if (extra) return fail('unsupported', [extra])
  if (job.inputs !== undefined && !validInputs(job.inputs)) return fail('schema', ['inputs'])
  if (
    job.edit !== undefined &&
    (!job.edit ||
      !Number.isSafeInteger(job.edit.revision) ||
      job.edit.revision < 0 ||
      ![job.edit.track, job.edit.document].every((key) => typeof key === 'string' && key.trim()) ||
      typeof job.edit.digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(job.edit.digest))
  )
    return fail('schema', ['edit'])
  for (const field of ['scene', 'source', 'view', 'api', 'destination', 'revision'] as const)
    if (typeof job[field] !== 'string' || !job[field].trim()) return fail('missing', [field])
  const { frameRange: r, width, height, samples, cuts } = job
  if (
    !Array.isArray(r) ||
    r.length !== 2 ||
    !r.every(Number.isSafeInteger) ||
    r[0] < 0 ||
    r[0] >= r[1] ||
    r[1] > 1e7
  )
    return fail('range', ['frameRange'])
  if (
    ![width, height].every((x) => Number.isSafeInteger(x) && x > 0 && x <= 16384) ||
    width * height > 2 ** 25
  )
    return fail('range', ['width', 'height'])
  if (
    ![1, 4].includes(samples) ||
    !Array.isArray(cuts) ||
    cuts.some((x) => !Number.isSafeInteger(x) || x < 0)
  )
    return fail('unsupported', ['shutter'])
  if (
    (job.auxiliary !== undefined && typeof job.auxiliary !== 'boolean') ||
    (job.mux !== undefined && typeof job.mux !== 'boolean')
  )
    return fail('unsupported', ['channels'])
  return ok(job)
}

/** Render one frame by averaging linear light. Audio and auxiliary IDs use only the center time. */
export async function render(
  job: OutputJob,
  frame: number,
  ports: {
    authorize(): boolean
    /** One linear path average per shutter time. Path count is owned by the producer. */
    sample(time: number, shutterIndex: number): Awaitable<Float32Array | Float64Array>
    /** Optional display transform after the weighted shutter sum, in place of default sRGB. */
    display?(linear: Float64Array): Awaitable<Uint8Array>
    center?(time: number): Awaitable<{ depth: Float32Array; ids: Uint32Array }>
    audio(start: number, end: number): Awaitable<Int16Array>
    signal?: AbortSignal
  },
): Promise<Result<OutputFrame>> {
  try {
    const checked = checkJob(job)
    if (!checked.ok) return checked
    if (!Number.isInteger(frame) || frame < job.frameRange[0] || frame >= job.frameRange[1])
      return fail('range', ['frame', frame])
    const count = job.width * job.height
    // Preserve the original Float32 rounding for existing producers and receipts.
    const sum = ports.display ? new Float64Array(count * 3) : new Float32Array(count * 3)
    const denied = () =>
      ports.signal?.aborted ? 'cancelled' : !ports.authorize() ? 'authority' : undefined
    for (const [index, { time, weight }] of shutter(frame, job.samples, job.cuts).entries()) {
      const issue = denied()
      if (issue) return fail(issue, ['frame', frame])
      const data = await ports.sample(time, index)
      if (!(data instanceof Float32Array || data instanceof Float64Array) || data.length !== sum.length)
        return fail('missing', ['frame', frame, 'linear'])
      for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + data[i]! * weight
    }
    const linear = sum instanceof Float32Array ? sum : new Float32Array(sum)
    let rgb: Uint8Array
    const beforeDisplay = denied()
    if (beforeDisplay) return fail(beforeDisplay)
    const bad = linear.findIndex((x) => !Number.isFinite(x))
    if (bad >= 0) return fail('corrupt', ['frame', frame, 'linear', bad])
    if (ports.display) {
      rgb = await ports.display(new Float64Array(sum))
      if (!(rgb instanceof Uint8Array) || rgb.length !== linear.length)
        return fail('missing', ['frame', frame, 'display'])
    } else {
      rgb = new Uint8Array(linear.length)
      for (let i = 0; i < linear.length; i++) {
        const value = linear[i]!
        const x = Math.max(0, Math.min(1, value))
        rgb[i] = Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
      }
    }
    const before = denied()
    if (before) return fail(before)
    const aux = job.auxiliary ? await ports.center?.(frame / 24) : undefined
    if (
      job.auxiliary &&
      (!(aux?.depth instanceof Float32Array) ||
        aux.depth.length !== count ||
        !(aux.ids instanceof Uint32Array) ||
        aux.ids.length !== count)
    )
      return fail('missing', ['frame', frame, 'auxiliary'])
    if (aux?.depth.some((x) => !Number.isFinite(x) || x < 0))
      return fail('corrupt', ['frame', frame, 'depth'])
    const beforeAudio = denied()
    if (beforeAudio) return fail(beforeAudio)
    const pcm = await ports.audio(frame * 2000, frame * 2000 + 2000)
    if (!(pcm instanceof Int16Array) || pcm.length !== 4000)
      return fail('missing', ['frame', frame, 'pcm'])
    const after = denied()
    if (after) return fail(after)
    return ok(aux ? { rgb, pcm, linear, ...aux } : { rgb, pcm })
  } catch (error) {
    const issue =
      error instanceof Error && /^cine\.[a-z.]+$/.test(error.message) ? error.message : 'output'
    return fail(ports.signal?.aborted ? 'cancelled' : issue, ['frame', frame])
  }
}
