// One serial set. "verify" never executes the products, rebuilds or starts a timer.
import assert from 'node:assert/strict'
import { execFileSync, fork } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hrtime } from 'node:process'
import { environment, options } from './prepare.mjs'
import { base, before, checkRow, controls, hash, inputs, json, summarize } from './protocol.mjs'
import * as source from './p2-protocol.mjs'
import * as bound from '../interface-bound/p2-protocol.mjs'
import { archives } from './integrated-archives.mjs'
import {
  root,
  directory,
  order,
  plan,
  file,
  positive,
  checkWork,
  baselines,
  baseline,
  decision,
} from './integrated-protocol.mjs'
import { prepare, verifySetup } from './integrated-prepare.mjs'

const clock = hrtime.bigint
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const data = (path) => join(directory, path)
const first = baselines.length * plan.runs
const summary = join(root, 'summary.json')

async function history() {
  const original = await archives()
  assert.deepEqual(original, json(join(root, 'historical.json')))
  return original
}

function readRuns(schedule, parent) {
  const hashes = {}
  const pids = new Set([parent])
  const read = (path) => {
    const raw = readFileSync(data(path), 'utf8')
    hashes[path] = hash(raw)
    return raw
  }
  const context = JSON.parse(read('context.json'))
  assert.deepEqual(context.plan, plan)
  assert.equal(context.before, before)
  assert.deepEqual(context.controls, controls)
  assert.equal(context.parent, parent)
  positive(parent)
  positive(context.prepareNs)
  assert.equal(context.builds.length, 3)
  for (const { ns } of context.builds) positive(ns)
  const runs = schedule.map((item) => {
    const [header, ...rows] = read(file(item))
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(header.input, item.input)
    assert.equal(header.run, item.run)
    positive(header.pid)
    positive(header.initNs)
    assert.ok(!pids.has(header.pid), 'A process was reused')
    pids.add(header.pid)
    assert.equal(rows.length, plan.warmup + plan.samples)
    return { ...header, rows }
  })
  return { runs, hashes }
}

function newBaselines(runs) {
  return Object.fromEntries(
    baselines.map((name) => [
      name,
      baseline(
        name,
        runs.filter((r) => r.input === name),
      ),
    ]),
  )
}

async function recalculate() {
  const original = await history()
  const expected = ['context.json', 'baseline.json', ...order.map(file)]
  assert.deepEqual(
    readdirSync(directory).sort(),
    expected.sort(),
    'Missing, additional or interrupted run',
  )
  const { runs, hashes } = readRuns(order, json(data('context.json')).parent)
  const metrics = newBaselines(runs)
  assert.deepEqual(metrics, json(data('baseline.json')))
  hashes['baseline.json'] = hash(readFileSync(data('baseline.json')))
  const owners = summarize(runs.filter((r) => inputs.includes(r.input)))
  for (const name of inputs) metrics[name] = owners[name]
  for (const [family, driver] of [
    ['source', source],
    ['bound', bound],
  ]) {
    const name = 'p2-' + family
    const measured = driver.summarize(runs.filter((r) => r.input === name))
    // The legacy summarizers describe a baseline. Never adopt the maximum from this run.
    metrics[name] = { ...measured, upperNs: original[family].p2.upperNs }
  }
  return { ...decision(metrics, original), metrics, hashes }
}

async function loadSample(input) {
  if (input === 'p2-source') {
    const { sample } = await import('./p2-sample.mjs')
    return async (index) => {
      const row = await sample(index, clock)
      source.checkRow(row, index)
      return row
    }
  }
  if (input === 'p2-bound') {
    const { runP2Sample } = await import('../interface-bound/p2-sample.ts')
    return async (index) => {
      const marks = []
      const before = clock()
      const sample = await runP2Sample((event) => marks.push([event, clock()]))
      const after = clock()
      assert.deepEqual(
        marks.map(([event]) => event),
        ['start', 'end'],
      )
      const [[, start], [, end]] = marks
      const row = {
        index,
        setupNs: Number(start - before),
        readsNs: Number(end - start),
        finishNs: Number(after - end),
        ...sample,
      }
      bound.checkSample(row, index)
      return row
    }
  }
  const sample =
    input === 'panels'
      ? (await import('./p3-panels.mjs')).panelSample
      : input === 'comparison'
        ? (await import('./p4-compare.mjs')).comparisonSample
        : (await import('./p5-markers.mjs')).markerSample
  const [begin, finish] = plan.boundaries[input]
  return async (index) => {
    const marks = []
    const before = clock()
    const result = await sample({
      [begin]: () => marks.push([begin, clock()]),
      [finish]: () => marks.push([finish, clock()]),
    })
    const after = clock()
    assert.deepEqual(
      marks.map(([key]) => key),
      [begin, finish],
    )
    const [[, start], [, end]] = marks
    const row = {
      index,
      setupNs: Number(start - before),
      elapsedNs: Number(end - start),
      finishNs: Number(after - end),
      result,
    }
    checkWork(input, row, index)
    return row
  }
}

export async function worker(position, tmp, output = directory) {
  const context = json(join(output, 'context.json'))
  assert.equal(process.ppid, context.parent)
  assert.deepEqual(process.execArgv, options)
  assert.deepEqual(environment(), context.original.environment)
  const item = order[position]
  const { input } = item
  const path = join(output, file(item))
  assert.ok(!existsSync(path))
  const start = clock()
  const header = () => JSON.stringify({ ...item, pid: process.pid, initNs: Number(clock() - start) })
  const size = plan.warmup + plan.samples
  if (inputs.includes(input)) {
    // Keep the original synchronous owner loop and buffered writes.
    const { fixtures, sample } = await import('./sample.mjs')
    const cases = await fixtures(input, tmp, json(join(base, '04b-1/context.json')))
    const lines = [header()]
    try {
      for (let i = 0; i < size; i++) {
        const values = sample(i, cases)
        checkRow(input, i, values)
        lines.push(JSON.stringify(values))
      }
    } finally {
      writeFileSync(path, lines.join('\n') + '\n', { flag: 'wx' })
    }
  } else {
    const sample = await loadSample(input)
    writeFileSync(path, header() + '\n', { flag: 'wx' })
    for (let i = 0; i < size; i++) {
      const row = await sample(i)
      appendFileSync(path, JSON.stringify(row) + '\n')
      if (input.startsWith('p2-') && (i + 1) % 10 === 0)
        console.log(new Date().toISOString(), input, item.run, i + 1)
    }
  }
}

async function record() {
  assert.ok(!existsSync(directory) && !existsSync(summary), 'Already started. Use verify.')
  await history()
  const { tmp, ...ready } = prepare()
  // A failed or interrupted set is consumed, even before the first warm-up.
  mkdirSync(directory)
  let position = 0
  try {
    save(data('context.json'), {
      started: new Date().toISOString(),
      parent: process.pid,
      ...ready,
      plan,
    })
    for (const item of order) {
      console.log(new Date().toISOString(), 'start', file(item))
      const args = ['worker', String(position), tmp]
      if (item.input === 'p2-source') {
        const child = fork(import.meta.filename, args, { execArgv: options })
        const [code, signal] = await once(child, 'exit')
        assert.equal(code, 0, signal ?? 'P2 source failed')
      } else
        execFileSync(process.execPath, [...options, import.meta.filename, ...args], { stdio: 'inherit' })
      position++
      if (position === first) {
        const { runs } = readRuns(order.slice(0, first), process.pid)
        const frozen = newBaselines(runs)
        save(data('baseline.json'), frozen)
        console.log('New frozen baselines', JSON.stringify(frozen))
      }
    }
    verifySetup(tmp, ready.original)
    const report = await recalculate()
    save(summary, report)
    return report
  } catch (error) {
    const item = order[position]
    const completed =
      item && existsSync(data(file(item)))
        ? readFileSync(data(file(item)), 'utf8')
            .trimEnd()
            .split('\n').length - 1
        : 0
    save(data('incomplete.json'), {
      at: new Date().toISOString(),
      position,
      item,
      completed,
      consumed: true,
      changes: 0,
    })
    throw error
  }
}

export async function verify() {
  const report = await recalculate()
  assert.deepEqual(report, json(summary))
  return report
}

if (import.meta.main) {
  const [action, position, tmp] = process.argv.slice(2)
  if (action === 'worker') await worker(Number(position), tmp)
  else {
    assert.ok(['record', 'verify'].includes(action), 'Expected record or verify')
    const report = action === 'record' ? await record() : await verify()
    console.log(JSON.stringify(report, null, 2))
    if (report.next !== '05') process.exitCode = 2
  }
}
