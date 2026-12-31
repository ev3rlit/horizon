/** Fixed native observations shared by the standalone host, editor, and reference renderer. @module */
import type { FixedFrame } from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import * as native from './native'
import * as scan from './offline'
import * as policy from './trace-policy'
import { travel } from './hybrid-travel'

export const segments = ['cold', 'revisit', 'edit', 'undo'] as const
export type Segment = (typeof segments)[number]
export const frameCount = 720
export const hz = 60
export const seeds = [1306, 1879] as const
const tower = { shot: 0, detail: false, field: 'gain', values: [1, 1, 0, 1] } as const
const basin = { shot: 1, detail: false, field: 'sunSide', values: [1, 1, -1, 1] } as const
export const views = [
  { ...tower, id: 'tower-fhd', size: tracing.nativeSize(1080, 1920) },
  { ...basin, id: 'basin-fhd', size: tracing.nativeSize(1920, 1080) },
  { ...tower, id: 'tower', size: native.scanSizes[0] },
  { ...basin, id: 'basin', size: native.scanSizes[1] },
  {
    shot: 1,
    detail: true,
    field: 'seam',
    values: [6500, 6500, 0, 6500],
    id: 'detail',
    size: native.scanSizes[2],
  },
] as const
export type Observation = (typeof views)[number]

/** Select a native grid with its original aspect ratio and one reversible light edit. */
export function view(id: string | null): Observation {
  const selected = views.find((v) => v.id === id)
  if (!selected) throw new RangeError('Unknown lighting observation ' + id)
  return selected
}

/** Only an omitted index selects the 7.68 second still. Motion always uses the 60 Hz clock. */
export function playback(v: Observation) {
  // One player per distinct authored setting, at most two frozen cuts in this fixture.
  // Create each on the first user request; cold open never evaluates a future edit.
  const players = new Map<number, ReturnType<typeof scan.scanPlayback>>()
  const stills = new Map<number, FixedFrame>()
  return (segment: Segment, i?: number) => {
    const slot = segments.indexOf(segment)
    if (slot === -1) throw new RangeError('Unknown segment')
    if (i !== undefined && (!Number.isInteger(i) || i < 0 || i >= frameCount))
      throw new RangeError('Frame index')
    const clock =
      i === undefined ? { time: 7.68, travel: 0 } : { frame: i, time: i / hz, travel: travel[i] }
    const value = v.values[slot]
    const previous = i === undefined && stills.get(value)
    if (previous) return previous
    let play = players.get(value)
    if (!play) {
      play = scan.scanPlayback()
      players.set(value, play)
    }
    const frame = play(v.shot, { size: v.size, detail: v.detail, [v.field]: value, ...clock })
    if (i === undefined) stills.set(value, frame)
    return frame
  }
}

/** Both reference seeds observe precisely the same frozen camera, geometry, materials and light. */
export function reference(v: Observation, segment: Segment = 'cold', index?: number) {
  const frame = playback(v)(segment, index)
  return seeds.map((seed) => ({ seed, frame, spp: 256, document: policy.scanTracePolicy(256, seed) }))
}

type Size = readonly [number, number]
type Grids = Readonly<
  Record<'visibility' | 'depth' | 'surface' | 'lighting' | 'composite' | 'present', Size>
>
type Submitted = { grids: Grids; done: Promise<unknown>; stats?: unknown; receipt?: Receipt }
type Receipt = Readonly<{ epoch: number; submission: number }>
export type Measurement = {
  canvas: Pick<HTMLCanvasElement, 'width' | 'height'>
  api: 'webgpu' | 'webgl2'
  draw: (frame: FixedFrame, segment: Segment, index: number) => Submitted | Promise<Submitted>
  startedAtMs?: number
  readyAtMs?: number
  signal?: AbortSignal
}
type Sample = {
  segment: Segment
  id: number
  time: number
  sourceKey: string
  viewKey: string
  input: number
  ready: number
  submit: number
  done: number | null
  completion?: Receipt
  pending: number
  grids: Grids
  stats?: unknown
}
type Evidence = {
  observation: string
  api: Measurement['api']
  size: Size
  frames: number
  start: number
  unit: 'ms'
  status: 'running' | 'done' | 'failed'
  rows: Sample[]
  error?: string
}
declare global {
  interface Window {
    __lightingRun?: Evidence
  }
}

/** Connect the optional on-page measurement recorder to the same renderer as the controls. */
export function runObservation(host: Measurement) {
  const params = new URLSearchParams(location.search)
  const v = view(params.get('observation'))
  const frames = Number(params.get('frames') ?? frameCount)
  return record(v, frames, host, (report) => {
    window.__lightingRun = report
  })
}

/** Drive native observations with at most two pending completions and no readbacks or prewarming. */
export async function record(
  v: Observation,
  frames: number,
  { canvas, api, draw, startedAtMs, readyAtMs, signal }: Measurement,
  publish?: (report: Evidence) => void,
) {
  if (!Number.isInteger(frames) || frames <= 0 || frames > frameCount)
    throw new RangeError('Frame count')
  const now = () => performance.now()
  const report: Evidence = {
    observation: v.id,
    api,
    size: v.size,
    frames,
    start: startedAtMs ?? now(),
    unit: 'ms',
    status: 'running',
    rows: [],
  }
  publish?.(report)
  const play = playback(v)
  const pending: Promise<void>[] = []
  let inFlight = 0
  let failure: unknown
  try {
    for (const segment of segments) {
      for (let i = 0; i < frames; i++) {
        signal?.throwIfAborted()
        if (pending.length === 2) await pending.shift()
        signal?.throwIfAborted()
        if (failure) throw failure
        const input = now()
        const frame = play(segment, i)
        const ready = report.rows.length === 0 && readyAtMs !== undefined ? readyAtMs : now()
        const sent = await draw(frame, segment, i)
        const submit = now()
        const row: Sample = {
          segment,
          id: i,
          time: frame.time,
          sourceKey: frame.sourceKey,
          viewKey: frame.viewKey,
          input,
          ready,
          submit,
          done: null,
          pending: ++inFlight,
          grids: sent.grids,
          stats: sent.stats,
        }
        report.rows.push(row)
        pending.push(
          sent.done.then(
            () => {
              if (sent.receipt) row.completion = sent.receipt
              row.done = now()
              inFlight--
            },
            (error) => {
              failure = error ?? new Error('Device completion failed')
            },
          ),
        )
        tracing.verifyGrid(v.size, canvas.width, canvas.height, 'canvas')
      }
      await Promise.all(pending)
      signal?.throwIfAborted()
      pending.length = 0
      if (failure) throw failure
    }
    report.status = 'done'
    return report
  } catch (error) {
    report.error = String(error)
    report.status = 'failed'
    throw error
  }
}
