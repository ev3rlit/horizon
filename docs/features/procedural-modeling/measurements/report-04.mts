// Export edit costs and grid statistics from existing files only. Run p3-measure --verify
// first for the CPU vs hardware and full vs partial observation comparisons.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateSolid } from '../../../../packages/engine/src/modeling/index.js'
import type { Evidence } from '../../../../examples/procedural-modeling/integrated-check.js'
import { p95 } from '../../../../examples/procedural-modeling/measure-evidence.js'
import {
  checkFrame,
  checkResources,
  met,
  script,
  trials,
} from '../../../../examples/procedural-modeling/p3-measure-cost.js'
import {
  checkOrder,
  history,
  load,
  selectCheck,
  slot,
  type Config,
} from '../../../../examples/procedural-modeling/p3-measure-ledger.js'
import { sphereSource, verifyUnitSphere } from '../../../../examples/procedural-modeling/p4-volume.js'
import { summarizeVolumes } from '../../../../examples/procedural-modeling/p4-volume-measure.js'

type Volume = Parameters<typeof summarizeVolumes>[0][number] & {
  config: Config
  started: string
  input: ReturnType<typeof sphereSource>
}

export function volumes(config: Config) {
  const base = join(config.root, 'p4-volume')
  const dirs = readdirSync(base).sort()
  assert.deepEqual(
    dirs,
    Array.from({ length: 6 }, (_, i) => 'trial-' + (i + 1)),
  )
  const rows = dirs.map((d) => load<Volume>(join(base, d, 'run.json')))
  const stats = summarizeVolumes(rows)
  assert.ok(stats)
  const surfaces = new Map<number, string>()
  const attempts = rows.map(({ config: host, attempt, started, input, facts, spacing }, i) => {
    const dir = join(base, dirs[i])
    assert.deepEqual(host, { ...config, maxMs: 30000, maxRSS: 2 ** 30 })
    assert.deepEqual(input, sphereSource(spacing))
    assert.ok(facts)
    assert.deepEqual(load(join(dir, 'facts.json')), facts)
    const data = readFileSync(join(dir, 'surface.json'))
    const sha256 = createHash('sha256').update(data).digest('hex')
    const { ms, peakBytes, ...geometry } = facts
    // The same surface bytes must recur three times. Check closure on the first copy of each.
    const { solid } = JSON.parse(data.toString('utf8'))
    if (surfaces.has(spacing)) assert.equal(sha256, surfaces.get(spacing))
    else {
      validateSolid(solid)
      surfaces.set(spacing, sha256)
    }
    assert.deepEqual(verifyUnitSphere(solid, spacing), geometry)
    return { attempt, started, spacing, ms, peakBytes, sha256 }
  })
  const grids = stats.map(({ spacing, ...ranges }) => {
    const { ms, peakBytes, ...geometry } = rows.find((row) => row.spacing === spacing)!.facts!
    return { ...geometry, ...ranges }
  })
  return { attempts, grids }
}

export function report(root: string) {
  const config = load<Config>(join(root, 'build.json'))
  assert.equal(config.root, root)
  const baseline = history(root, 'check')
  assert.equal(baseline.length, 1)
  assert.equal(selectCheck(baseline), 0)
  assert.deepEqual(baseline[0].config, config)
  assert.ok(met(baseline[0].targets!))
  const runs = history(root, 'trial')
  assert.equal(checkOrder(runs, config), undefined)
  const csv = [
    'trial,subject,api,mode,tick,field,acceptedMs,evaluatedMs,readyMs,submittedMs,confirmedMs,readbackMs,latencyMs,evaluations,reused,generated,neighbors,vertices,triangles,geometryBytes,totalBytes,pngSha256',
  ]
  const p3 = trials.map((trial, i) => {
    const dir = join(slot(root, 'trial', i), 'capture')
    const { captures, resources, api, build, status } = load<Evidence>(join(dir, 'report.json'))
    assert.equal(status, 'complete')
    assert.equal(build, config.build)
    assert.equal(api, trial.api)
    assert.equal(resources.length, 1)
    checkResources(resources[0])
    const { subject, mode } = trial
    const rows = script(subject)
    assert.equal(captures.length, rows.length + 1)
    const values = rows
      .map((row, j) => {
        const tick = j + 1
        const c = captures[tick]
        const observation = load<Parameters<typeof checkFrame>[3]>(
          join(dir, subject + '-' + tick + '.json'),
        )
        const w = checkFrame(c, trial, tick, observation, row)
        const t = c.times
        csv.push(
          [
            i + 1,
            subject,
            api,
            mode,
            tick,
            row.field,
            t.accepted,
            t.evaluated,
            t.ready,
            t.submitted,
            t.confirmed,
            t.readback,
            w.latency,
            w.evaluations,
            w.reused,
            w.generated,
            w.neighbors,
            w.vertices,
            w.triangles,
            w.geometry,
            w.total,
            c.sha256,
          ].join(','),
        )
        return w.latency
      })
      .sort((a, b) => a - b)
    const latencyMs = {
      min: values[0],
      median: (values[14] + values[15]) / 2,
      p95: p95(values),
      max: values.at(-1),
    }
    return {
      trial: i + 1,
      started: runs[i].started,
      subject,
      api,
      mode,
      latencyMs,
      resources: resources[0],
    }
  })
  const summary = { build: config.build, baseline: baseline[0].targets, p3, p4: volumes(config) }
  return { 'edits.csv': csv.join('\n') + '\n', 'runs.json': JSON.stringify(summary, null, 2) + '\n' }
}

if (import.meta.main) {
  const [command, dir, output, ...extra] = process.argv.slice(2)
  if (!dir || !output || extra.length || !['--write', '--verify'].includes(command))
    throw Error('report-04.mts --write|--verify <restored ledger> <report directory>')
  for (const [name, contents] of Object.entries(report(realpathSync(dir)))) {
    const path = join(output, name)
    if (command === '--write') writeFileSync(path, contents, { flag: 'wx' })
    else assert.equal(readFileSync(path, 'utf8'), contents, 'Different ' + name)
  }
}
