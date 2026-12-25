import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  compileSignals,
  editSignals,
  editSignalsResult,
  signalsSchema,
} from '../packages/engine/src/signals'
import { ref, timeline, game, entity, component } from '../packages/engine/src/composition'

const saved = readFileSync(
  new URL('../packages/cli/examples/gravity.signals.yaml', import.meta.url),
  'utf8',
)
const base = signalsSchema.parse(parse(saved))
const [gravity, dial] = base.bindings
const target = gravity.target.ref

test('source edits address a target regardless of binding order, leave steps intact and recompile', () => {
  const original = { ...base, bindings: [dial, gravity] }
  const edited = editSignals(original, { kind: 'source', target, source: dial.signal.source })
  assert.deepEqual(edited.bindings, [
    dial,
    { ...gravity, signal: { ...gravity.signal, source: dial.signal.source } },
  ])
  const sim = compileSignals(JSON.parse(JSON.stringify(edited))).game.create()
  sim.advanceTo(1)
  assert.equal(sim.read(target), 15.5)
  assert.equal(sim.read(dial.target.ref), 0.75)
  sim.dispose()
  const copy = structuredClone(edited)
  copy.bindings[1].signal.source.ref.component = 'level'
  assert.deepEqual(base, parse(saved))
  assert.deepEqual(edited.bindings[1].signal.source, dial.signal.source)
})
test('compose remove, add, replace and repair a conversion without compiling the failed version', () => {
  const removed = editSignals(base, { kind: 'remove', target: dial.target.ref })
  assert.deepEqual(removed.bindings, [gravity])
  const restored = editSignals(removed, { kind: 'add', binding: dial })
  const replaced = editSignals(restored, {
    kind: 'replace',
    target,
    binding: {
      ...gravity,
      signal: { ...gravity.signal, source: dial.signal.source },
    },
  })
  assert.deepEqual(editSignals(replaced, { kind: 'replace', target, binding: gravity }), base)
  const broken = structuredClone(base)
  broken.bindings[0].signal.steps.pop()
  const repair = editSignals(broken, { kind: 'steps', target, steps: gravity.signal.steps })
  assert.deepEqual(repair, base)
  assert.equal(broken.bindings[0].signal.steps.length, 1)
})
test('edits reject missing, ambiguous, incompatible and last targets without mutating either input', () => {
  const invalid = (input: unknown, change: unknown, code: string) => {
    const old = structuredClone({ input, change })
    const result = editSignalsResult(input, change)
    assert.ok(!result.ok)
    assert.equal(result.error.code, code, JSON.stringify(result.error))
    assert.deepEqual({ input, change }, old)
  }
  invalid(base, { kind: 'remove', target: ref('Ghost', 'speed') }, 'signal.missingTarget')
  invalid(
    { ...base, bindings: [gravity, gravity] },
    { kind: 'remove', target },
    'signal.ambiguousTarget',
  )
  invalid({ ...base, bindings: [gravity] }, { kind: 'remove', target }, 'signal.empty')
  invalid(base, { kind: 'steps', target, steps: gravity.signal.steps.slice(0, 1) }, 'unit.mismatch')
  invalid(base, { kind: 'add', binding: gravity }, 'signal.writer')
  invalid(
    base,
    { kind: 'source', target, source: { ...dial.signal.source, ref: ref('Ghost', 'tension') } },
    'signal.reference',
  )
})
test('exact timeline inspection distinguishes adjacent microseconds that share a floating point time', () => {
  const score = { game: game(entity('Pilot', component('time', 1))), bindings: [] }
  const run = timeline(score, 21, { telemetry: { level: 'detail' } })
  const end = 9_000_000_000_000_001
  assert.equal(end / 1e6, (end + 1) / 1e6)
  for (const tick of [end, end + 1, end]) {
    assert.deepEqual(run.tryPlayToTick(tick), { ok: true, value: tick })
    const report = run.explainCause(ref('Pilot', 'time'))
    assert.ok(report.ok)
    assert.equal(report.value.tick, tick)
  }
  for (const tick of [-1, NaN, 1.5, Number.MAX_SAFE_INTEGER]) assert.ok(!run.tryPlayToTick(tick).ok)
  assert.deepEqual(run.recording(), [])
  run.dispose()
})
