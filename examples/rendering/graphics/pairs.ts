import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { load } from './freeze'
import { session } from './session'
import { ready } from './gates'
import { diagnostic } from './profile'
import { file, readCapture } from './series'
import { revisionFor } from './builds'
import { heights, modes, type Api, type Height, type Mode } from './route'
import { distribution } from './stats'
import { limits } from './guard'
import type { Frame } from './page'

type Sample = { seq: number; idleMs: number; requestMs: number; valid: boolean }
export function summary(samples: Sample[]) {
  if (
    samples.length !== 120 ||
    samples.some((v, i) => v.seq !== 120 + i || v.idleMs <= 0 || v.requestMs < v.idleMs)
  )
    throw Error('Incomplete moving control')
  return {
    idle: distribution(samples.map((v) => v.idleMs)),
    request: distribution(samples.map((v) => v.requestMs)),
    valid: samples.filter((v) => v.valid).length,
  }
}
export function paired(
  a: ReturnType<typeof summary>,
  b: ReturnType<typeof summary>,
  qualified: boolean,
) {
  const idle50 = b.idle.p50 / a.idle.p50,
    idle95 = b.idle.p95 / a.idle.p95
  return {
    idle50,
    idle95,
    pass: qualified && a.valid >= 114 && b.valid >= 114 && idle50 <= 0.95 && idle95 <= 1.1,
  }
}

type History = Pick<Frame, 'seq' | 'cycles' | 'light' | 'cascades'> & Partial<Pick<Frame, 'shadowReads'>>

/** Preserve the original clock and shadow observation for subsequent offline audits.
 * Older control files contain only the summary fields and remain readable as such. */
export function controlEvidence(frame: History & Pick<Frame, 'timing'>, expected: History) {
  const { seq, cycles, light, cascades, timing } = frame
  if (!timing) throw Error('Missing control timing')
  if (
    expected.seq !== seq ||
    expected.cascades !== cascades ||
    JSON.stringify([expected.cycles, expected.light]) !== JSON.stringify([cycles, light])
  )
    throw Error('Changed control history')
  if (expected.shadowReads && JSON.stringify(expected.shadowReads) !== JSON.stringify(frame.shadowReads))
    throw Error('Changed reader history')
  return {
    timing,
    cycles,
    light,
    cascades,
    ...(frame.shadowReads && { shadowReads: frame.shadowReads }),
  }
}

type ControlRow = Sample &
  Pick<NonNullable<Frame['timing']>, 'missing' | 'submissions'> & {
    evidence?: ReturnType<typeof controlEvidence>
  }

type Configuration = { api: Api; height: Height; mode: Mode; version: string; input: string }
async function control(config: Configuration, name: string, treatment: string) {
  const { api, height, mode, version, input } = config
  const path = file(api, height, mode, name, treatment)
  const expected = readCapture(api, height, mode, input, version)
  async function run() {
    return session({ api, height, version, input, path }, async (call, record) => {
      const setup = await call('start', { height, mode, capture: false }, limits.scene)
      record(setup)
      // Only the moving leg is timed here. Never pool these controls with the five trials.
      const rows: ControlRow[] = []
      for (let seq = 0; seq < 240; seq++) {
        const frame = await call('frame', { height, mode, seq, capture: false })
        if (frame.seq !== seq || frame.shot || !frame.timing) throw Error('Invalid control frame')
        const { timing: t, idleMs, requestMs } = frame
        const row = {
          seq,
          idleMs,
          requestMs,
          valid: t.gpu !== null,
          missing: t.missing,
          submissions: t.submissions,
        }
        record(row)
        if (seq < 120) continue
        const before = expected.data.pixels[seq - 60]
        // Keep the in-flight progress log small. Serialize full evidence only after the leg ends.
        rows.push({ ...row, evidence: controlEvidence(frame, before) })
      }
      await call('end')
      return { name, mode, rows, summary: summary(rows), capture: expected.id, hash: setup.hash }
    })
  }
  const visit: Awaited<ReturnType<typeof run>> = existsSync(path)
    ? JSON.parse(readFileSync(path, 'utf8'))
    : await run()
  if (
    visit.api !== api ||
    visit.height !== height ||
    visit.input !== input ||
    visit.data.mode !== mode ||
    visit.data.capture !== expected.id ||
    visit.data.hash !== expected.data.start.hash ||
    (expected.build?.script && visit.build.script !== expected.build.script) ||
    visit.data.name !== name ||
    visit.browser !== expected.browser ||
    JSON.stringify(visit.gpu.adapter) !== JSON.stringify(expected.gpu.adapter) ||
    visit.build.revision !== revisionFor(version) ||
    visit.build.version !== version ||
    JSON.stringify(summary(visit.data.rows)) !== JSON.stringify(visit.data.summary)
  )
    throw Error('Bad control')
  return visit
}

export async function pairs(api: Api, where: string, only: string, version: string) {
  const height = heights.find((v) => String(v) === where),
    mode = modes.find((v) => v === only)
  if (!height || height < 720 || !mode || version === 'baseline')
    throw Error('Select one 720p or 1080p candidate')
  revisionFor(version)
  const { input } = load(height)
  const qualified = ready(api, input)
  if (diagnostic && height > 720) throw Error('No high-resolution diagnostics')
  const a = readCapture(api, height, mode, input)
  const b = readCapture(api, height, mode, input, version)
  if (a.data.light !== b.data.light) throw Error('Changed update history')
  const visits: Awaited<ReturnType<typeof control>>[] = []
  for (const name of ['AB-A', 'AB-B', 'BA-B', 'BA-A']) {
    const build = name.endsWith('-B') ? version : 'baseline'
    const r = await control({ api, height, mode, version: build, input }, name, version)
    console.log(name, mode, r.data.summary.valid, r.data.summary.idle.p50, r.data.summary.idle.p95)
    visits.push(r)
  }
  const [aa, ab, bb, ba] = visits
  if (
    new Set(visits.map((v) => v.id)).size !== 4 ||
    visits.some((v, i) => i > 0 && v.started < visits[i - 1].started) ||
    aa.build.script !== ba.build.script ||
    ab.build.script !== bb.build.script ||
    aa.data.hash !== ba.data.hash ||
    ab.data.hash !== bb.data.hash
  )
    throw Error('Not a matched AB and BA sequence')
  const first = paired(aa.data.summary, ab.data.summary, qualified),
    last = paired(ba.data.summary, bb.data.summary, qualified)
  const value = {
    api,
    height,
    mode,
    version,
    input,
    qualified,
    first,
    last,
    pass: first.pass && last.pass,
    visits,
  }
  writeFileSync(file(api, height, mode, 'controls', version) + '.gz', gzipSync(JSON.stringify(value)))
  console.log('controls', first, last)
  return value
}

export type PairLog = Awaited<ReturnType<typeof pairs>>
