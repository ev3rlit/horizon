// Verify the proposed 04 development inputs. Never evaluate a candidate, mutate a ledger or open holdouts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { materialPrimitives, packMaterialGraph } from '@everlight/rendering/material'
import { referenceFixture } from './reference.mjs'
const raw = readFileSync(new URL('./pilot.json', import.meta.url))
const plan = JSON.parse(raw)
assert.equal(plan.stage, 'preflight-only')
assert.deepEqual(plan.ledger, {
  runsStarted: 0,
  candidateEvaluations: 0,
  charges: null,
  startAuthorized: false,
})
const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
const neutral = packMaterialGraph(plan.initial, host)
assert.equal(neutral.digest, '0e5jgr61hs20topqftj0l8')
assert.deepEqual(
  neutral.host.map(({ use, revision }) => [use, revision]),
  ['finish@1', 'noise@1', 'room@1', 'smooth@1', 'surface@1'].map((use) => [use, '1']),
)
const diagnostics = readFileSync('docs/features/procedural-material/catalog/diagnostics.tsv', 'utf8')
  .split('\n')
  .map((r) => r.split('\t'))
const receipts = plan.assets.map(([group, id, revision, structure, independent]) => {
  const [name, metric, review] = diagnostics.find((row) => row[0] === id)
  assert.deepEqual([name, metric, review], [id, structure, '-'])
  assert.notEqual(independent, structure)
  const { commit, bytes, set } = referenceFixture(id)
  assert.equal(commit, revision)
  assert.ok(set.metallic)
  return { group, id, commit, bytes, extentM: set.extentM }
})
assert.equal(new Set(receipts.map((r) => r.commit)).size, 6)
assert.equal(new Set(receipts.map((r) => r.group)).size, 6)
assert.equal(receipts.length * plan.proposalSeeds.length * 3, plan.limits.runsPerRound)
const { runsPerRound, maxRounds, maxTriesPerRun, maxRuns, maxTries } = plan.limits
assert.equal(runsPerRound * maxRounds, maxRuns)
assert.equal(maxRuns * maxTriesPerRun, maxTries)
console.log(
  JSON.stringify({
    status: 'not-started',
    manifest: createHash('sha256').update(raw).digest('hex'),
    initial: neutral.digest,
    host: neutral.host,
    receipts,
    remaining: { runs: maxRuns, tries: maxTries },
    missing: plan.requiredBeforeStart,
  }),
)
