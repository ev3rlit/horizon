// Close this round only after both API re-bakes, a second spectrum bake,
// the editor replay, and the installed package test have completed.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { archives } from './archive.mjs'
import { auditCandidates, auditGrid, auditRelease } from './proof.mjs'
import { store } from './evidence.mjs'
import { observers, verifyObservers } from './observers.mjs'
import { index } from './prior.mjs'
import { auditLarge } from './large.mjs'
import { auditEdits } from './axes-proof.mjs'
import { auditGeometry, patternCard } from './geometry.mjs'
import { auditVariations, identityStudy } from './variations.mjs'
import { verifyColor } from './swatch.mjs'
import { review, measure, scorecard } from './review.mjs'

export function verify(evidence, pins) {
  const { high, low, bands, after, chosen } = evidence
  const candidates = auditCandidates(evidence)
  auditGrid(evidence)
  const publication = auditRelease(evidence)
  const inspection = auditLarge(evidence)
  const controls = auditEdits(evidence)
  const swatches = verifyColor(evidence)
  const variations = auditVariations(evidence)
  const individual = identityStudy(low)
  const patterns = auditGeometry(evidence, pins.geometry)
  const detail = review(high, low, bands, index(after.signatures), chosen)
  for (const [i, row] of detail.entries()) {
    row.pattern = patternCard(evidence.patterns[i], evidence.features.get(row.id))
    row.seedPasses = evidence.random[i].samples.filter((v) => v.status === 'pass').length
    const record = evidence.tests.get(row.id)
    if (record) row.vetoes = record.swatches.length - 1
  }
  const quality = measure(high, low, detail)
  assert.deepEqual(quality.all.simultaneous.lost, [])
  const reports = ['webgpu', 'webgl2', 'coarse']
  for (const k of reports) assert.deepEqual(quality.all[k].lost, [], 'recheck ' + k)
  for (const key of ['luma', 'normal']) {
    assert.equal(quality.all[key].distributionTV.up, 0, key + ' energy distribution')
  }
  assert.equal(quality.group.control.changed, 0)
  return {
    detail,
    publication,
    candidates,
    quality,
    inspection,
    controls,
    patterns,
    swatches,
    variations,
    individual,
  }
}
export function result({ candidates, quality, publication, inspection, controls }) {
  const { all } = quality
  return {
    revision: publication.revision,
    stages: candidates.changedProposals,
    charged: candidates.submitted,
    remaining: candidates.remaining,
    count: quality.grid.count,
    jobs: quality.grid.jobs,
    changed: all.changed,
    simultaneous: [all.simultaneous.before, all.simultaneous.after],
    improvedBoth: all.simultaneous.improvedBoth,
    lower128: all.simultaneous.lower128,
    passed: Object.fromEntries(
      ['webgpu', 'webgl2', 'coarse'].map((k) => [k, [all[k].old, all[k].current]]),
    ),
    median: [all.webgpu.emss.before.median, all.webgpu.emss.after.median],
    disagreements: quality.grid.statusDifferences.length,
    sphere2kDiagnostic: inspection.polyHaven.all,
    independentEdits: [controls.webgpu.exact, controls.webgl2.exact],
    noIndependentAcceptance: true,
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [root, action] = process.argv.slice(2)
  const create = action === 'freeze'
  assert.ok(root && (create || !action))
  const evidence = archives(root, create)
  const pins = await observers()
  verifyObservers(pins, evidence)
  const { detail, ...out } = verify(evidence, pins)
  evidence.commit()
  const summary = result(out)
  const certificates = {
    ...evidence.certificates,
    'scorecard.tsv': store('scorecard.tsv', scorecard(detail), create),
  }
  store('report.json', JSON.stringify({ summary, ...out, pins, certificates }, null, 2) + '\n', create)
  console.log(JSON.stringify(summary, null, 2))
}
