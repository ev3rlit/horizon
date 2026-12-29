import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyMaterialCalibration, type MaterialSampleSet } from '@everlight/rendering/material'
import { tileValues, describe, evaluate, observe } from './observations.mts'
import { catalogEntries } from '../../../../../examples/rendering/materials/catalog/entries'
import { rows } from '../audit.mjs'
import { lobe } from './light.mjs'
import { lines, readCandidate, readReference, read } from './reference.mjs'
import { fitFinish } from './fit.mts'

const [root, part, count, stage, ...selected] = process.argv.slice(2)
const params = Map.groupBy(lines('../measurements.jsonl'), (r) => r.id)
const before = new Map(lines('../normal-observations.jsonl').map((r) => [r.id, r]))
const source = new Map(rows.map((r) => [r.asset_id, r]))
const out = join(root, 'score', stage)
mkdirSync(out, { recursive: true })
let done = 0
for (const [i, e] of catalogEntries.entries()) {
  const id = e.id
  if (i % Number(count) !== Number(part) || (selected.length && !selected.includes(id))) continue
  assert.ok(e.extentM)
  if (e.family.startsWith('X')) {
    const { meta, tile } = readCandidate(root, stage, id),
      { set, alpha, ao } = tileValues(tile, e.extentM)
    writeFileSync(
      join(out, id + '.json'),
      JSON.stringify({
        id,
        stage,
        digest: meta.digest,
        generated: describe(set, alpha, ao),
        status: 'incomplete',
        reasons: ['independent.reference'],
      }) + '\n',
    )
    continue
  }
  const { set: ref, ao, alpha: mask, unitHeight, evidence } = readReference(root, source.get(id))
  const { meta, tile, small } = readCandidate(root, stage, id)
  assert.deepEqual(e.extentM, meta.extentM)
  const candidate = tileValues(tile, e.extentM)
  const raw = candidate.set
  const observed = describe(ref, mask, ao)
  if (observed.angleDeg?.[2] != null && !evidence.jpegNegative)
    assert.ok(Math.abs(observed.angleDeg[2] - before.get(id)!.angleDeg[2]) < 0.00002, id)
  const maps = params.get(id)!
  const base = maps.find((x) => x.key === evidence.colorKey)
  const target = [...base.palette[1], maps.find((x) => x.key === 'Rough').roughness]
  const fine = tileValues(small, e.extentM)
  const fit =
    stage === 'A' || stage === 'structure'
      ? fitFinish(ref, raw, fine.set, fine.alpha, target)
      : undefined
  const ablations =
    stage === 'structure'
      ? [
          ['C0', read(join(root, 'score', 'A', id + '.json')).fit],
          ['C1', fit],
        ]
      : stage === 'A'
        ? [['B', fit]]
        : []
  const compare = (x: MaterialSampleSet) => evaluate(ref, x, candidate.alpha, mask)
  const profiles: Record<string, unknown> = {}
  for (const [name, calibration] of ablations) {
    const result = applyMaterialCalibration(raw, calibration)
    assert.equal(result.heightM, raw.heightM)
    assert.equal(result.normal, raw.normal)
    const report = compare(result)
    profiles[String(name)] = { scores: report.scores, emss: report.emss, sphere: report.sphere }
  }
  const scan = observe(candidate, ref, tile, unitHeight, mask)
  const result = {
    id,
    stage,
    digest: meta.digest,
    raw: meta.sha256,
    reference: observed,
    generated: scan.generated,
    basis: ref.heightM ? 'author-m' : unitHeight ? 'relative' : 'luminance',
    shape: scan.shape,
    morph: scan.morph,
    lobe: e.metric === 'lobe' ? [lobe(ref), lobe(raw)] : undefined,
    measurement: scan.measurement,
    profiles,
    fit,
  }
  writeFileSync(join(out, id + '.json'), JSON.stringify(result) + '\n')
  if (stage === 'A') writeFileSync(join(out, id + '.source'), JSON.stringify(evidence) + '\n')
  if (++done % 20 === 0) console.log(done, id)
}
