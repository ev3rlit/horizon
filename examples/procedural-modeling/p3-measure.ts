// 04 only. --verify uses archived files and never opens a browser.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelObservation } from '../../packages/engine/src/modeling/index.js'
import { captureFrames, type Evidence } from './integrated-check.js'
import { acquireLock, type Api } from './measure-evidence.js'
import {
  checkFrame,
  checkResources,
  compareCosts,
  emptyTargets,
  markEdit,
  met,
  paired,
  script,
  trials,
  type Measured,
  type Trial,
} from './p3-measure-cost.js'
import {
  checkOrder,
  history,
  host,
  load,
  reserve,
  save,
  selectCheck,
  slot,
  type Config,
} from './p3-measure-ledger.js'
import { recordBaseline } from './p3-measure-preflight.js'

type Result = { report: Evidence; samples: Measured[] }

function inspector(config: Config, source: string) {
  const adapters = new Map<Api, string>()
  const comparisons: ReturnType<typeof compareCosts>[] = []
  const targets = emptyTargets()
  let browser: string | undefined, full: Result | undefined
  const path = (i: number) => join(slot(config.root, 'trial', i), 'capture')
  return {
    examine(index: number, trial: Trial) {
      const dir = path(index)
      const report = load<Evidence>(join(dir, 'report.json'))
      const { subject, api, mode } = trial
      const rows = script(subject)
      assert.equal(report.build, config.build)
      assert.equal(report.status, 'complete')
      assert.equal(report.api, api)
      assert.ok(report.adapter && !/software|llvmpipe|swiftshader/i.test(report.adapter))
      assert.ok(report.browser)
      browser ??= report.browser
      assert.equal(report.browser, browser)
      if (!adapters.has(api)) adapters.set(api, report.adapter)
      assert.equal(report.adapter, adapters.get(api))
      assert.equal(report.resources.length, 1)
      checkResources(report.resources[0])
      assert.equal(report.captures.length, rows.length + 1)
      const samples: Measured[] = []
      for (const [tick, c] of report.captures.entries()) {
        const name = subject + '-' + tick
        try {
          assert.deepEqual(c.camera, report.captures[0].camera)
          if (tick) assert.ok(c.times.accepted >= report.captures[tick - 1].times.readback)
          assert.equal(c.image, name + '.png')
          assert.equal(c.observationFile, name + '.json')
          const png = readFileSync(join(dir, c.image))
          assert.equal(createHash('sha256').update(png).digest('hex'), c.sha256)
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1280, 720])
          const observation = load<ModelObservation>(join(dir, c.observationFile))
          const row = rows[tick - 1]
          const work = checkFrame(c, trial, tick, observation, row)
          if (mode === 'partial') {
            assert.ok(full)
            const reference = full.report.captures[tick]
            assert.deepEqual(c.camera, reference.camera)
            assert.deepEqual(c.sample?.hit, reference.sample?.hit)
            assert.deepEqual(c.sample?.pixel, reference.sample?.pixel)
            paired(load(join(path(index - 1), c.observationFile)), observation)
            if (row) markEdit(targets, row, work, work.geometry)
          } else paired(load(join(source, c.observationFile)), observation)
          // The fully loaded initial scene is checked but is not an edit.
          if (row) samples.push({ ...work, field: row.field })
        } catch (error) {
          throw Error([api, mode, name, String(error)].join(' '), { cause: error })
        }
      }
      if (mode === 'full') full = { report, samples }
      else {
        assert.ok(full)
        comparisons.push(compareCosts(api, subject, full.samples, samples))
        full = undefined
      }
    },
    summary() {
      const pairs = comparisons.reduce((n, c) => n + c.pairs, 0)
      return {
        build: config.build,
        browser,
        adapters: Object.fromEntries(adapters),
        comparisons,
        pairs,
        targets,
        status: pairs === 120 && met(targets) ? 'complete' : 'incomplete',
      }
    },
  }
}

async function measure(command: string, root: string) {
  const freezer = join(root, 'build.json')
  const checks = history(root, 'check')
  const runs = history(root, 'trial')
  const config = command === '--verify' ? load<Config>(freezer) : host(root)
  if (command === '--baseline' || command === '--candidate') {
    assert.ok(!existsSync(freezer) && !runs.length, 'Already frozen')
    let prior: string | undefined
    if (command === '--baseline') assert.equal(checks.length, 0, 'Baseline already reserved')
    else {
      const chosen = selectCheck(checks)
      assert.ok(checks.length < 3 && !met(checks[chosen].targets!), 'Candidate phase ended')
      assert.ok(!checks.some((r) => r.config.build === config.build), 'Use a distinct candidate build')
      assert.deepEqual(config, { ...checks[chosen].config, build: config.build })
      prior = slot(root, 'check', chosen)
    }
    const check = await reserve(config, 'check', checks.length, (dir) => recordBaseline(dir, prior))
    const selected = selectCheck([...checks, check])
    return {
      targets: check.targets,
      accepted: selected === checks.length,
      selected: selected + 1,
      ready: met(check.targets!),
    }
  }
  const selected = selectCheck(checks)
  assert.deepEqual(config, checks[selected].config)
  assert.ok(met(checks[selected].targets!), 'Preflight targets not met')
  if (command === '--freeze') {
    assert.equal(runs.length, 0)
    save(freezer, config)
    return config
  }
  assert.deepEqual(config, load(freezer))
  checkOrder(runs, config)
  const audit = inspector(config, slot(root, 'check', selected))
  for (const [i, trial] of trials.entries()) {
    if (i < runs.length) audit.examine(i, trial)
    else if (command === '--measure') {
      assert.deepEqual(config, host(root))
      await reserve(config, 'trial', i, async (dir) => {
        await captureFrames(join(dir, 'capture'), trial.api, [trial], true)
        audit.examine(i, trial)
        return undefined
      })
    }
  }
  const result = audit.summary()
  const file = join(root, 'p3-summary.json')
  if (existsSync(file)) assert.deepEqual(result, load(file))
  else if (command === '--measure') save(file, result)
  if (result.status !== 'complete') process.exitCode = 1
  return result
}

if (import.meta.main) {
  const [command, directory, ...extra] = process.argv.slice(2)
  if (
    !directory ||
    extra.length ||
    !['--baseline', '--candidate', '--freeze', '--measure', '--verify'].includes(command)
  )
    throw Error(
      '04 only: --baseline|--candidate|--freeze|--measure|--verify <shared-existing-evidence-root>',
    )
  const root = realpathSync(directory)
  const release =
    command === '--verify' ? undefined : acquireLock(join(root, '.measure.lock'), { pid: process.pid })
  try {
    console.log(JSON.stringify(await measure(command, root), null, 2))
  } finally {
    release?.()
  }
}
