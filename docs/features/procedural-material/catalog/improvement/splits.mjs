// Independent reviewer only. Run at final intake, once the four disjoint
// ledgers are available. This never locates or opens a sealed input by itself.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { candidate, checkRoster, verifyRoster } from './acceptance.mjs'
import { fileAt } from './evidence.mjs'
const phases = ['individual', 'validation', 'representative', 'holdout']

export function checkSplits(batches) {
  const tokens = new Map(),
    approved = new Map()
  const missing = {}
  let implementation
  for (const phase of phases) {
    const batch = batches[phase]
    if (!batch) {
      missing[phase] = 'all'
      continue
    }
    const { result, missing: pending, seal } = checkRoster(phase, batch.stamp, batch.roster)
    if (pending.length) missing[phase] = pending
    implementation ??= seal.implementation
    assert.equal(implementation, seal.implementation, 'Mixed builds')
    for (const [subject, { reference: r, key, lineage }] of result) {
      // A representative 05 observation may share an actual validation specimen
      // for the same subject. It must then refer to exactly the same source.
      if (phase === 'validation') approved.set(subject, key)
      const shared = phase === 'representative' && key === approved.get(subject)
      const tags = new Set([r.assetId, r.origin, ...lineage, ...Object.values(r.fileDigests)])
      for (const token of tags) {
        const seen = tokens.get(token)
        if (seen) {
          if (phase === 'individual' && seen.phase === 'individual') continue
          assert.ok(
            shared && seen.phase === 'validation' && seen.subject === subject && seen.key === key,
            'Overlapping reference families ' +
              seen.phase +
              '/' +
              seen.subject +
              ' and ' +
              phase +
              '/' +
              subject,
          )
        } else tokens.set(token, { phase, subject, key })
      }
    }
  }
  return {
    candidate,
    implementation,
    tokens: tokens.size,
    missing,
    status: Object.keys(missing).length ? 'incomplete' : 'disjoint',
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const directory = process.argv[2]
  assert.ok(directory)
  const batches = {}
  for (const phase of phases) {
    const base = fileAt(directory, phase)
    const read = (name) => readFileSync(fileAt(base, name), 'utf8')
    const stamp = JSON.parse(read('seal.json'))
    const roster = read('references.jsonl')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((s) => JSON.parse(s))
    await verifyRoster(base, phase, stamp, roster)
    batches[phase] = { stamp, roster }
  }
  const proof = checkSplits(batches)
  console.log(JSON.stringify(proof))
  if (proof.status !== 'disjoint') process.exitCode = 1
}
