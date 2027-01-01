// One short-lived evaluator per request. The producer is sent only the response of this endpoint.
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { serialize, deserialize } from 'node:v8'
import { readFileSync, writeFileSync, mkdirSync, rmdirSync } from 'node:fs'
import { root, scratch, read, json, events, record, files } from './plan.mjs'
import { hash, defaults, controls, document, bake } from './surface.mjs'
import { observe, rows } from './observe.mjs'
import { board } from './rig.mjs'
import { referenceFixture } from '../reference.mjs'

export function transition(arm, hist, action, limit = 4) {
  const last = hist.at(-1)
  assert.ok(last && last.event !== 'close')
  const tried = hist.filter((e) => e.event === 'reserve')
  const delivered = hist.filter((e) => e.event === 'deliver')
  if (last.event === 'start') {
    assert.deepEqual(action, { op: 'open' })
    return { op: 'sample', seq: 1, params: defaults }
  }
  if (last.event === 'freeze') {
    assert.ok(arm === 'C' && ['keep', 'reject'].includes(action.op))
    return { op: 'close', seq: last.seq, decision: action.op }
  }
  assert.equal(last.event, 'deliver')
  assert.equal(delivered.length, tried.length)
  assert.ok(arm !== 'C' || !hist.some((e) => e.event === 'freeze'))
  if (action.op === 'edit') {
    assert.ok(tried.length < limit)
    const params = controls.parse(action.params)
    return { op: 'sample', seq: tried.length + 1, params }
  }
  assert.ok(tried.length >= 2 && delivered.some((e) => e.seq === action.pick))
  if (arm === 'C') {
    assert.equal(action.op, 'freeze')
    return { op: 'freeze', seq: action.pick }
  }
  assert.equal(action.op, 'choose')
  return { op: 'close', seq: action.pick, decision: 'keep' }
}
const publicGuide = {
  method:
    'Goal: reproduce the target spatial texture with procedural relief and roughly match its appearance. You decide the edits and selection. Candidate 1 is neutral. Test 1-3 edits then select. Each edit is a complete parameter set; omitted keys reset to neutral.',
  defaults,
  ports:
    'sizeM .002..5m, octaves 1..8, gain 0..1, basis simplex/value/gradient -> fBm -> smooth(-spread,+spread), spread .05..3. depthM .00001..1 multiplies relief. dark/light: linear RGB at low/high relief. roughness 0..1. stretch .05..20 enlarges features along local X; before scaling, coordinates rotate by angle (-180..180 degrees, Cartesian Y up). Optional brick:{widthM,heightM,shift,mortarM,mix} blends a running-bond mask into relief. Dimensions .002..5 m, shift and mix 0..1, mortarM .0002..0.1 m.',
  edit: '{"op":"edit","params":{...},"note":"관측한 차이, 수정할 포트와 예상 방향"}',
  finish:
    'A/B {"op":"choose","pick":2,"note":"선정 근거"}. C {"op":"freeze","pick":2,"note":"선정 근거"} then only {"op":"keep","note":"시각 근거"} or {"op":"reject","note":"시각 근거"}. One board means reference top, candidate bottom, diffuse / oblique / studio sphere. No edits after freeze.',
}
export function present(arm, mode, data) {
  if (mode === 'freeze') {
    assert.equal(arm, 'C')
    return { board: data.board }
  }
  assert.equal(mode, 'sample')
  if (arm === 'A') return { board: data.board }
  assert.ok(arm === 'B' || arm === 'C')
  return { rows: data.rows }
}
async function run(dir, key, action) {
  const actor = read(join(dir, 'actor.json'))
  const { run, arm, primary, independent, id, revision } = actor
  const plan = read(join(root, 'plan.json'))
  const log = events()
  assert.equal(log[0].sha256, hash(readFileSync(join(root, 'plan.json'))))
  assert.deepEqual(files(), plan.files)
  assert.deepEqual(
    actor,
    plan.runs.find((r) => r.run === run),
  )
  const hist = log.filter((r) => r.run === run)
  assert.equal(hist[0].actor, hash(key))
  const cmd = transition(arm, hist, action, plan.limits.perRun)
  const { seq, op } = cmd
  const note = action.note
  if (action.op !== 'open')
    assert.ok(typeof note === 'string' && note.trim().length >= 4 && note.length <= 500)
  if (op === 'close') {
    record(run, 'close', { seq, decision: cmd.decision, note })
    return { status: 'closed', pick: seq, decision: cmd.decision }
  }
  const picture = join(dir, seq + '.png')
  const cache = join(dir, seq + '.bin')
  const writeBoard = (ref, got) => {
    const image = board(ref, got)
    writeFileSync(picture, image.data, { flag: 'wx', mode: 0o600 })
    return image.sha256
  }
  if (op === 'freeze') {
    const [ref, got] = deserialize(readFileSync(cache))
    const sha256 = writeBoard(ref, got)
    record(run, 'freeze', { seq, note, exposure: 'board', sha256 })
    return present(arm, op, { board: resolve(picture) })
  }
  assert.ok(log.filter((e) => e.event === 'reserve').length < plan.limits.tries)
  const params = cmd.params
  record(run, 'reserve', {
    seq,
    params,
    note: note ?? 'neutral',
    revision,
    arm,
    round: actor.round,
    repeat: actor.repeat,
    scope: 'development',
  })
  const start = performance.now()
  process.env.PH04 = '../procedural-material-03/artifacts/catalog/04'
  const { set, commit, bytes } = referenceFixture(id)
  assert.equal(commit, revision)
  assert.equal(set.width, plan.size)
  assert.equal(set.height, plan.size)
  const ref = {
    samples: set,
    commit,
    datum: plan.datum,
    normalY: plan.normalY,
    colorEncoding: plan.colors,
    boundary: plan.boundary,
  }
  const extentM = set.extentM
  const prepared = performance.now()
  const trial = document(params, plan.proposal, extentM)
  const proposal = bake(trial)
  const scored = document(params, plan.evaluation, extentM)
  const evaluation = bake(scored)
  const generated = performance.now()
  const target = await observe(ref, [primary, independent])
  const review = await observe(evaluation.surface, [primary, independent])
  const feedback = arm === 'A' ? null : rows(primary, target, await observe(proposal.surface, [primary]))
  const analyzed = performance.now()
  let sha256
  if (arm === 'A') sha256 = writeBoard(set, proposal.surface.samples)
  else {
    if (arm === 'C')
      writeFileSync(cache, serialize([set, proposal.surface.samples]), { flag: 'wx', mode: 0o600 })
    sha256 = hash(JSON.stringify(feedback))
  }
  const folder = join(root, 'results', run)
  mkdirSync(folder, { recursive: true })
  const sealed = {
    run,
    seq,
    extentM,
    sourceBytes: bytes,
    target,
    review,
    feedback,
    proposal: { digest: trial.bundle.digest, sha256: hash(proposal.bytes) },
    evaluation: {
      digest: scored.bundle.digest,
      sha256: hash(evaluation.bytes),
      bytes: evaluation.bytes.length,
      document: hash(JSON.stringify(scored)),
    },
  }
  json(join(folder, seq + '.json'), sealed)
  const elapsed = performance.now()
  record(run, 'deliver', {
    seq,
    exposure: arm === 'A' ? 'board' : 'rows',
    sha256,
    receipt: hash(JSON.stringify(sealed)),
    ms: {
      load: prepared - start,
      bake: generated - prepared,
      analysis: analyzed - generated,
      total: elapsed - start,
    },
  })
  return {
    arm,
    candidate: seq,
    extentM,
    ...(seq === 1 && { guide: publicGuide }),
    ...present(arm, op, { board: resolve(picture), rows: feedback }),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , key, body] = process.argv
  assert.match(key, /^[0-9a-f]{24}$/)
  const dir = join(scratch, key),
    lock = join(dir, 'busy')
  mkdirSync(lock)
  try {
    const reply = await run(dir, key, JSON.parse(body))
    console.log(JSON.stringify(reply))
  } finally {
    rmdirSync(lock)
  }
}
