import assert from 'node:assert/strict'
import { mkdirSync, rmdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { hash, bake } from '../dev04/surface.mjs'
import { root, scratch, plan, read, json, events, record } from './plan.mjs'
import { transition, feedback, wire } from './protocol.mjs'
import { source, measure, declaration } from './score.mjs'
const fingerprint = (x) => hash(JSON.stringify(x))

async function run(key, action, dir) {
  const p = plan(),
    actor = read(join(dir, 'actor.json')),
    id = actor.run
  assert.deepEqual(
    p.runs.find((r) => r.run === id),
    actor,
  )
  const log = events(),
    hist = log.filter((e) => e.run === id)
  assert.equal(hist[0].actor, hash(key))
  let edit
  try {
    edit = transition(hist, action)
  } catch (e) {
    // Type errors never trigger a bake and never reveal hidden observations.
    const message = String(e.message).slice(0, 450)
    record(id, 'invalid', { input: fingerprint(action), message })
    return { invalid: message, rendered: false }
  }
  if (edit.reply) {
    record(id, edit.action.op, { action: edit.action, reply: hash(wire(edit.reply)) })
    return edit.reply
  }
  const { seq } = edit,
    stage = action.op
  assert.ok(p.opening.candidates + log.filter((e) => e.event === 'reserve').length < p.limits.candidates)
  record(id, 'reserve', { stage, seq, action: edit.action, revision: actor.revision })
  const start = performance.now()
  const cache = join(root, 'results', id)
  mkdirSync(cache, { recursive: true })
  const refPath = join(cache, 'target.json')
  if (!existsSync(refPath)) {
    assert.equal(seq, 1)
    process.env.PH04 = '../procedural-material-03/artifacts/catalog/04'
    const input = source(actor, p)
    json(refPath, {
      target: await measure(input.surface),
      extentM: input.extentM,
      sourceBytes: input.bytes,
    })
  }
  const { target, extentM, sourceBytes } = read(refPath)
  const sample = async (seed) => {
    const doc = declaration(edit, seed, extentM)
    const { bytes, surface } = bake(doc)
    return {
      digest: doc.bundle.digest,
      document: fingerprint(doc),
      sha256: hash(bytes),
      bytes: bytes.length,
      observation: await measure(surface),
    }
  }
  const proposal = await sample(p.proposal),
    evaluation = await sample(p.evaluation)
  const reply = feedback(stage, seq, target, proposal.observation)
  const receipt = {
    run: id,
    seq,
    stage,
    extentM,
    sourceBytes,
    target: fingerprint(target),
    proposal,
    evaluation,
  }
  json(join(cache, seq + '.json'), receipt)
  record(id, 'deliver', {
    stage,
    seq,
    status: reply.gate.status,
    reply: hash(wire(reply)),
    receipt: fingerprint(receipt),
    ms: performance.now() - start,
  })
  return reply
}
const [, , key, body] = process.argv
assert.match(key, /^[0-9a-f]{24}$/)
const dir = join(scratch, key),
  busy = join(dir, 'busy')
mkdirSync(busy)
try {
  const reply = await run(key, JSON.parse(body), dir)
  console.log(wire(reply))
} finally {
  rmdirSync(busy)
}
