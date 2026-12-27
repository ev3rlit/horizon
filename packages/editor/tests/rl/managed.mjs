import { registry } from '../../scripts/rl/runs.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
const parent = resolve(import.meta.dirname, '../../../../artifacts/rl-editor-03')
mkdirSync(parent, { recursive: true })
const base = mkdtempSync(join(parent, 'managed-'))
console.log(base)
const r = registry({ base, changed() {} })
const start = { commandId: 'trial', op: 'start', expectedRevision: 0, preset: 'spellimals-smoke' }
const runId = r.command(start).runId
assert.equal(r.command(start).runId, runId)
const run = r.runs.get(runId)
let phase
async function until(pred) {
  const until = Date.now() + 240000
  while (!pred()) {
    if (run.phase !== phase) {
      phase = run.phase
      console.log(phase, run.steps, run.buffered, run.error)
    }
    assert.notEqual(run.phase, 'failed')
    assert(Date.now() < until, 'run timed out')
    await wait(40)
  }
}
try {
  await until(() => run.phase === 'running')
  const command = (op) => ({
    commandId: op,
    op,
    runId,
    attemptId: run.attemptId,
    expectedRevision: run.revision,
  })
  const pause = command('pause')
  r.command(pause)
  await until(() => run.phase === 'paused')
  assert.equal(r.command(pause).status, 'applied')
  assert.throws(() => r.command({ ...pause, op: 'resume' }), /conflict/)
  console.log('paused', r.lookup('pause'))
  await wait(250)
  const stop = process.argv.includes('--stop')
  r.command(command(stop ? 'stop' : 'resume'))
  await until(() => !r.busy)
  const json = (path) => JSON.parse(readFileSync(join(run.folder, path)))
  assert.equal(run.phase, stop ? 'interrupted' : 'completed')
  if (stop) {
    assert(json('interrupted.json'))
    console.log('interrupted')
  } else {
    await until(() => run.reports.get(run.version)?.comparison.probes.length === 64)
    const report = run.reports.get(run.version)
    assert.equal(run.steps, 64)
    assert.equal(run.buffered, 64)
    assert.equal(run.updates, 1)
    console.log('complete', report.counts, report.issues, report.checks, report.trainer.length)
    assert.equal(report.issues.length, 0)
  }
} finally {
  await r.close()
}
