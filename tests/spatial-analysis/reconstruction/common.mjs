import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { plan, root, parent, sha, read } from '../structure/plan.mjs'
import { source } from '../structure/score.mjs'
import { bake, hash } from '../dev04/surface.mjs'
import { observeStructure, checkStructure } from '../../../scripts/composable-learning/structure.mjs'
import { feedback, calibration } from '../../../scripts/composable-learning/residual.mjs'
import { assembleLayers } from '../../../scripts/composable-learning/layers.mjs'
import { evaluate } from 'everlight-engine/observation/analysis'
export { read, sha, root, parent, bake, hash }
export const dir = 'docs/features/spatial-analysis/evidence-reconstruction'
export const temp = 'artifacts/spatial-reconstruction'
export const path = dir + '/plan.json',
  p = plan()
export const save = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
export const log = (event, fields) =>
  appendFileSync(
    dir + '/ledger.jsonl',
    JSON.stringify({ utc: new Date().toISOString(), event, ...fields }) + '\n',
    { flush: true },
  )
export const events = () =>
  readFileSync(dir + '/ledger.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
export const old = (r, base) =>
  read((base === 'B' ? parent + '/ir/' + r.parentRun : root + '/ir/' + r.run) + '.json')
export function context(i) {
  const run = p.runs[i],
    { surface, extentM, bytes } = source(run, p)
  const target = read(root + '/results/' + run.run + '/target.json').target
  return { run, surface, extentM, bytes, target }
}
export function start() {
  const verdict = read(root + '/verdict.json')
  assert.equal(sha(root + '/ledger.jsonl'), verdict.ledgerSHA)
  assert.ok(!existsSync(dir + '/ledger.jsonl'))
  const cfg = {
    name: 'Independent six-material reconstruction after closed 04',
    created: new Date().toISOString(),
    prior: verdict.cumulative,
    opening: verdict.remaining.shared,
    old: [verdict.parentSHA, verdict.ledgerSHA],
    node: process.version,
    training: 401,
    comparison: 101,
    unseen: [827, 1307],
    perMaterial: 10,
    window: 128,
    runs: p.runs,
    metrics: sha('tests/spatial-analysis/reconstruction/common.mjs'),
    criteria: [
      'Only compare to B on paired seeds. Keep prior primary if no larger (1e-9 numerical tolerance), separately mark a 5% reduction using the old gate. Structure uses unchanged checkStructure against original.',
      'Texture error: mean across H,Y,R of sum of absolute micro/meso/macro SD errors divided by sum of reference SDs in that channel.',
      'Relation error: mean absolute error of E[z(X)*(R-mean(R))]/SD(Rref), X = H,Y,tilt. Constant R yields zero cross-moment, not a defined Pearson r. Require measured candidate correlations. Report roughness SD, normal tilt and TV separately.',
      'Joint screen: structure pass + primary retained + texture and relation errors both strictly smaller than B and finite candidate correlations. Report joint screen per seed, not a visual quality claim.',
      'Development only. 2 fixed controls + at most 8 new declarations per material. Reserve before execution. Development 401 only until all 6 are frozen. Select by structural fit, primary preservation, detail and relationships. If no passing choice retain a diagnostic candidate. No tuning after freeze. Fixed 101 previously observed, extra two seeds never used for selection.',
    ],
  }
  save(path, cfg)
  log('registered', { plan: sha(path) })
  for (const r of p.runs) log('start', { id: r.id })
}
export function validate() {
  const cfg = read(path)
  assert.equal(events()[0].plan, sha(path))
  assert.equal(cfg.metrics, sha('tests/spatial-analysis/reconstruction/common.mjs'))
  assert.deepEqual(cfg.old, [sha(parent + '/ledger.jsonl'), sha(root + '/ledger.jsonl')])
  assert.deepEqual(cfg.runs, p.runs)
  return cfg
}
export function build(ctx, spec, seed) {
  const render = { extentM: ctx.extentM, width: 128, height: 128 }
  if (spec.control) {
    const doc = old(ctx.run, spec.control)
    if (seed === 101) return doc
    const seq = doc.bundle.graph.source.program.compose[1].options.body.compose
    const last = seq.at(-1).options
    const fields = seq
      .slice(0, -1)
      .map(({ use, options: { seed: ignored, ...options } }) => ({ use, options }))
    const firstCoat = fields.findIndex((n) => n.use === 'pigment@1')
    const deps = new Set([last.relief.ref])
    const body = [],
      extras = []
    for (const n of fields.reverse()) {
      if (deps.has(n.options.as)) {
        body.unshift(n)
        for (const v of Object.values(n.options)) if (v?.ref) deps.add(v.ref)
      } else extras.unshift(n)
    }
    assert.ok(firstCoat >= 0)
    return {
      render,
      bundle: assembleLayers(
        { compose: body, relief: last.relief },
        { compose: extras, color: last.color, roughness: last.roughness, depthM: last.depthM },
        [],
        seed,
      ),
    }
  }
  return { render, bundle: assembleLayers(spec.shape, spec.coat, spec.layers, seed) }
}
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length
export function stats(rows) {
  const m = Object.fromEntries(rows.map((x) => [x.id, x]))
  const bands = ['micro', 'meso', 'macro']
  const texture = Object.fromEntries(
    ['height', 'luminance', 'roughness'].map((k) => {
      const values = bands.map((b) => m['scale.' + k + '.' + b])
      assert.ok(values.every((t) => t.state === 'ok'))
      return [k, avg(values.map((t) => t.distance)) / avg(values.map((t) => t.reference))]
    }),
  )
  const sd = m.roughnessSD
  const pairs = ['heightRoughness', 'pbr.luminanceRoughness', 'pbr.tiltRoughness'].map((id) => {
    const r = m[id]
    assert.ok(Number.isFinite(r.reference) && sd.reference > 0)
    if (sd.candidate > 1e-10) assert.ok(Number.isFinite(r.candidate))
    return Math.abs(
      r.reference - (sd.candidate > 1e-10 ? (r.candidate * sd.candidate) / sd.reference : 0),
    )
  })
  return {
    texture,
    bands: avg(Object.values(texture)),
    pairs,
    relations: avg(pairs),
    complete: sd.candidate > 1e-10,
  }
}
const criteria = ['step', 'size', 'pitch', 'axis', 'area'].map((k) => ({
  id: k,
  from: 'error.' + k,
  unit: ['step', 'size'].includes(k) ? 'm' : 'normalized',
  max: 1e3,
  required: true,
}))
export const policy = { schema: 'spatial-evaluation', version: 1, checks: criteria }
export async function measure(ctx, spec, seed) {
  const doc = build(ctx, spec, seed)
  const { surface, bytes } = bake(doc)
  const observed = await observeStructure(surface)
  assert.equal(observed.state, 'ok')
  const structure = checkStructure(ctx.target.structure, observed)
  // Diagnostic rows are also retained on failed controls, without overriding the structure decision.
  const result = await feedback(ctx.surface, surface, policy, ctx.target.structure, observed)
  assert.equal(result.state, 'ok')
  assert.equal(evaluate(policy, result.inputs).status, 'pass')
  const rows = result.rows.map(({ id, unit, reference, candidate, distance, delta, state }) => ({
    id,
    unit,
    reference,
    candidate,
    distance,
    delta,
    state,
  }))
  const primary = result.inputs['error.' + ctx.run.primary].value
  const secondary = result.inputs['error.' + ctx.run.independent].value
  const data = {
    seed,
    digest: doc.bundle.digest,
    sha256: hash(bytes),
    structure,
    observed,
    primary,
    secondary,
    ...stats(rows),
    rows,
  }
  return { data, doc, bytes, fit: () => calibration(ctx.surface, surface) }
}
export const file = (i, n) => dir + '/m' + (i + 1) + '-' + n + '.json'
export async function train(i, list) {
  const cfg = validate(),
    ctx = context(i),
    id = ctx.run.id
  for (const spec of list) {
    const history = events()
    assert.ok(!history.some((e) => e.event === 'freeze'))
    const seq = history.filter((e) => e.event === 'reserve' && e.id === id).length + 1
    assert.ok(seq <= cfg.perMaterial && !existsSync(file(i, seq)))
    log('reserve', { id, seq, spec })
    try {
      const result = await measure(ctx, spec, cfg.training)
      const fit = spec.control ? null : result.fit()
      save(file(i, seq), { spec, data: result.data, fit })
      log('observed', { id, seq, sha: sha(file(i, seq)) })
    } catch (e) {
      log('failed', { id, seq, reason: e.message.slice(0, 150) })
      throw e
    }
  }
}
