/** Reopen the compact 04 measurements without the machine-local browser cache. */
import { isDeepStrictEqual } from 'node:util'
import { revisionFor } from './builds'
import { checkWindow, visibility } from './visibility'
import { depths, select } from './masks'
import { distances } from './read'
import { route, type Api, type Height, type Mode } from './route'
import type { Result } from './series'
import { cost, quality, type Cost } from './stats'
import { aggregate, review, reviewCapture } from './trials'

type Row = Omit<Cost, 'timing'> & {
  timing: Omit<NonNullable<Cost['timing']>, 'passes'> & { passes: number[][] }
}
type Run = Extract<Result['data'], { kind: 'cost' }>
type Compact = Omit<Result, 'data'> & {
  data: Omit<Run, 'measures' | 'summary'> & {
    measures: Row[]
    summary: Omit<Run['summary'], 'passTimes'>
  }
}
export type Archive = {
  api: Api
  height: Height
  mode: Mode
  version: string
  input: string
  qualified: boolean
  labels: string[]
  runs: Compact[]
  capture: Result
  summary: ReturnType<typeof aggregate> | null
}

export function unpack(labels: string[], entries: number[][]) {
  return entries.map((entry) => {
    const [id, a, b] = entry
    const label = labels[id]
    if (!Number.isSafeInteger(id) || !label) throw Error('Invalid pass label')
    if (entry.length === 1) return { label, begin: 0, end: 0, milliseconds: null }
    if (entry.length !== 3 || !Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || a > b)
      throw Error('Invalid archived interval')
    return { label, begin: a / 1e6, end: b / 1e6, milliseconds: (b - a) / 1e6 }
  })
}

function expand(labels: string[], { data, ...run }: Compact): Result {
  const measures = data.measures.map(({ timing, ...frame }) => ({
    ...frame,
    timing: { ...timing, passes: unpack(labels, timing.passes) },
  }))
  // Only the redundant, per-pass histograms were omitted when archiving.
  for (const row of measures) checkWindow(row)
  const summary = { ...data.summary, passTimes: cost(measures).passTimes }
  return { ...run, data: { ...data, measures, summary } }
}

export function verifyArchive(record: Archive, reference: Archive, masks = select(record.height)) {
  const { api, height, mode, version, input, capture, labels, runs, qualified, summary } = record
  if (
    reference.api !== api ||
    reference.height !== height ||
    reference.input !== input ||
    reference.mode !== 'native' ||
    reference.version !== 'baseline' ||
    reference.qualified !== qualified ||
    reference.capture.browser !== capture.browser ||
    !isDeepStrictEqual(reference.capture.gpu.adapter, capture.gpu.adapter)
  )
    throw Error('Wrong reference')
  const src = reviewCapture(reference, reference.capture)
  const data = reviewCapture(record, capture)
  // Resources owned by the closed road must be released before disposal of
  // the device. WebGPU can still hold device-scoped layouts and samplers.
  const released =
    api === 'webgpu'
      ? ['textures', 'buffers']
      : ['textures', 'buffers', 'programs', 'framebuffers', 'vertexArrays']
  for (const trial of [capture, ...runs]) {
    const stats: Readonly<Record<string, number>> = trial.data.resources
    if (released.some((name) => stats[name] !== 0))
      throw Error('Unreleased road resources at ' + trial.id)
  }
  if (!isDeepStrictEqual(quality(data.pixels, src.pixels, masks), data.metrics))
    throw Error('Luminance differs')
  let samples = 0,
    contacts = 0
  const { surfaces, detail, frame } = visibility()
  for (const row of data.pixels) {
    const points = depths(height, mode, row.seq)
    if (!isDeepStrictEqual(distances(row.values, points), row.depth))
      throw Error('Depth differs at ' + row.seq)
    frame(row.seq, points, row.values.layers)
    samples += points.length
    contacts += row.depth.contacts
  }
  if (!isDeepStrictEqual(detail, [route.still, route.moving, route.still]))
    throw Error('Missing displaced contact in the drive')
  const revision = revisionFor(version)
  if (
    (capture.build && capture.build.revision !== revision) ||
    runs.some((r) => r.build?.revision !== revision)
  )
    throw Error('Renderer revision differs')
  if (summary === null) {
    if (
      qualified ||
      api !== 'webgl2' ||
      height !== 720 ||
      version === 'baseline' ||
      runs.length ||
      labels.length
    )
      throw Error('Unexpected absence of costs')
  } else {
    const trials = runs.map((r) => expand(labels, r))
    const measured = review(record, capture, trials, qualified)
    if (!isDeepStrictEqual(measured, summary)) throw Error('Trial aggregate differs')
  }
  return { surfaces, detail, samples, contacts, pixels: data.pixels.length, valid: summary?.valid ?? 0 }
}
