import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matrix, sha } from './verify.mjs'

export const campaigns = JSON.parse(readFileSync(join(import.meta.dirname, 'campaigns.json')))
const versions = ['A', 'B1', 'B2', 'B3']
assert.deepEqual(Object.keys(campaigns), versions.slice(0, Object.keys(campaigns).length))
assert(Object.keys(campaigns).length <= 4)
assert.equal(campaigns.A.base, 'P0')
assert.deepEqual(campaigns.A.targets, { node: '*', web: '*' })
export function planned(stage, host) {
  const plan = campaigns[stage]
  assert(plan, 'Register the change and its conditions before measuring')
  const tests = matrix(host)
  const ids = plan.targets[host]
  if (ids === '*') return [...tests.keys()]
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert(tests.has(id), 'unknown campaign target ' + id)
  return ids
}
let retained = 'A'
for (const [name, stage] of Object.entries(campaigns)) {
  assert.match(stage.tree, /^[a-f0-9]{64}$/)
  assert.match(stage.source, /^[a-f0-9]{64}$/)
  if (name !== 'A') {
    assert.equal(stage.base, retained, 'changes must start on the retained build')
    assert.notEqual(stage.tree, campaigns[stage.base].tree)
    assert.equal(stage.patch, 'changes/' + name + '.patch')
    assert.equal(sha(readFileSync(join(import.meta.dirname, stage.patch))), stage.patchSha256)
    assert.equal(typeof stage.adopted, 'boolean')
    if (stage.adopted) retained = name
    assert(stage.hypothesis && stage.patch && stage.metric)
    assert(stage.targets.node !== '*' && stage.targets.web !== '*')
  }
  for (const h of ['node', 'web']) planned(name, h)
}
export { retained }
