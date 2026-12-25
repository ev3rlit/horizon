import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationSource, declarationWriter } from '../packages/engine/src/authoring'
import {
  seconds,
  ok,
  err,
  issue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import { compileDomain } from '../packages/engine/src/domains'
import { health, heat, impact, recoil } from '../works/impact'
import {
  vfx,
  impactVfx,
  removeLayer,
  sparks,
  space,
  emission,
  burstAt,
  vfxSequence,
  vfxSequenceResult,
  compileVfxSequence,
  compileVfxSequenceResult,
  onContact,
  type Burst,
} from '../packages/engine/src/vfx'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const deck = space('Deck', 'm')
const spray = vfx('Bronze', sparks('flecks', 4))
const cue = (at: number, seed: number) =>
  burstAt(seconds(at), emission(deck, [seed, 1, 2], [0, 0, -1], seed))
const opening = vfxSequence(spray, cue(0, 1), cue(0.35, 2))
const closing = vfxSequence(opening, [cue(0.35, 3), cue(0.45, 4)], cue(2, 5))

for (const format of ['json', 'yaml'] as const) {
  const round = (doc: unknown) =>
    value(declarationSource(value(declarationWriter(format)(doc)), format, 'metal.' + format).read())
  test(
    format +
      ' · overlapping bursts keep source order, explicit branch edits retain the past and a failed edit leaves the future readable',
    () => {
      const score = value(compileVfxSequenceResult(round(closing)))
      const at = (time: number) => value(score.read(time)).map((x) => [x.index, x.at, x.frame.time])
      assert.equal(score.peak, 12)
      assert.equal(score.duration, 2.35)
      assert.deepEqual(at(0.349999), [[0, 0, 0.349999]])
      assert.deepEqual(at(0.35), [
        [1, 0.35, 0],
        [2, 0.35, 0],
      ])
      assert.deepEqual(at(0.55), [
        [1, 0.35, 0.2],
        [2, 0.35, 0.2],
        [3, 0.45, 0.1],
      ])
      assert.deepEqual(at(0.7), [[3, 0.45, 0.25]])
      assert.deepEqual(at(0.8), [])
      assert.deepEqual(at(2.35), [])
      assert.deepEqual(at(-0.1), [])
      const future = value(score.read(2.15))
      const next = value(score.branch(0.35000001, ok(cue(0.35, 9)), cue(1, 10)))
      assert.deepEqual(
        next.ir.bursts.map((b) => b.input.seed),
        [1, 2, 3, 9, 10],
      )
      assert.deepEqual(
        value(next.read(0.35)).map((x) => x.index),
        [1, 2, 3],
      )
      assert.deepEqual(next.read(0.361), compileVfxSequence(round(next.ir)).read(0.361))
      assert.deepEqual(next.read(2.15), ok([]))
      assert.deepEqual(score.read(2.15), ok(future))
      fault(score.branch(0.45, cue(0.44, 6)), 'vfx.past', ['bursts', 4, 'at'])
      const lost = err(issue('surface.missing', { path: ['origin'] }))
      assert.deepEqual(score.branch(0.1, lost), lost)
      assert.deepEqual(vfxSequenceResult(spray, ok(cue(1, 7)), lost), lost)
      assert.deepEqual(value(vfxSequenceResult(opening, ok(closing.bursts.slice(2)))), closing)
      assert.deepEqual(value(score.branch(0)).ir.bursts, [cue(0, 1)])
      assert.deepEqual(score.read(2.15), ok(future))
      fault(score.read(Infinity), 'vfx.time', ['time'])
      fault(score.branch(-1), 'vfx.time', ['time'])
    },
  )
}

test('Bad origins, impossible clocks and overlapping allocation describe the authored occurrence without eager emission', () => {
  const big = vfx('Big', sparks('hot', 16384))
  const many = Array.from({ length: 4096 }, (_, n) => cue(n * 0.5, n))
  const score = compileVfxSequence(vfxSequence(big, many))
  assert.equal(score.peak, 16384)
  assert.equal(value(score.read(2047.5))[0].frame.layers[0].points.length, 16384)
  fault(score.branch(2047.5, cue(2048, 77)), 'schema.invalid', ['bursts'])
  fault(compileVfxSequenceResult(vfxSequence(big, cue(0, 1), cue(0.349999, 2))), 'vfx.overlap', [
    'bursts',
    1,
    'at',
  ])
  fault(compileVfxSequenceResult(vfxSequence(spray, cue(2, 1), cue(1, 2))), 'vfx.order', [
    'bursts',
    1,
    'at',
  ])
  fault(compileVfxSequenceResult(vfxSequence(spray, cue(0.0000003, 2))), 'vfx.precision', [
    'bursts',
    0,
    'at',
  ])
  fault(compileVfxSequenceResult(vfxSequence(vfx('Missing', removeLayer('flash')))), 'vfx.unknown', [
    'effect',
    'parts',
    0,
    'id',
  ])
  const broken = burstAt(seconds(0.5), emission(deck, [1, 0, 0], [0, 0, 0], 5))
  fault(compileVfxSequenceResult(vfxSequence(spray, broken)), 'vfx.normal', [
    'bursts',
    0,
    'input',
    'normal',
  ])
  fault(score.branch(0, broken), 'vfx.normal', ['bursts', 1, 'input', 'normal'])
  assert.deepEqual(compileVfxSequence(vfxSequence(vfx('Off'), many)).read(10), ok([]))
})

test('A contact selector joins only the hit entity and output, keeping the collision point, normal, and occurrence clock', () => {
  const { run, act } = impact.create()
  const capture = onContact('contact', deck, 1234)
  assert.ok(!act('fire').ok)
  const shield = value(act('shield'))
  assert.deepEqual(value(capture(shield)), [])
  run.advanceTo(0.351)
  const hit = value(act('fire'))
  const original = value(capture(hit))
  assert.deepEqual(original, [burstAt(seconds(0.351), emission(deck, [0, 0, 7], [0, 0, -1], 1234))])
  const output = hit.outputs.find((o) => o.name === 'contact')!
  const mixed = {
    ...hit,
    outputs: [{ ...output, entity: 'Other' }, { ...output, name: 'shadow' }, output, output],
  }
  assert.deepEqual(
    value(capture(mixed)).map((b) => b.input.seed),
    [1234, 1235],
  )
  assert.deepEqual(
    value(onContact('contact', deck, 0xffffffff)(mixed)).map((b) => b.input.seed),
    [0xffffffff, 0],
  )
  assert.deepEqual(value(capture({ ...hit, outputs: [] })), [])
  assert.deepEqual(value(onContact('other', deck, 12)(hit)), [])
  const invalid = { ...hit, contact: { ...hit.contact!, normal: [0, 0, 0] as const } }
  fault(capture(invalid), 'vfx.normal', ['contact', 'normal'])
  assert.equal(run.read(health), 75)
  run.dispose()
})

test('A full shot trace, the same trace with particles removed, and an audio-only view have identical game and tone data', (t) => {
  const silent = compileDomain({
    ...impact.ir,
    routes: impact.ir.routes.filter((r) => r.kind === 'tone'),
  })
  const execute = (fx: ReturnType<typeof vfx>, source: typeof impact) => {
    const { run, act } = source.create({ seed: 1234 })
    let track = compileVfxSequence(vfxSequence(fx))
    const trace = []
    for (const [i, command] of [
      'fire',
      'shield',
      'fire',
      'fire',
      'fire',
      'cool',
      'fire',
      'fire',
      'fire',
    ].entries()) {
      const at = i * 0.1
      run.advanceTo(at)
      const action = act(command)
      const added: Result<readonly Burst[]> = action.ok
        ? onContact('contact', deck, 1234 + i)(action.value)
        : ok([])
      track = value(track.branch(at, added))
      trace.push({
        tick: run.tick,
        health: run.read(health),
        heat: run.read(heat),
        pose: run.read(recoil.position),
        contact: action.ok ? action.value.contact : null,
        error: action.ok ? null : action.error,
        outputs: action.ok ? action.value.outputs : [],
        audio: action.ok ? action.value.presentation.filter((x) => x.route.kind === 'tone') : [],
      })
    }
    const data = run.snapshot()
    const frame = value(track.read(0.86))
    assert.deepEqual(run.snapshot(), data)
    run.dispose()
    return { trace, frame, track }
  }
  const full = execute(impactVfx(), impact)
  const reduced = execute(
    vfx('Reduced', impactVfx(), removeLayer('sparks'), removeLayer('dust')),
    impact,
  )
  const off = execute(vfx('Off'), silent)
  assert.deepEqual(full.trace, off.trace)
  assert.deepEqual(full.trace, reduced.trace)
  assert.deepEqual(
    full.track.ir.bursts.map((x) => x.at),
    [0.2, 0.3, 0.6, 0.7],
  )
  assert.equal(full.trace.flatMap((x) => x.audio).length, 4)
  assert.equal(full.frame.length, 4)
  assert.equal(off.frame.length, 0)
  assert.ok(reduced.frame.every((x) => x.frame.layers.every((l) => !['dust', 'sparks'].includes(l.id))))
  t.diagnostic(
    JSON.stringify({
      ticks: full.trace.map((x) => x.tick),
      bursts: full.track.ir.bursts.length,
      tones: full.trace.flatMap((x) => x.audio).length,
    }),
  )
})

test('Random edits agree with a direct list and a full recompilation, including a lower peak after removing the future', (t) => {
  let state = 123
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0)
  let current = compileVfxSequence(closing)
  let rows = closing.bursts.slice()
  const dropped = value(current.branch(0))
  assert.equal(dropped.peak, 4)
  assert.equal(dropped.duration, 0.35)
  let observations = 0
  for (let i = 0; i < 200; i++) {
    const cut = next() % 90
    const keep = rows.filter((b) => Math.round(b.at * 1e6) <= cut * 10000)
    const edits = Array.from({ length: next() % 5 }, (_, j) => cue((cut + j) / 100, next() % 1024))
    const doc = structuredClone(edits)
    const result = value(current.branch(cut / 100, edits))
    assert.deepEqual(current.ir.bursts, rows)
    rows = [...keep, ...doc]
    if (edits[0]) Reflect.set(edits[0], 'at', seconds(15))
    assert.deepEqual(result.ir.bursts, rows)
    for (let j = 0; j < keep.length; j++) assert.equal(result.ir.bursts[j], current.ir.bursts[j])
    const reference = compileVfxSequence(vfxSequence(spray, rows))
    assert.deepEqual(result.peak, reference.peak)
    assert.deepEqual(result.duration, reference.duration)
    assert.ok(Object.isFrozen(result.ir.bursts))
    for (const tick of [0, cut * 10000, cut * 10000 + 350000, next() % 1500000]) {
      const frames = value(result.read(tick / 1e6))
      const active = rows.flatMap((b, j) => {
        const age = tick - Math.round(b.at * 1e6)
        return age >= 0 && age < 350000 ? [j] : []
      })
      assert.deepEqual(
        frames.map((x) => x.index),
        active,
      )
      assert.deepEqual(frames, value(reference.read(tick / 1e6)))
      observations++
    }
    current = result
  }
  t.diagnostic(JSON.stringify({ edits: 200, observations }))
})

test('A new occurrence is validated at the absolute index and cannot poison a previous result or its candidate after a failed sample', () => {
  const original = compileVfxSequence(opening)
  const bad = structuredClone(cue(1.5, 1))
  Reflect.set(bad.input, 'seed', -1)
  fault(original.branch(1, bad), 'schema.invalid', ['bursts', 2, 'input', 'seed'])
  assert.ok(Object.isFrozen(original.ir.bursts[1].input.normal))
  const clean = value(original.branch(1, cue(2, 9)))
  assert.equal(clean.ir.bursts[0], original.ir.bursts[0])
  assert.equal(clean.ir.bursts.length, 3)
  assert.deepEqual(clean.read(2.1), compileVfxSequence(clean.ir).read(2.1))
})
