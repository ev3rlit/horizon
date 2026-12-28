// From the repository root, with Node 24. No production build or new page.
// node packages/editor/tests/bound-meter.mjs --smoke h3-meter.json
// node packages/editor/tests/bound-meter.mjs --baseline baseline.json
// node packages/editor/tests/bound-meter.mjs --compare baseline.json candidate.json
// node packages/editor/tests/bound-meter.mjs --check candidate.json baseline.json
// node packages/editor/tests/bound-meter.mjs --check h3-meter.json
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus, release } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const tasks = ['a', 'b', 'c'].flatMap((task) => [task + '-everlight', task + '-user'])
const data = {
  cases: 'docs/features/semantic-spatial-interface/v3/panel-contract-cases.json',
  layout: 'docs/features/spatial-editor/boreal.workspace.json',
  world: 'examples/studio/worlds/01-boreal.json',
}
const args = Object.fromEntries(Object.entries(data).map(([key, path]) => [key, json(root + path)]))
const kits = Object.fromEntries(
  tasks.map((name) => [name, 'examples/interface-v3/panels/kits/' + name + '.json']),
)
const hashes = Object.fromEntries(
  [
    ...Object.values(data),
    ...Object.values(kits),
    ...[
      'tests/bound-meter.mjs',
      'tests/bound-meter-browser.mjs',
      'tests/launch.mjs',
      'vite.config.ts',
    ].map((p) => 'packages/editor/' + p),
  ].map((path) => [path, hash(root + path)]),
)
const schedule = (mode) =>
  mode === 'smoke' ? { warmup: 0, sets: 1, trials: 1 } : { warmup: 10, sets: 5, trials: 100 }

function expected(task, changed) {
  const state = { revision: 0, clouds: 0.47 }
  if (task === 'a')
    return {
      ...state,
      entity: changed ? 'CloudTwin' : 'Corona',
      retained: 32,
      omitted: 8,
      matching: changed ? 26 : 6,
      recent: changed ? [40, 39, 38, 37, 36] : [34, 26, 20, 15, 12],
      tick: 0,
      playing: false,
      inputs: 40,
    }
  if (task === 'b')
    return {
      ...state,
      feature: changed ? 'east-guard' : 'west-guard',
      height: 470,
      haze: 1,
      observedClouds: 0.47,
      dirty: false,
    }
  return {
    revision: Number(changed),
    clouds: changed ? 0.82 : 0.47,
    document: Number(changed),
    live: ['a', 'b'].map((id, index) => ({
      id,
      revision: 0,
      time: index + 1,
      playing: false,
      inputs: index + 1,
      installations: 1,
    })),
    players: args.cases.comparison.before.map((p) => ({
      ...p,
      label: p.label.toLowerCase(),
      different: changed,
    })),
  }
}
const count = (n) => assert.ok(Number.isSafeInteger(n) && n >= 0)
const sorted = (values) => [...values].sort((a, b) => a - b)
function times(sets, change, capUs) {
  const p95Us = sets.map((set) => {
    const us = sorted(
      set.flatMap((trial) => trial.events.slice(change ? 8 : 0, change ? 9 : 8).map((e) => e.us)),
    )
    return us[Math.ceil(us.length * 0.95) - 1]
  })
  const medianUs = sorted(p95Us)[2]
  return {
    p95Us,
    medianUs,
    rangeUs: [Math.min(...p95Us), Math.max(...p95Us)],
    capUs: capUs ?? medianUs * 1.05,
  }
}

function verify(report, baseline) {
  const { mode, plan, samples } = report
  assert.ok(['smoke', 'baseline', 'compare'].includes(mode))
  assert.deepEqual(plan, schedule(mode))
  assert.deepEqual(report.hashes, hashes, 'input or meter changed')
  assert.deepEqual(Object.keys(samples), tasks)
  if (mode === 'compare') {
    assert.equal(baseline?.mode, 'baseline', 'supply the original 04 baseline')
    assert.deepEqual(report.environment, baseline.environment)
  } else assert.equal(baseline, undefined)
  const summary = {}
  for (const name of tasks) {
    const sets = samples[name]
    const ports = Object.keys(json(root + kits[name]).boundPanels[0].plan.reads)
    assert.equal(sets.length, plan.sets)
    const result = { publications: 0, K: 0, missing: 0 }
    for (const set of sets) {
      assert.equal(set.length, plan.trials)
      for (const trial of set) {
        const { before, after, events, initial } = trial
        assert.deepEqual(before, expected(name[0], false))
        assert.deepEqual(after, expected(name[0], true))
        for (const duration of [trial.prepareUs, trial.mountUs, trial.cleanupUs]) count(duration)
        assert.equal(initial.active, true)
        assert.equal(initial.publications, 0)
        assert.deepEqual(Object.keys(initial.reads).sort(), [...ports].sort())
        assert.equal(events.length, 9)
        for (const row of [initial, ...events]) {
          assert.equal(row.subscribers, 1)
          assert.ok(row.reads && typeof row.reads === 'object' && !Array.isArray(row.reads))
          assert.deepEqual([row.requests, row.applied, row.discarded], [0, 0, 0])
          for (const [port, n] of Object.entries(row.reads)) {
            assert.ok(ports.includes(port))
            count(n)
          }
        }
        for (const [i, row] of events.entries()) {
          count(row.us)
          count(row.notifications)
          count(row.publications)
          const expected = i === 8 ? 1 : 0
          if (expected) assert.ok(row.notifications > 0, 'subscriber missed the observation change')
          result.publications += row.publications
          result.K += Math.max(0, row.publications - expected)
          result.missing += Math.max(0, expected - row.publications)
        }
      }
    }
    if (mode !== 'smoke') {
      const limits = baseline?.summary[name]
      result.moves = times(sets, false, limits?.moves.capUs)
      result.change = times(sets, true, limits?.change.capUs)
      result.withinCaps = [result.moves, result.change].every((time) => time.medianUs <= time.capUs)
    }
    summary[name] = result
  }
  return summary
}

async function collect(mode) {
  process.env.SOFTWARE_GPU = '1'
  process.env.GL = '1'
  process.env.PRODUCTION = '0'
  process.env.NATIVE_GPU = '0'
  const { run, ready } = await import('./launch.mjs')
  const plan = schedule(mode)
  const report = {
    mode,
    plan,
    hashes,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    scope: {
      host: 'Fresh Editor and PanelSession with one test listener',
      clock: 'Stopped simulation clocks',
      graphics: 'Empty terrain compiler, no paint or GPU included',
      timing: 'performance.now(), rounded microseconds, browser clock quantization applies',
      sequence:
        'Eight canvas moves from [100,100] in steps of [8,0] then one observation change. Unlisted port deltas are zero.',
    },
    environment: {
      node: process.version,
      platform: process.platform,
      release: release(),
      architecture: process.arch,
      cpu: cpus()[0].model,
      build: 'Vite development',
      headless: true,
      gl: 'SwiftShader',
    },
    samples: {},
  }
  await run(async ({ open }) => {
    const page = await open(1440, 900)
    await ready(page)
    Object.assign(
      report.environment,
      await page.evaluate(() => ({
        browser: navigator.userAgent,
        viewport: [innerWidth, innerHeight],
        dpr: devicePixelRatio,
        isolated: crossOriginIsolated,
      })),
      { browserVersion: page.context().browser()?.version() },
    )
    for (const name of tasks) {
      const input = { ...args, kit: json(root + kits[name]), task: name[0] }
      const measure = (count) =>
        page.evaluate(
          async (payload) => (await import('/tests/bound-meter-browser.mjs')).measure(payload),
          { ...input, count },
        )
      if (plan.warmup) await measure(plan.warmup)
      const sets = (report.samples[name] = [])
      for (let step = 0; step < plan.sets; step++) {
        sets.push(await measure(plan.trials))
        console.log(name, step + 1, '/', plan.sets)
      }
    }
  })
  return report
}

const [command, path, other, ...extra] = process.argv.slice(2)
assert.ok(
  path && !extra.length && ['--check', '--smoke', '--baseline', '--compare'].includes(command),
  'Use --smoke FILE, --baseline FILE, --compare BASE FILE or --check FILE [BASE]',
)
const check = command === '--check'
const comparing = command === '--compare'
if (!check) assert.equal(Boolean(other), comparing)
const baseline = comparing ? json(path) : check && other ? json(other) : undefined
if (baseline) {
  assert.equal(baseline.mode, 'baseline')
  assert.deepEqual(baseline.summary, verify(baseline))
}
const report = check ? json(path) : await collect(command.slice(2))
const summary = verify(report, baseline)
if (check) assert.deepEqual(report.summary, summary)
else
  writeFileSync(comparing ? other : path, JSON.stringify({ ...report, summary }) + '\n', { flag: 'wx' })
console.log(JSON.stringify(summary, null, 2))
if (Object.values(summary).some((r) => r.K || r.missing || r.withinCaps === false)) process.exitCode = 1
