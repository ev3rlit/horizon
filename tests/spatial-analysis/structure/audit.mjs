// Reconstruct every edit, receipt, public reply and decision without re-running a trial or reading a reference.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root, parent, read, json, plan, runs, events, sha, ledger } from './plan.mjs'
import { hash, pilot, initial, manifest } from '../dev04/surface.mjs'
import { discover } from '../../../scripts/composable-learning/material.mjs'
import { limits, survey } from '../../../scripts/composable-learning/structure.mjs'
import { transition, feedback, guide, guideIR, wire } from './protocol.mjs'
import { compare, declaration } from './score.mjs'

const fingerprint = (x) => hash(JSON.stringify(x))
const staged = new Set(['open', 'sketch', 'finish'])
export function save(name, value) {
  const path = join(root, name + '.json')
  if (!existsSync(path) && process.argv.includes('--record')) json(path, value)
  assert.deepEqual(read(path), JSON.parse(JSON.stringify(value)), name)
}
export function audit() {
  const p = plan(),
    log = events()
  assert.deepEqual(p.runs, runs())
  assert.deepEqual([p.thresholds, p.guide, p.guideIR], [limits, guide, guideIR])
  assert.deepEqual([p.initial, p.manifest, p.shared], [initial, manifest, pilot.limits])
  assert.equal(p.requestSHA, fingerprint(survey))
  assert.deepEqual(read(join(root, 'profile.json')), survey)
  assert.equal(p.paletteSHA, fingerprint(Object.keys(discover()).map(discover)))
  assert.deepEqual([p.proposal, p.evaluation, p.size], [401, 101, 128])
  assert.deepEqual(p.limits, { runs: 24, candidates: 96, perRun: 4 })
  assert.equal(log[0].event, 'registered')
  assert.equal(log[0].parent, p.opening.ledgerSHA)
  const starts = log.filter((e) => e.event === 'start')
  assert.deepEqual(
    starts.map((e) => e.run),
    p.runs.map((r) => r.run),
  )
  assert.equal(new Set(starts.map((e) => e.actor)).size, 6)
  assert.ok(log.slice(1).every((e) => starts.some((s) => s.run === e.run)))
  const reserves = log.filter((e) => e.event === 'reserve')
  const runsTotal = starts.length + p.opening.runs,
    candidatesTotal = reserves.length + p.opening.candidates
  assert.ok(runsTotal <= p.limits.runs && candidatesTotal <= p.limits.candidates)
  if (process.argv.includes('--record')) mkdirSync(join(root, 'ir'), { recursive: true })
  const summary = []
  for (const row of p.runs) {
    const { id, run, parentRun } = row
    const hist = log.filter((e) => e.run === run)
    assert.equal(hist[0].event, 'start')
    assert.equal(hist.at(-1).event, 'close')
    for (const [key, v] of Object.entries(row)) assert.equal(hist[0][key], v)
    const folder = join(root, 'results', run)
    const { target, extentM } = read(join(folder, 'target.json'))
    const old = read(join(parent, 'results', parentRun, '1.json'))
    assert.deepEqual(old.extentM, extentM)
    const attempts = []
    let current, edit, lastDoc, reply
    for (const [i, e] of hist.entries()) {
      if (!i || e.event === 'invalid') continue
      if (e.event === 'deliver') {
        assert.equal(hist[i - 1].event, 'reserve')
        assert.ok(e.ms > 0)
        assert.equal(e.seq, edit.seq)
        assert.equal(e.stage, edit.action.op)
        const receipt = read(join(folder, e.seq + '.json'))
        assert.equal(fingerprint(receipt), e.receipt)
        assert.equal(receipt.target, fingerprint(target))
        assert.deepEqual(
          [receipt.run, receipt.seq, receipt.stage, receipt.extentM],
          [run, e.seq, e.stage, extentM],
        )
        for (const kind of ['proposal', 'evaluation']) {
          const doc = declaration(edit, p[kind], extentM)
          const check = receipt[kind]
          assert.equal(check.digest, doc.bundle.digest)
          assert.equal(check.document, fingerprint(doc))
          assert.equal(check.bytes, 1048576)
          if (e.seq === 1) assert.equal(check.sha256, old[kind].sha256)
          if (kind === 'evaluation') lastDoc = doc
        }
        reply = feedback(e.stage, e.seq, target, receipt.proposal.observation)
        assert.equal(hash(wire(reply)), e.reply)
        assert.equal(reply.gate.status, e.status)
        const review = compare(target, receipt.evaluation.observation, row)
        current = {
          seq: e.seq,
          stage: e.stage,
          proposal: e.status,
          evaluation: review.structure.status,
          diagnostics: review.structure.checks.filter((x) => x.status !== 'pass').map((x) => x.id),
          errors: review.errors,
          spanError: review.spanError,
        }
        attempts.push(current)
      } else {
        edit = transition(hist.slice(0, i), e.action)
        if (e.event === 'reserve') {
          assert.equal(hist[i + 1].event, 'deliver')
          assert.equal(edit.seq, e.seq)
          assert.equal(e.revision, row.revision)
          assert.equal(e.action.op, e.stage)
          assert.ok(staged.has(e.stage))
        } else {
          assert.equal(e.event, e.action.op)
          assert.equal(hash(wire(edit.reply)), e.reply)
        }
      }
    }
    assert.ok(current && attempts.length >= 3 && attempts.length <= p.limits.perRun)
    assert.equal(hist.filter((x) => x.event === 'hypothesis').length, 1)
    assert.ok(hist.some((x) => x.event === 'inspect'))
    const decision = hist.at(-1).action.decision
    const passed = decision === 'keep' && current.stage === 'finish' && current.evaluation === 'pass'
    const body = lastDoc.bundle.graph.source.program.compose[1].options.body.compose
    save('ir/' + run, lastDoc)
    const locked = hist.filter((e) => e.event === 'reserve' && e.stage === 'sketch').at(-1).action.shape
    const skeleton = declaration({ shape: locked }, p.evaluation, extentM)
    const original = skeleton.bundle.graph.source.program.compose[1].options.body.compose
    assert.deepEqual(body.slice(0, original.length - 1), original.slice(0, -1))
    assert.deepEqual(body.at(-1).options.relief, original.at(-1).options.relief)
    const functions = [...new Set(original.slice(0, -1).map((n) => n.use))]
    summary.push({ run, id, parentRun, choice: current.seq, decision, passed, functions, attempts })
  }
  const wins = summary.filter((x) => x.passed).map((x) => x.id)
  const ordered = ['brown_planks_03', 'brick_4']
  const allOrdered = ordered.every((id) => wins.includes(id))
  const anyIrregular = wins.some((id) => !ordered.includes(id))
  const result = {
    ledgerSHA: sha(ledger),
    runs: starts.length,
    candidates: reserves.length,
    invalid: log.filter((e) => e.event === 'invalid').length,
    cumulative: { runs: runsTotal, candidates: candidatesTotal, charges: null, tokens: null },
    remaining: {
      development: [p.limits.runs - runsTotal, p.limits.candidates - candidatesTotal],
      shared: [p.shared.maxRuns - runsTotal, p.shared.maxTries - candidatesTotal],
    },
    wins,
    allOrdered,
    anyIrregular,
    summary,
  }
  save('summary', result)
  return result
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { summary, ...totals } = audit()
  console.log(totals)
  for (const r of summary)
    console.log(
      r.run,
      r.decision,
      r.functions.join(' '),
      r.attempts.map((a) => a.proposal + '/' + a.evaluation + ' ' + a.diagnostics.join(',')),
    )
}
