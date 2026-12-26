/** Rebuild the cited measurements from the local browser records. Raw RGB is kept
 * in artifacts next to its per-frame digests. All other quality samples are included. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { ready } from './gates'
import { digest, load } from './freeze'
import { file, type Result } from './series'
import { review } from './trials'
import { modes } from './route'
import { revisionFor } from './builds'
import { driver } from './profile'

const [api, where, only = 'all', version = 'baseline'] = process.argv
  .slice(2)
  .filter((v) => !v.startsWith('--'))
if (api !== 'webgpu' && api !== 'webgl2') throw Error('Expected webgpu or webgl2')
const height = Number(where)
if (height !== 720 && height !== 1080) throw Error('Expected 720 or 1080')
const revision = revisionFor(version)
const { input } = load(height)
const qualified = ready(api, input)
const pick = modes.filter((m) => only === m || only === 'all')
if (!pick.length) throw Error('Unknown mode')
const out = 'docs/features/graphics/v1/measurements'
mkdirSync(out, { recursive: true })
for (const mode of pick) {
  const job = { api, height, mode, version, input } as const
  const path = (name: string) => file(api, height, mode, name, version)
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const capture: Result = read(path('capture'))
  const runs: Result[] = Array.from({ length: 5 }, (_, i) => read(path('cost' + (i + 1))))
  if (runs.some((r) => r.build.revision !== revision || r.driver !== driver.name))
    throw Error('Wrong build')
  const summary = review(job, capture, runs, qualified)
  const image = capture.data
  if (image.kind !== 'capture') throw Error('Wrong capture')
  function diff(kind: string) {
    const v = read(path('capture') + '.' + kind + '.json')
    if (v.input !== input || v.comparison !== capture.id || v.mode !== mode || v.version !== version)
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
  const records = { ...job, qualified, summary, comparison, cross, capture, labels, runs: compact }
  const payload = gzipSync(JSON.stringify(records))
  const target = join(out, [api, height, mode, version].join('-') + '.json.gz')
  if (existsSync(target) && digest(readFileSync(target)) !== digest(payload))
    throw Error('Archive changed ' + target)
  writeFileSync(target, payload)
  console.log(
    target,
    payload.length,
    digest(payload).slice(0, 16),
    summary.valid,
    summary.gpu95?.median ?? 'N/A',
    summary.idle50.median,
    summary.peak.max,
  )
}
