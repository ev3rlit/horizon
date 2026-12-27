/** Condense the hardware checks without publishing machine paths, the browser profile or
 * the large driver-specific shader intervals. Rejected samples stay in the denominator. */
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { folder, load } from './freeze'
import { completeDay } from './gates'
import type { DayRow } from './page'
import { distribution } from './stats'

const out = 'docs/features/graphics/v1/measurements'
const { input } = load(90)
mkdirSync(out, { recursive: true })
const source = join(folder, 'input', 'manifest.json')
writeFileSync(join(out, 'input.json'), readFileSync(source))

function reduceProfile(root: string, api: 'webgpu' | 'webgl2') {
  const dir = join(folder, root, 'gates', api)
  const results = []
  for (const filename of readdirSync(dir)
    .filter((path) => path.endsWith('.json'))
    .sort()) {
    const tag = filename.slice(0, -5)
    const {
      id,
      head,
      started,
      width,
      height,
      browser,
      cpu,
      node,
      os,
      gpu,
      stats,
      data,
      input: hash,
    } = JSON.parse(readFileSync(join(dir, filename), 'utf8'))
    if (hash !== input || !completeDay(tag, data)) throw Error('Incomplete hardware input ' + filename)
    const sample = {
      id,
      head,
      started,
      width,
      height,
      browser,
      cpu,
      node,
      os,
      adapter: gpu.adapter,
      timer: gpu.timer,
      stats,
      tag,
      pass: data.pass,
    }
    if (data.values) {
      results.push({ ...sample, values: data.values })
      continue
    }
    const later = (data.rounds as { role: string; sequence: DayRow[] }[])
      .filter((r) => r.role === 'cost')
      .flatMap((r) => r.sequence.slice(1))
    if (!later.length) {
      results.push({ ...sample, frames: data.rounds[0].sequence.length })
      continue
    }
    const values = later.map((r) => {
      const { gpu, missing, submissions, rawQueryMs } = r.timing!
      return [r.seq, submissions, r.revision, r.submitMs, r.idleMs, gpu, missing, rawQueryMs ?? null]
    })
    const raw = later.flatMap((r) =>
      r.timing?.rawQueryMs === undefined ? [] : [r.timing.rawQueryMs / r.idleMs],
    )
    const counters = Object.fromEntries(
      [...new Set(later.map((r) => r.timing!.missing ?? 'valid'))].map((reason) => [
        reason,
        later.filter((r) => (r.timing!.missing ?? 'valid') === reason).length,
      ]),
    )
    results.push({
      ...sample,
      counts: counters,
      valid: data.valid,
      values,
      idle: distribution(later.map((r) => r.idleMs)),
      ratio: raw.length ? distribution(raw) : null,
      gpu: data.pass
        ? distribution(later.flatMap((r) => (r.timing!.gpu === null ? [] : [r.timing!.gpu])))
        : null,
    })
  }
  return { api, profile: root || 'default', results }
}
const checks = [
  reduceProfile('', 'webgpu'),
  reduceProfile('', 'webgl2'),
  reduceProfile('commands', 'webgl2'),
]
const errors = existsSync(join(folder, 'errors.jsonl'))
  ? readFileSync(join(folder, 'errors.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (v) =>
          v.args[0] === 'gates' &&
          !v.args.some((arg: string) => ['--review', '--fences', '--staged'].includes(arg)),
      )
      .map(({ at, args, error }) => ({ at, args, error: error.split('\n')[0] }))
  : []
const output = {
  input,
  columns: ['seq', 'submissions', 'revision', 'submitMs', 'idleMs', 'gpuMs', 'missing', 'rawQueryMs'],
  checks,
  errors,
}
writeFileSync(join(out, 'probes.json.gz'), gzipSync(JSON.stringify(output)))
for (const { profile, api, results } of checks)
  for (const result of results)
    if ('counts' in result) console.log(profile, api, result.tag, result.counts, result.ratio?.p50)
