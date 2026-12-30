// Offline verification only. Never select inputs or start the engine.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dirname
const read = (name) => readFileSync(join(here, name))
const json = (name) => JSON.parse(read(name))
const hash = (file) => createHash('sha256').update(read(file)).digest('hex')
const node = process.execPath
const run = (cmd, args, env = process.env) =>
  execFileSync(cmd, args, { cwd: here, encoding: 'utf8', env })
const record = json('regression.json')
assert.equal(record.archiveSHA256, json('freeze.json').builds.F1.archive)
assert.equal(record.repositoryAPI.unchangedSHA256, hash('../03/results/public-api.txt'))
for (const group of ['design', 'runtime']) {
  assert.equal(record[group].pass, record[group].checks.length)
  assert.equal(record[group].skipped, 0)
}
for (const name of ['node', 'chrome']) {
  const profile = json(name + '.json')
  for (const env of name === 'node' ? [profile] : [profile.ordinary, profile.isolated]) {
    assert.deepEqual([env.reuse.launched, env.reuse.reused, env.fresh.launched], [2, 30, 32])
    assert.deepEqual(env.integration.sequential, [4, 0])
    assert.deepEqual(env.integration.together, [2, 2])
    assert.deepEqual(env.integration.recovery, {
      fault: 'execution.workerLost',
      lastPublished: 1,
      resumedSeq: 2,
      matchingRows: 2,
    })
    if (name === 'chrome') assert.equal(env.created, env.terminated)
  }
}
const summary = JSON.parse(
  run(node, ['../04/report.mjs', '05', 'check'], {
    ...process.env,
    POLICY04_OUT: join(here, '..'),
  }).split('\n')[0],
)
assert.deepEqual(summary, json('summary.json'))
assert.deepEqual(summary.failures, [])
const audit = JSON.parse(run(process.env.PYTHON ?? 'python3', ['-B', 'crosscheck.py']))
assert.deepEqual(audit, json('verified.json'))
for (const [js, py] of Object.entries({
  pairs: 'pairs',
  arms: 'arms',
  rows: 'rounds',
  opened: 'decisions',
  actualWorkers: 'workers',
  ended: 'ended',
  worldRows: 'world_rows',
  tickets: 'tickets',
})) {
  assert.equal(summary[js], audit[py])
}
const world = JSON.parse(run(node, ['villages.mjs']))
assert.deepEqual(world, json('villages.json'))
assert.equal(world.rows * world.matchingArms, audit.world_rows)
console.log(JSON.stringify({ ...audit, worldRestores: json('worlds.json').length }, null, 2))
