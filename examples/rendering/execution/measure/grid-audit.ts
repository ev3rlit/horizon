import { quantile, gpuDecision } from '../../../motion/performance'
import type { GridFrame } from './grid-scene'
import type { Config } from './grid-input'
import { deformationBytes, type Counters } from './grid-upload'
export type Api = 'webgpu' | 'webgl2'
export const apis: Api[] = ['webgpu', 'webgl2']
export const cells = [
  { joints: 2, views: 1 },
  { joints: 64, views: 1 },
  { joints: 2, views: 2 },
  { joints: 64, views: 2 },
] as const
export const rounds = [1, 2, 3]
export const stages = ['cpu', 'vertex', 'indexed'] as const
export type Stage = (typeof stages)[number]
export type Job = { api: Api; stage: Stage; round: number; config: Config; name: string }
export function jobs(api: Api, stage: Stage): Job[] {
  return rounds.flatMap((round) =>
    cells.map((cell) => ({
      api,
      stage,
      round,
      config: { ...cell, path: stage },
      name: [api, stage, round, cell.joints, cell.views].join('-'),
    })),
  )
}
const add = (dst: Counters, src: Counters) => {
  for (const [k, v] of Object.entries(src)) {
    if (!Number.isSafeInteger(v) || v < 0) throw Error('invalid bytes')
    dst[k] = (dst[k] ?? 0) + v
  }
}
function bump(dst: Counters, key: string) {
  dst[key] = (dst[key] ?? 0) + 1
}
const p95 = (s: number[]) => quantile(s, 240, 228)
export function auditFrame(job: Job, row: GridFrame, tick: number) {
  const {
    config: { views, path },
  } = job
  const { ms, prepare, submission, completionMs, contact, accepted, upload, timing } = row
  if (row.retained.groups !== 0)
    throw Error('pending retention ' + [job.name, tick, row.retained.groups])
  if (
    row.tick !== tick ||
    !(
      ms > 0 &&
      prepare >= 0 &&
      submission >= 0 &&
      Math.abs(ms - prepare - submission) < 1e-5 &&
      completionMs >= ms &&
      completionMs <= 15000
    ) ||
    !(contact >= 0 && contact <= 0.001) ||
    !Number.isSafeInteger(upload.bytes) ||
    upload.bytes <= 0 ||
    upload.bytes !== deformationBytes(upload.native) ||
    row.views.length !== views ||
    row.retained.views !== views ||
    !row.retained.historyBytes ||
    accepted.length !== views ||
    timing.individual.length !== accepted.length ||
    Object.values(timing.anomalies).some(Boolean)
  )
    throw Error('missing frame ' + [job.name, tick])
  for (const [i, view] of row.views.entries()) {
    const q = view.quality
    const sample = timing.individual[i]
    if (
      !q ||
      view.id !== 'eye' + i ||
      q.id !== view.id ||
      view.route !== path ||
      (path === 'indexed' && view.layoutBytes !== 321584) ||
      view.shadow !== 1 ||
      view.history !== Number(tick > 0) ||
      !(
        q.error >= 0 &&
        q.error <= 1e-4 &&
        q.history >= 0 &&
        q.history <= 1e-4 &&
        q.badSigns === 0 &&
        q.uv >= 0 &&
        q.uv <= 1e-5 &&
        q.reactive >= 0 &&
        q.reactive <= 1 / 255
      ) ||
      ![q.body, q.shadow].every(
        (m) => m.covered > 0 && m.interior > 0 && m.miss === 0 && m.stale === 0,
      ) ||
      sample.view !== view.id ||
      sample.seq !== tick ||
      sample.order !== i ||
      accepted[i].view !== view.id ||
      accepted[i].submission !== sample.submission ||
      sample.missing === 'identity' ||
      sample.missing === 'lost' ||
      (sample.gpu === null) !== !!sample.missing
    )
      throw Error('quality/identity ' + [job.name, tick, i])
  }
  for (const label of [
    'scene.vertices',
    'scene.indices',
    'scene.deformations',
    'scene.vertexOperands',
  ]) {
    const source = upload.source[label] ?? 0
    const physical = upload.native[label] ?? 0
    const dual = job.api === 'webgl2' && (label === 'scene.vertices' || label === 'scene.indices')
    const required = source * (dual ? 2 : 1)
    const padded = dual ? source + Math.ceil(source / 16) * 16 : required
    if ((physical !== required && physical !== padded) || (label === 'scene.deformations' && !source))
      throw Error('native writes ' + [job.name, label, source, physical])
  }
}
export function audit(job: Job, records: GridFrame[]) {
  if (records.length !== 241) throw Error('incomplete ' + job.name)
  const source: Counters = {},
    native: Counters = {},
    queries: Counters = {},
    group: Counters = {}
  const frames = records.slice(1)
  let bytes = 0,
    error = 0,
    history = 0,
    contact = 0,
    uv = 0,
    rejectedAtQuery = 0,
    rejectedAtCompletion = 0,
    lateBeyondCompletion = 0
  let lastId = -1
  for (const [tick, row] of records.entries()) {
    auditFrame(job, row, tick)
    for (const a of row.accepted) {
      if (a.submission <= lastId) throw Error('submission order')
      lastId = a.submission
    }
    if (!tick) continue
    add(source, row.upload.source)
    add(native, row.upload.native)
    bytes += row.upload.bytes
    for (const view of row.views) {
      const q = view.quality!
      error = Math.max(error, q.error)
      history = Math.max(history, q.history)
      uv = Math.max(uv, q.uv)
    }
    contact = Math.max(contact, row.contact)
    bump(group, row.timing.missing ?? 'valid')
    for (const t of row.timing.individual) {
      bump(queries, t.missing ?? 'valid')
      if (t.elapsed) {
        if (t.elapsed.rejectedAt === 'query') rejectedAtQuery++
        if (t.elapsed.rejectedAt === 'completion') rejectedAtCompletion++
        if (t.elapsed.nanoseconds / 1e6 > t.elapsed.completionMs + 0.35) lateBeyondCompletion++
      }
    }
  }
  return {
    ...job,
    ms: p95(frames.map((r) => r.ms)),
    prepare: p95(frames.map((r) => r.prepare)),
    submission: p95(frames.map((r) => r.submission)),
    completion: p95(frames.map((r) => r.completionMs)),
    bytes,
    source,
    native,
    initialization: records[0].upload,
    retained: Math.max(...frames.map((r) => r.retained.bytes)),
    historyBytes: Math.max(...frames.map((r) => r.retained.historyBytes)),
    error,
    history,
    contact,
    uv,
    group,
    queries,
    rejectedAtQuery,
    rejectedAtCompletion,
    lateBeyondCompletion,
  }
}
export type Result = ReturnType<typeof audit>
export function decide(api: Api, stage: Exclude<Stage, 'cpu'>, all: Result[]) {
  const find = (path: Stage) =>
    jobs(api, path)
      .map((job) => {
        const result = all.find((r) => r.name === job.name)
        if (!result) throw Error('incomplete ' + job.name)
        return result
      })
      .filter((r) => r.config.views === 2 && r.config.joints === 64)
  return gpuDecision(find('cpu'), find(stage))
}
