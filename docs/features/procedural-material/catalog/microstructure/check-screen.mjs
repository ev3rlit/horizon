// Do the complete replay and verify every charge before publishing even
// the first row of the selection. This step cannot run on a subset.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { features, versions, stages } from './archive.mjs'
import { records } from './ledger.mjs'
import { index } from './prior.mjs'
import { vetted, describe } from './screen.mjs'
import { auditCandidates } from './proof.mjs'
import { observers, verifyObservers } from './observers.mjs'
import { store, linesOf } from './evidence.mjs'
const [root, action] = process.argv.slice(2)
assert.ok(root && ['check', 'freeze', 'verify'].includes(action))
const { data, queue, rejections, selected } = vetted(root, stages)
const tests = index(data)
const chosen = index(selected)
const evidence = {
  tests,
  chosen,
  queue,
  stages,
  events: records(join(root, 'observations.jsonl')),
  features: index(features(root, chosen)),
  versions: versions(root),
}
const pins = await observers()
verifyObservers(pins, evidence)
const audit = auditCandidates(evidence)
if (action !== 'check') {
  for (const [file, rows] of [
    ['screen.jsonl.gz', data],
    ['selection.jsonl', selected],
  ]) {
    store(file, linesOf(rows), action === 'freeze')
  }
}
console.log(JSON.stringify({ action, ...describe(data, selected, rejections), audit, pins }, null, 2))
