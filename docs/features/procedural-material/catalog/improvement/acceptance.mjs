// Evaluator-only tooling. A plan or an empty directory cannot produce a passing grade.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, realpathSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, relative, isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import {
  materialConditions,
  gradeMaterialMatrix,
  gradeMaterialVotes,
  gradeMaterial,
  materialReferenceSchema,
  materialReferences,
  verifyMaterialReference,
} from '@everlight/rendering/material'
import { extractor, recompute } from './raw-score.mjs'
import { reproductionReference } from './originals.mjs'
import { targets, extras } from '../design.mjs'
import { sealedLog } from '../microstructure/evidence.mjs'

const dir = fileURLToPath(new URL('./', import.meta.url))
const digest = (b) => createHash('sha256').update(b).digest('hex')
const bytes = (name) => readFileSync(join(dir, name))
const rows = (file) =>
  file
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((s) => JSON.parse(s))
// All three evaluator CLIs (plan, split check, blind) use the same explicit
// edition switch. It changes the subject digest, never the test conditions.
const useMicrostructure = process.argv.includes('--microstructure')
const baseline = rows(bytes('../replay.jsonl').toString())
const declaration = useMicrostructure ? sealedLog('replay.jsonl.gz') : baseline
if (useMicrostructure) {
  const subjects = (rows) => rows.map(({ id, variant }) => [id, variant])
  assert.deepEqual(subjects(declaration), subjects(baseline))
  assert.notEqual(digest(JSON.stringify(declaration)), digest(JSON.stringify(baseline)))
}
const source = rows(bytes('source.jsonl').toString())
const native = rows(bytes('native-source.jsonl').toString())
assert.deepEqual(
  native.map((r) => r.id),
  source.map((r) => r.id),
)
const spectral = JSON.parse(bytes('optical-sources.json'))
const knownFiles = new Set([
  ...source.flatMap((s) =>
    Object.values(s.pins)
      .filter(Boolean)
      .map((v) => v[0]),
  ),
  ...native.flatMap((v) => (v.maskSha256 ? [v.lossless, v.maskSha256] : [v.lossless])),
  ...spectral.map((v) => v.sha256),
])
assert.ok([...knownFiles].every((v) => /^[a-f0-9]{64}$/.test(v)))
const version = 'material-acceptance-v1'
const label = z.string().trim().min(1)
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/)
const compiled = declaration.map((r) => [r.id, r.variant ?? null, r.digest, r.sample])
assert.equal(compiled.length, 972)
assert.equal(new Set(compiled.map((r) => r[0])).size, 903)
assert.equal(new Set(compiled.map((r) => JSON.stringify(r.slice(0, 2)))).size, 972)
assert.ok(declaration.every((r) => r.status === 'pass'))
export const candidate = digest(
  JSON.stringify([
    version,
    compiled,
    digest(bytes('source.jsonl')),
    digest(bytes('native-source.jsonl')),
    digest(bytes('optical-sources.json')),
    digest(bytes('../targets-878.tsv')),
    digest(bytes('../optics.ko.md')),
  ]),
)
const ph = [...new Set(targets.map((t) => t[2]))].sort()
export const families = [...ph, ...new Set(extras.map((t) => t[0]))]
export const subjects = [...ph, ...extras.map(([family, id]) => family + '/' + id)]
export const items = [...targets.map((t) => t[0]), ...extras.map((t) => t[1])]
const validation = materialConditions('development').filter((c) => [1024, 4096].includes(c.resolution))
const plans = {
  validation,
  representative: materialConditions('development'),
  holdout: materialConditions('holdout'),
  individual: materialConditions('holdout'),
}
export function plan(kind) {
  const conditions = plans[kind]
  assert.ok(Array.isArray(conditions), 'Unknown verification split')
  const names = kind === 'individual' ? items : subjects
  const expected = conditions.length * names.length
  const id = digest(JSON.stringify([candidate, kind, names, conditions]))
  return { version, candidate, kind, id, expected, subjects: names, conditions }
}

export function manifest() {
  const work = Object.fromEntries(
    Object.keys(plans).map((key) => {
      const p = plan(key)
      return [
        key,
        {
          id: p.id,
          expected: p.expected,
          subjects: p.subjects.length,
          conditions: p.conditions.length,
          received: 0,
          status: 'incomplete',
        },
      ]
    }),
  )
  return {
    version,
    candidate,
    provenance: { developmentReferences: source.length, developmentFiles: knownFiles.size },
    work,
    blind: {
      families: families.length,
      minimumPerFamily: 24,
      minimumVotes: 24 * families.length,
      minimumMean: 0.45,
      received: 0,
      status: 'incomplete',
    },
    status: 'incomplete',
  }
}

import { fileHash, fileAt } from './evidence.mjs'
export { fileHash }
const input = z.strictObject({
  subject: label,
  reference: materialReferenceSchema,
  lineage: z.array(label).min(1),
  examiner: label,
  openedAt: z.iso.datetime(),
  usedForTuning: z.literal(false),
})
const original = input.extend({ usedForTuning: z.boolean() })
const itemFamily = new Map([...targets.map((t) => [t[0], t[2]]), ...extras.map((t) => [t[1], t[0]])])
const originalById = new Map(source.map((row) => [row.id, row]))
function reproduce(subject, reference) {
  const source = reproductionReference(subject)
  for (const key of [
    'assetId',
    'origin',
    'family',
    'split',
    'sourceRevision',
    'extentM',
    'heightScale',
    'heightDatum',
    'crop',
    'rotation',
    'basis',
    'channelUnits',
    'encodings',
    'missing',
  ])
    assert.deepEqual(reference[key], source[key], 'Mismatched original ' + key)
  const files = (r) =>
    Object.fromEntries(Object.entries(r.channels).map(([name, file]) => [name, r.fileDigests[file]]))
  assert.deepEqual(files(reference), files(source), 'Changed original channel or digest')
  assert.deepEqual(
    Object.values(reference.fileDigests).sort(),
    Object.values(source.fileDigests).sort(),
    'Unexpected original file',
  )
}
const official = z.strictObject({
  plan: fingerprint,
  subject: label,
  reference: fingerprint,
  condition: label,
  device: label,
  implementation: fingerprint,
  operator: label,
  extractor: label,
  observedAt: z.iso.datetime(),
  evidence: label,
  sha256: fingerprint,
  scores: z.array(z.number().min(0).max(100).nullable()).length(7),
})
const frozen = z.strictObject({
  plan: fingerprint,
  implementation: fingerprint,
  author: label,
  tuning: z.array(label),
  evaluator: label,
  sealedAt: z.iso.datetime(),
  excludedOrigins: z.array(label),
  excludedDigests: z.array(fingerprint),
})

const familiar = () => {
  const seen = new Set(knownFiles)
  for (const row of source) {
    seen.add(row.id)
    for (const v of Object.values(row.pins)) if (v) seen.add(v[0])
  }
  for (const row of bytes('../../verification/inputs.sha256').toString().trim().split('\n'))
    seen.add(row.split(/\s+/)[0])
  return seen
}
export function checkRoster(kind, stamp, roster) {
  const p = plan(kind),
    seal = frozen.parse(stamp)
  assert.equal(seal.plan, p.id)
  const individual = kind === 'individual'
  assert.ok(![seal.author, ...seal.tuning].includes(seal.evaluator), 'The evaluator took part in tuning')
  const known = familiar()
  for (const key of [...seal.excludedOrigins, ...seal.excludedDigests]) known.add(key)
  const records = roster.map((r) => (individual ? original : input).parse(r))
  const wanted = new Set(p.subjects)
  const result = new Map()
  materialReferences(
    records.map((r) => r.reference),
    families,
  )
  for (const record of records) {
    const { subject, reference: r, lineage, openedAt, examiner } = record
    assert.equal(examiner, seal.evaluator)
    assert.ok(Date.parse(openedAt) > Date.parse(seal.sealedAt), 'Opened before the candidate was frozen')
    assert.ok(wanted.delete(subject), 'Duplicate or unknown subject ' + subject)
    assert.equal(r.family, individual ? itemFamily.get(subject) : subject.split('/')[0])
    assert.equal(r.split, individual ? 'development' : kind === 'holdout' ? 'holdout' : 'validation')
    assert.ok([r.origin, r.assetId].every((x) => x.trim() === x))
    assert.ok(
      r.extentM && r.sourceRevision && r.basis,
      'Reference needs a physical extent, revision and coordinate basis',
    )
    const tokens = new Set([r.assetId, r.origin, ...lineage, ...Object.values(r.fileDigests)])
    if (individual && originalById.has(subject)) {
      assert.equal(record.usedForTuning, true, 'Fitted Poly Haven material cannot be independent')
      reproduce(subject, r)
    } else {
      for (const token of tokens) {
        assert.ok(!known.has(token), 'Previously exposed or shared reference ' + token)
        known.add(token)
      }
    }
    result.set(subject, { ...record, key: digest(JSON.stringify([r, lineage])) })
  }
  return { seal, result, missing: [...wanted] }
}
export async function verifyRoster(root, kind, stamp, roster) {
  const checked = checkRoster(kind, stamp, roster)
  for (const { reference } of checked.result.values()) {
    const observed = {}
    for (const name of Object.keys(reference.fileDigests)) observed[name] = await fileHash(root, name)
    assert.equal(verifyMaterialReference(reference, observed).status, 'verified')
  }
  return checked
}
export async function* readJournal(path) {
  const data = createReadStream(path, { encoding: 'utf8' })
  const lines = createInterface({ input: data, crlfDelay: Infinity })
  try {
    for await (const line of lines) if (line.trim()) yield JSON.parse(line)
  } finally {
    lines.close()
    data.destroy()
  }
}
async function rawObservations(path) {
  const cells = new Map()
  for await (const cell of readJournal(path)) {
    const key = cell.subject + '@' + cell.condition
    assert.ok(!cells.has(key), 'Duplicate observation in raw file')
    cells.set(key, cell)
  }
  return cells
}
// The individual ledger can exceed the JS string length limit. Keep only the
// numeric scores in memory across subjects and stream the original journal.
export async function evaluateEvidence(root, kind, stamp, roster, submissions) {
  const p = plan(kind)
  const { seal, result, missing } = await verifyRoster(root, kind, stamp, roster)
  const bySubject = new Map(),
    hashes = new Map()
  let received = 0,
    recomputed = 0
  const wanted = new Map(p.conditions.map((r, i) => [r.id, i]))
  for await (const submission of submissions) {
    const row = official.parse(submission),
      reference = result.get(row.subject)
    assert.ok(reference && wanted.has(row.condition), 'Unexpected subject or condition')
    assert.equal(row.plan, p.id)
    assert.equal(row.reference, reference.key)
    assert.equal(row.implementation, seal.implementation)
    assert.equal(row.operator, seal.evaluator)
    assert.ok(Date.parse(row.observedAt) >= Date.parse(reference.openedAt))
    const key = row.subject + '@' + row.condition
    const index = wanted.get(row.condition)
    let table = bySubject.get(row.subject)
    if (!table) {
      table = { filled: new Uint8Array(wanted.size), scores: new Float64Array(wanted.size * 7) }
      bySubject.set(row.subject, table)
    }
    assert.ok(!table.filled[index], 'Duplicate condition ' + key)
    let bundle = hashes.get(row.evidence)
    if (!bundle) {
      if (hashes.size >= 4) hashes.delete(hashes.keys().next().value)
      // Hash the original file including line endings. An observation remains
      // attached to its own unmodified channel and image files.
      const path = fileAt(root, row.evidence)
      bundle = { sha256: await fileHash(root, row.evidence), cells: await rawObservations(path) }
      hashes.set(row.evidence, bundle)
    }
    assert.equal(row.sha256, bundle.sha256, 'Changed evidence ' + key)
    const raw = bundle.cells.get(key)
    assert.ok(raw, 'Missing source observation ' + key)
    for (const [k, v] of Object.entries(row))
      if (!['sha256', 'evidence'].includes(k)) assert.deepEqual(raw[k], v, 'Raw evidence mismatch ' + k)
    for (const name of ['capture', 'control']) {
      const proof = z.strictObject({ file: label, digest: fingerprint }).parse(raw[name])
      assert.equal(await fileHash(root, proof.file), proof.digest, 'Changed ' + name + ' ' + key)
    }
    let verified = Array(7).fill(null)
    if (row.extractor === extractor) {
      verified = recompute(root, raw, p.conditions[index], {
        ...row,
        extentM: reference.reference.extentM,
      }).scores
      recomputed++
    }
    for (const [i, score] of verified.entries()) table.scores[7 * index + i] = score ?? Number.NaN
    table.filled[index] = 1
    received++
  }
  const reports = p.subjects.map((subject) => {
    const table = bySubject.get(subject)
    if (!table) return { subject, received: 0, pending: 'all', status: 'incomplete' }
    const pending = [],
      obs = []
    p.conditions.forEach(({ id }, index) => {
      if (!table.filled[index]) {
        pending.push(id)
        return
      }
      const scores = Array.from(table.scores.subarray(7 * index, 7 * (index + 1)), (v) =>
        Number.isNaN(v) ? null : v,
      )
      obs.push({ id, grade: gradeMaterial(scores) })
    })
    const matrix = gradeMaterialMatrix(p.conditions, obs)
    return { subject, received: obs.length, pending, ...matrix }
  })
  const status = ['invalid', 'incomplete', 'fail', 'pass'].find((s) =>
    reports.some((r) => r.status === s),
  )
  return {
    status,
    plan: p.id,
    expected: p.expected,
    missingReferences: missing,
    received,
    recomputed,
    unverified: received - recomputed,
    reports,
  }
}
const main = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (main) {
  const [cmd = 'plan', destination] = process.argv.slice(2).filter((arg) => arg !== '--microstructure')
  if (cmd === 'plan') {
    console.log(JSON.stringify(manifest(), null, 2))
    if (destination) {
      mkdirSync(destination, { recursive: true })
      for (const kind of Object.keys(plans))
        writeFileSync(join(destination, kind + '.json'), JSON.stringify(plan(kind)) + '\n', {
          flag: 'wx',
        })
    }
  } else {
    assert.ok(['validation', 'representative', 'holdout', 'individual'].includes(cmd) && destination)
    const read = (name) => readFileSync(fileAt(destination, name), 'utf8')
    const report = await evaluateEvidence(
      destination,
      cmd,
      JSON.parse(read('seal.json')),
      rows(read('references.jsonl')),
      readJournal(fileAt(destination, 'measurements.jsonl')),
    )
    console.log(JSON.stringify(report))
    if (report.status !== 'pass') process.exitCode = 1
  }
}
