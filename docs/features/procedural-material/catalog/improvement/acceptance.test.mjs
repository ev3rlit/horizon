import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { candidate, families, plan, manifest, evaluateEvidence, checkRoster } from './acceptance.mjs'
import { reproductionReference } from './originals.mjs'
import { compareMaterial } from '@everlight/rendering/material'
import { checkSplits } from './splits.mjs'
import { extractor, recompute } from './raw-score.mjs'
import { blindControl } from './blind.mjs'
const hash = (v) => createHash('sha256').update(v).digest('hex')
const validation = plan('validation')
const stamp = {
  plan: validation.id,
  implementation: hash('fake-build'),
  author: 'test-author',
  tuning: ['test-artist'],
  evaluator: 'test-reader',
  sealedAt: '2025-02-03T12:00:00Z',
  excludedOrigins: [],
  excludedDigests: [],
}
const ref = {
  subject: 'F01',
  lineage: ['test-fountain'],
  examiner: 'test-reader',
  usedForTuning: false,
  openedAt: '2025-02-03T13:00:00Z',
  reference: {
    assetId: 'test-ref',
    origin: 'test-fountain',
    sourceURL: 'https://example.org/test',
    sourceRevision: 'test-only',
    fileDigests: { 'test.bin': hash('fixture') },
    license: 'exercise',
    credit: 'unit test',
    split: 'validation',
    family: 'F01',
    extentM: [1, 1],
    crop: [0, 0, 4, 4],
    rotation: 0,
    basis: 'uv',
    channels: { height: 'test.bin' },
    channelUnits: { height: 'm' },
    encodings: { height: 'linear' },
    heightDatum: 'base',
    heightScale: 0.01,
    confidence: { height: 1 },
    missing: {},
  },
}
test('the 04 and 05 ledgers count requests separately and never infer any received votes', () => {
  const m = manifest()
  assert.deepEqual(m, JSON.parse(readFileSync(new URL('./gates.json', import.meta.url), 'utf8')))
  assert.equal(m.work.validation.expected, 51840)
  assert.equal(m.work.individual.expected, 1625400)
  assert.equal(m.work.representative.expected + m.work.holdout.expected, 259200)
  assert.equal(m.blind.minimumVotes, 1272)
  assert.equal(m.blind.received, 0)
  assert.equal(m.status, 'incomplete')
  assert.deepEqual([...new Set(validation.conditions.map((c) => c.resolution))], [1024, 4096])
  assert.equal(new Set(validation.conditions.map((c) => c.id)).size, 720)
  assert.ok(plan('holdout').conditions.every((c) => c.seed >= 101 && c.seed <= 105))
})
test('prior work, re-encoded lineage, exposed files and tuning participation cannot enter validation', () => {
  const roster = (r = ref, s = stamp) => checkRoster('validation', s, [r])
  assert.equal(roster().missing.length, 71)
  assert.throws(() => roster({ ...ref, lineage: ['moon_track_02'] }))
  assert.throws(() => roster(ref, { ...stamp, excludedDigests: [hash('fixture')] }))
  assert.throws(() => roster({ ...ref, openedAt: stamp.sealedAt }))
  assert.throws(() => roster(ref, { ...stamp, author: stamp.evaluator }))
  assert.throws(() => roster({ ...ref, usedForTuning: true }))
  assert.throws(() => roster({ ...ref, reference: { ...ref.reference, split: 'holdout' } }))
  assert.throws(() => checkRoster('validation', stamp, [ref, ref]))
})
test('one valid cell stays incomplete and damaged captures or modified scores cannot be reused', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'material-gate-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, s) => writeFileSync(join(root, file), s)
  put('test.bin', 'fixture')
  put('out.bin', 'image')
  const key = checkRoster('validation', stamp, [ref]).result.get('F01').key
  const item = {
    plan: stamp.plan,
    subject: 'F01',
    condition: validation.conditions[0].id,
    reference: key,
    implementation: stamp.implementation,
    device: 'test-device',
    extractor: 'test-metrics',
    operator: stamp.evaluator,
    observedAt: '2025-02-04T01:00:00Z',
    scores: [88, 81, 96, 69, 99, 96, 93],
  }
  const raw = JSON.stringify({
    ...item,
    capture: { file: 'out.bin', digest: hash('image') },
    control: { file: 'test.bin', digest: hash('fixture') },
  })
  put('raw.jsonl', raw)
  const row = { ...item, evidence: 'raw.jsonl', sha256: hash(raw) }
  const check = (...data) => evaluateEvidence(root, 'validation', stamp, [ref], data)
  const report = await check(row)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.reports[0].pending.length, 719)
  assert.equal(report.unverified, 1)
  assert.equal(report.recomputed, 0)
  await assert.rejects(check(row, row), /Duplicate condition/)
  await assert.rejects(check({ ...row, scores: Array(7).fill(100) }), /Raw evidence/)
  await assert.rejects(check({ ...row, condition: 'unexpected' }))
  put('out.bin', 'damaged')
  await assert.rejects(check(row), /Changed capture/)
  put('test.bin', 'damaged')
  await assert.rejects(check(row))
})
test('one masked trial per family and independent reviewer, rejecting duplicates and partial playback', () => {
  const seen = ['webgpuStill', 'webgpuMotion', 'webgl2Still', 'webgl2Motion']
  const media = (key) =>
    Object.fromEntries(
      seen.map((k) => [
        k,
        { file: key + k + (k.endsWith('Motion') ? '.mp4' : '.png'), digest: hash(key + k) },
      ]),
    )
  const input = {
    candidate,
    seed: 'test-seed',
    reviewers: ['reviewer1', 'reviewer2', 'artist', 'author'].map((reviewer) => ({
      reviewer,
      author: reviewer === 'author',
      usedForTuning: reviewer === 'artist',
    })),
    materials: families.map((family) => ({
      family,
      generated: media('candidate' + family),
      reference: media('original' + family),
    })),
  }
  const { score, packets } = blindControl(input)
  assert.equal(packets.length, 2)
  assert.equal(packets[0].trials.length, 53)
  assert.deepEqual(packets, blindControl(input).packets)
  assert.notDeepEqual(packets[0].trials, packets[1].trials)
  assert.doesNotMatch(
    JSON.stringify(packets),
    /original|candidate|generated|reference|reviewer1|reviewer2/,
  )
  const vote = { reviewer: packets[0].reviewer, id: packets[0].trials[0].id, choice: 'equal', seen }
  const result = score([vote])
  assert.equal(result.status, 'incomplete')
  assert.equal(Object.values(result.reports).filter((r) => r.n === 1 && r.mean === 0.5).length, 1)
  assert.throws(() => score([vote, vote]))
  assert.throws(() => score([{ ...vote, reviewer: packets[1].reviewer }]))
  assert.throws(() => score([{ ...vote, seen: seen.slice(0, -1) }]))
})

test('the original ledger accepts all 878 pinned sources as fitted and rejects role swaps and leaks into validation', () => {
  const individual = plan('individual')
  const seal = { ...stamp, plan: individual.id }
  const originals = individual.subjects.slice(0, 878).map((id) => ({
    ...ref,
    subject: id,
    usedForTuning: true,
    lineage: [id],
    reference: reproductionReference(id),
  }))
  const checked = checkRoster('individual', seal, originals)
  assert.equal(checked.result.size, 878)
  assert.equal(checked.missing.length, 25)
  const first = originals[0],
    r = first.reference
  assert.throws(() => checkRoster('individual', seal, [{ ...first, usedForTuning: false }]))
  const swapped = { ...r.channels, color: r.channels.normal, normal: r.channels.color }
  assert.throws(
    () => checkRoster('individual', seal, [{ ...first, reference: { ...r, channels: swapped } }]),
    /channel/,
  )
  assert.throws(() =>
    checkRoster('individual', seal, [{ ...first, reference: { ...r, extentM: [4, 5] } }]),
  )
  const leaked = {
    ...ref,
    reference: { ...ref.reference, fileDigests: { 'test.bin': r.fileDigests[r.channels.normal] } },
  }
  assert.throws(() => checkRoster('validation', stamp, [leaked]), /exposed/)
})

test('a different crop or format cannot be shared across validation and holdout', () => {
  const entry = (kind, batch = ref) => ({ stamp: { ...stamp, plan: plan(kind).id }, roster: [batch] })
  const joint = { validation: entry('validation'), representative: entry('representative') }
  assert.equal(checkSplits(joint).status, 'incomplete')
  const swapped = {
    ...ref,
    lineage: ['different-file'],
    reference: { ...ref.reference, split: 'holdout', assetId: 'new', origin: 'new' },
  }
  assert.throws(() => checkSplits({ ...joint, holdout: entry('holdout', swapped) }), /Overlapping/)
  const clean = {
    ...swapped,
    reference: { ...swapped.reference, fileDigests: { 'test.bin': hash('new-file') } },
  }
  assert.equal(checkSplits({ ...joint, holdout: entry('holdout', clean) }).status, 'incomplete')
  assert.throws(
    () => checkSplits({ ...joint, holdout: entry('holdout', { ...clean, lineage: ref.lineage }) }),
    /Overlapping/,
  )
  assert.throws(
    () =>
      checkSplits({
        ...joint,
        representative: entry('representative', { ...ref, lineage: ['changed'] }),
      }),
    /Overlapping/,
  )
})
test('the examiner recomputes the score from linked float samples and rejects relabelled or damaged evidence', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'material-raw-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (file, bytes) => {
    writeFileSync(join(root, file), bytes)
    return { file, digest: hash(bytes) }
  }
  const condition = { ...validation.conditions[0], id: 'fixture', resolution: 16 }
  const width = 16,
    height = 16,
    n = width * height
  const band = (fn) => Float32Array.from({ length: n }, (_, i) => fn(i))
  const rgb = (fn) => Float32Array.from({ length: 3 * n }, (_, i) => fn(i))
  const make = (shift) => ({
    width,
    height,
    extentM: [1, 1],
    resolutionM: 1e-6,
    color: rgb((i) => 0.2 + (i % 7) * 0.03 + shift),
    normal: rgb((i) => Number(i % 3 === 2)),
    roughness: band((i) => 0.4 + shift + (i % 12) * 0.02),
    heightM: band((i) => (i % 19) * 0.001),
    metallic: band((i) => 0.1),
    captures: {
      width,
      height,
      light: condition.light,
      diffuse: rgb((i) => 0.2 + shift),
      directional: rgb((i) => 0.3),
      hdri: rgb((i) => 0.1),
    },
  })
  const control = make(0),
    capture = make(0.08)
  const scores = compareMaterial(control, capture).scores
  const meta = {
    subject: 'F01',
    device: 'test',
    reference: hash('reference'),
    implementation: stamp.implementation,
  }
  const binding = { ...meta, extentM: [1, 1], scores }
  function save(role, set) {
    const encode = (v, key) =>
      v instanceof Float32Array
        ? put(role + '-' + key + '.f32', Buffer.from(v.buffer))
        : Array.isArray(v) || typeof v !== 'object'
          ? v
          : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x, k)]))
    const value = { ...encode(set, ''), ...meta, role, format: extractor, condition }
    delete value.captures.light
    return put(role + '.json', JSON.stringify(value))
  }
  const proof = { capture: save('capture', capture), control: save('control', control) }
  assert.equal(scores.length, 7)
  assert.ok(scores.every(Number.isFinite))
  assert.deepEqual(recompute(root, proof, condition, binding).scores, scores)
  assert.throws(() => recompute(root, proof, { ...condition, api: 'webgl2' }, binding))
  assert.throws(
    () => recompute(root, proof, condition, { ...binding, scores: Array(7).fill(100) }),
    /disagree/,
  )
  put('capture-color.f32', Buffer.alloc(n * 3 * 4))
  assert.throws(() => recompute(root, proof, condition, binding), /Modified raw plane/)
})
