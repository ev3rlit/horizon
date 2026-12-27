/** Rebuild the cited measurements from the local browser records. Raw RGB is kept
 * in artifacts next to its per-frame digests. All other quality samples are included. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { ready } from './gates'
import { digest, load, folder } from './freeze'
import { file, selectModes, type Result } from './series'
import { review, reviewCapture } from './trials'
import { revisionFor, retained } from './builds'
import { diagnostic, driver } from './profile'

const [api, where, only = 'all', version = 'baseline'] = process.argv
  .slice(2)
  .filter((v) => !v.startsWith('--'))
if (api !== 'webgpu' && api !== 'webgl2') throw Error('Expected webgpu or webgl2')
const height = Number(where)
if (height !== 720 && height !== 1080) throw Error('Expected 720 or 1080')
const revision = revisionFor(version)
const { input } = load(height)
const qualified = ready(api, input)
const pick = selectModes(only)
const imagesOnly = !qualified && diagnostic && version !== 'baseline'
if (imagesOnly && (api !== 'webgl2' || height !== 720))
  throw Error('Screen diagnostics require WebGL 2 at 720p')
const base = 'docs/features/graphics/v1/measurements'
const out = driver.name === 'staged' ? join(base, 'recovery') : base
mkdirSync(out, { recursive: true })
for (const mode of pick) {
  const job = { api, height, mode, version, input } as const
  const path = (name: string) => file(api, height, mode, name, version)
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const capture: Result = read(path('capture'))
  const runs: Result[] = imagesOnly
    ? []
    : Array.from({ length: 5 }, (_, i) => read(path('cost' + (i + 1))))
  if (capture.driver !== driver.name || (capture.build && capture.build.revision !== revision))
    throw Error('Wrong capture build')
  if (runs.some((r) => r.build.revision !== revision || r.driver !== driver.name))
    throw Error('Wrong build')
  const summary = imagesOnly ? null : review(job, capture, runs, qualified)
  if (imagesOnly) reviewCapture(job, capture)
  function diff(kind: string) {
    const v = read(path('capture') + '.' + kind + '.json')
    const refApi = kind === 'cross' ? 'webgpu' : job.api
    const refVersion =
      kind === 'cross' ? version : kind === 'prior' ? retained(version, job.height, mode)! : 'baseline'
    const refMode = kind === 'cross' || version !== 'baseline' ? mode : 'native'
    const ref = read(
      file(refApi, job.height, refMode, 'capture', refVersion, kind === 'cross' ? folder : driver.path),
    )
    // Original within-build comparisons predate the cross-API fields. Their
    // reference capture id must still match the local native road exactly.
    const original =
      kind === 'diff' && version === 'baseline' && !('refApi' in v) && !('refVersion' in v)
    if (
      v.input !== input ||
      v.comparison !== capture.id ||
      v.mode !== mode ||
      v.version !== version ||
      v.api !== api ||
      v.height !== height ||
      v.refMode !== refMode ||
      (!original && (v.refVersion !== refVersion || v.refApi !== refApi)) ||
      v.reference !== ref.id ||
      ref.input !== input
    )
      throw Error('Wrong colour comparison')
    return v
  }
  const comparison = version === 'baseline' && mode === 'native' ? null : diff('diff')
  const cross = api === 'webgl2' && existsSync(path('capture') + '.cross.json') ? diff('cross') : null
  // Integer nanoseconds relative to the beginning of this frame. A one-element
  // entry denotes an empty pass. Keep repeated labels, order and original GPU total.
  const labels: string[] = []
  const compact = runs.map(({ data, ...session }) => {
    if (data.kind !== 'cost') throw Error('Wrong cost')
    const { measures, summary, ...job } = data
    const { passTimes: _passes, ...stats } = summary
    return {
      ...session,
      data: {
        ...job,
        summary: stats,
        measures: measures.map(({ timing, ...row }) => {
          const { passes, ...rest } = timing!
          return {
            ...row,
            timing: {
              ...rest,
              passes: passes.map((p) => {
                const index = labels.includes(p.label)
                  ? labels.indexOf(p.label)
                  : labels.push(p.label) - 1
                return p.milliseconds === null
                  ? [index]
                  : [index, Math.round(p.begin * 1e6), Math.round(p.end * 1e6)]
              }),
            },
          }
        }),
      },
    }
  })
  const combined = retained(version, height, mode)
  const records = {
    ...job,
    qualified,
    summary,
    comparison,
    cross,
    capture,
    labels,
    runs: compact,
    ...(combined && { prior: diff('prior') }),
  }
  const payload = gzipSync(JSON.stringify(records))
  const target = join(out, [api, height, mode, version].join('-') + '.json.gz')
  if (existsSync(target) && digest(readFileSync(target)) !== digest(payload))
    throw Error('Archive changed ' + target)
  writeFileSync(target, payload)
  console.log(
    target,
    payload.length,
    digest(payload).slice(0, 16),
    summary?.valid ?? 'pixels only',
    summary?.gpu95?.median ?? 'N/A',
    summary?.idle50.median ?? 'N/A',
    summary?.peak.max ?? 'N/A',
  )
}
