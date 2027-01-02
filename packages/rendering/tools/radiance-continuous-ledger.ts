/** Data-only replay of a captured Chromium pass. No browser is required. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { inspectSubmissions, type Submission, type RunKind } from './radiance-continuous-check'

export const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
type Ledger = {
  api: 'webgpu' | 'webgl2'
  trial: number
  seed: number
  simulationHz: number
  view: string
  kind: RunKind
  session: string
  build: string
  inputHash: string
  timeOrigin: number
  viewport: number[]
  canvasCss: number[]
  devicePixelRatio: number
  diagnostic: boolean
  browser: string
  rows: Submission[]
  trace: { events: unknown[]; lost: boolean } | null
}

export function summarizeLedger(ledger: string) {
  const { rows, trace, ...context } = JSON.parse(ledger) as Ledger
  if (
    !['webgpu', 'webgl2'].includes(context.api) ||
    ![1, 2, 3].includes(context.trial) ||
    !['motion', 'still', 'trace'].includes(context.kind) ||
    context.seed !== 703 ||
    context.simulationHz !== 60 ||
    context.view !== 'standalone' ||
    !context.session ||
    !Number.isFinite(context.timeOrigin) ||
    !/^[0-9a-f]{64}$/.test(context.build) ||
    context.inputHash !== sha(JSON.stringify(rows.map((row) => row.tick))) ||
    context.diagnostic !== (context.kind === 'trace') ||
    !!trace !== context.diagnostic ||
    context.devicePixelRatio !== 1 ||
    !isDeepStrictEqual(context.viewport, [1920, 1080]) ||
    !isDeepStrictEqual(context.canvasCss, [1920, 1080])
  )
    throw Error('Invalid capture context')
  return {
    ...context,
    ledgerHash: sha(ledger),
    traceEvents: trace?.events.length ?? null,
    traceLoss: trace?.lost ?? null,
    ...inspectSubmissions(context.kind, rows),
  }
}

type Summary = ReturnType<typeof summarizeLedger>
/** Group fresh passes without pooling frame times. Diagnostics cannot replace a missing trial. */
export function inspectCohort(summaries: readonly Summary[]) {
  const passes = summaries.filter((s) => !s.diagnostic)
  const sessions = new Set<string>(),
    origins = new Set<number>(),
    keys = new Set<string>()
  for (const s of passes) {
    const key = [s.api, s.kind, s.kind === 'still' ? 1 : s.trial].join('/')
    if (sessions.has(s.session) || origins.has(s.timeOrigin) || keys.has(key))
      throw Error('Duplicate trial, session or time origin')
    if (s.build !== passes[0].build || s.browser !== passes[0].browser)
      throw Error('Different browser or renderer builds')
    sessions.add(s.session)
    origins.add(s.timeOrigin)
    keys.add(key)
  }
  const expected = ['webgpu', 'webgl2'].flatMap((api) =>
    ['motion/1', 'motion/2', 'motion/3', 'still/1'].map((key) => api + '/' + key),
  )
  return {
    missing: expected.filter((key) => !keys.has(key)),
    diagnosticRuns: summaries.length - passes.length,
    runs: passes.map((s) => ({
      api: s.api,
      trial: s.trial,
      kind: s.kind,
      session: s.session,
      ledgerHash: s.ledgerHash,
      frames: s.frames,
      changes: s.changes,
      durationMs: s.raf.durationMs,
      rafHz: s.raf.fps,
      rafP95Ms: s.raf.intervalMs.p95,
      submitHz: s.submit.fps,
      cpuP95Ms: s.overall.cpuMs?.p95 ?? null,
      gpuP95Ms: s.overall.gpuMs?.p95 ?? null,
      gpuMissing: s.gpuMissing,
      estimatedBytesMax: s.overall.estimatedBytes?.max ?? null,
      uploadBytes: s.overall.uploadBytes,
      display: s.display.status,
    })),
  }
}
