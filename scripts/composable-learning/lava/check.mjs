import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { observeStructure, checkStructure } from '../structure.mjs'
import { feedback } from '../residual.mjs'
import { observeConditions } from '../conditions.mjs'
import { scan } from './reference.mjs'
import { recipe } from './recipe.mjs'
import { play, scratch, output } from './play.mjs'
const observation = {
  regions: ['steep', 'flat'].map((id, i) => ({
    id,
    where: [{ input: 'h', field: 'gradient', unit: 'm/m', [i ? 'max' : 'min']: 0.55 }],
  })),
  lights: ['diffuse', 'directional', 'studio'],
}
const policy = {
  schema: 'spatial-evaluation',
  version: 1,
  checks: ['axis', 'pitch'].map((id) => ({
    id,
    from: 'error.' + id,
    unit: 'normalized',
    max: 1,
    required: true,
  })),
}
const size = Number(process.argv[2] ?? 128)
const seed = Number(process.argv[3] ?? 29)
mkdirSync(scratch, { recursive: true })
const { surface: ref, inputs } = scan(size)
const target = await observeStructure(ref)
const probes = { options: observation, reference: await observeConditions(ref, observation) }
const compact = (s) => ({
  normalDeg: s.normalDeg,
  anisotropy: s.anisotropy,
  skewness: s.skewness,
  kurtosis: s.kurtosis,
  pitchCells: s.axes.map((a) => a.pitch?.cells ?? null),
})
console.log('target', compact(target))
const report = { size, seed, inputs, observation, target: compact(target), runs: {} }
for (const stage of ['study', 'plates', 'finish']) {
  const doc = recipe(stage, seed)
  if (seed === 29 && stage === 'finish')
    assert.deepEqual(doc, JSON.parse(readFileSync(output + '/material.json')))
  const { surface, sha256, steps } = play(doc, size)
  const heightHash = createHash('sha256').update(surface.samples.heightM).digest('hex')
  if (stage === 'finish') assert.equal(heightHash, report.runs.plates.heightHash)
  const observed = await observeStructure(surface)
  const structure = checkStructure(target, observed)
  const results = await feedback(ref, surface, policy, target, observed, undefined, probes)
  assert.equal(results.state, 'ok', results.reason)
  console.log(
    stage,
    compact(observed),
    structure.status,
    structure.checks.filter((c) => c.status !== 'pass').map((c) => c.id),
  )
  const rows = Object.fromEntries(
    results.rows.filter((r) => r.state === 'ok').map((r) => [r.id, [r.reference, r.candidate]]),
  )
  report.runs[stage] = {
    digest: doc.bundle.digest,
    sha256,
    heightHash,
    steps,
    structure: compact(observed),
    gate: structure,
    rows,
  }
}
writeFileSync(scratch + '/report-' + size + '-' + seed + '.json', JSON.stringify(report, null, 2) + '\n')
