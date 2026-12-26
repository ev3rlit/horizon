/** Publish only the fields used by the offline comparison. Keep raw precision
 * until display. Run recheck.ts and verdict.ts before updating this projection. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { compare } from './compare'
import { decide } from './decision'
import type { PairLog } from './pairs'
import { modes } from './route'
import type { Archive } from './unpack'

const dir = 'docs/features/graphics/v1/measurements'
const read = (file: string) => JSON.parse(gunzipSync(readFileSync(join(dir, file))).toString())
type Trial = Archive & { comparison: ReturnType<typeof compare> | null }
const rows = [1080, 720].flatMap((height) =>
  modes.map((mode) => {
    const spatial = mode === 'native' || mode === 'spatial'
    const versions = spatial
      ? height === 1080 && mode === 'native'
        ? ['baseline', 'bounds']
        : ['baseline', 'bounds', 'weather']
      : ['baseline', 'surface', mode === 'taa' ? 'boundedTaa' : 'bounds']
    const file = (id: string) => ['webgpu', height, mode, id].join('-')
    const base: Trial = read(file('baseline') + '.json.gz')
    const samples = versions.map((id) => {
      const key = file(id)
      const trial: Trial = read(key + '.json.gz')
      const { summary, capture } = trial
      // The original records also compare to native as a quality reference.
      // Only a treatment compares its display against the same mode.
      const comparison = id === 'baseline' ? null : trial.comparison
      const data = capture.data
      if (
        !base.summary?.pass ||
        !summary?.pass ||
        !summary.gpu95 ||
        data.kind !== 'capture' ||
        trial.mode !== mode ||
        trial.height !== height ||
        trial.version !== id ||
        trial.input !== base.input ||
        trial.api !== 'webgpu' ||
        (id === 'baseline') !== (comparison === null)
      )
        throw Error('Mismatched projection ' + key)
      const source = key + '.controls.json.gz'
      const controls: PairLog | null = existsSync(join(dir, source)) ? read(source) : null
      const decision = comparison ? decide(base.summary, summary, comparison, controls) : null
      const m = data.metrics
      return {
        id,
        key,
        gpu: summary.gpu95,
        idle: summary.idle50.median,
        memory: summary.peak.max,
        sd: m.deviation,
        reveal: m.revealed.p95,
        ages: m.byAge.map((v) => v.p95),
        contact: data.contact * 1000,
        motion: comparison?.result.travel.p99 ?? null,
        same: comparison?.same ?? null,
        orders: controls ? [controls.first, controls.last] : null,
        decision,
      }
    })
    return { height, mode, inner: base.capture.data.start.inner, samples }
  }),
)

const output = join(dir, 'report-data.js')
const text =
  '// Generated from the archived 04 submissions by examples/rendering/graphics/report.ts\n' +
  'const roadTrials = [\n' +
  rows.map((row) => '  ' + JSON.stringify(row) + ',').join('\n') +
  '\n]\n'
if (process.argv.includes('--write')) writeFileSync(output, text)
else if (readFileSync(output, 'utf8') !== text) throw Error('Regenerate the comparison with --write')
console.log(
  rows.length,
  'configurations,',
  rows.filter((row) => row.samples.some((s) => s.decision?.pass)).length,
  'accepted',
)
